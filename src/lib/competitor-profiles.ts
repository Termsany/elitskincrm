import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { isDone } from "@/lib/rep-metrics";
import { audit, CompetitorError, competitorReport, type CompetitorLive } from "@/lib/competitors";
import { visitClinicNameSql, visitClinicSql } from "@/lib/visit-clinic";
import {
  applyProposal, currentValue, matchClinic, type Avoid, type Claim, type ClinicRef, type EvidenceLevel, type Field, type KnownUser,
  type OurProfileInput, type ProfileInput, type ProfileState, type Proposed, type Source,
} from "@/lib/competitor-profiles-core";

/**
 * Competitor profiles («الملفات»): the curated study of each competitor product next to the live field data, the clinics to
 * target first, our own products' profiles, the research proposals and the rep's read-only battle cards.
 * Rules in lib/competitor-profiles-core; the live figures come from lib/competitors (competitorReport).
 */

type ProfileRow = ProfileState & {
  id: string; what_it_is: string; mechanism: string; sessions: string; strengths: Claim[]; weaknesses: Claim[]; avoid: Avoid[];
  updated_at: string; updated_by: "owner" | "research";
};
type PointRow = { competitor_product_id: string; product_id: string; text: string; verified: boolean; urls: string[] };
type UserRow = KnownUser & { competitor_product_id: string };
type OurRow = { product_id: string; what_it_is: string; evidence_level: EvidenceLevel; evidence: string; allowed: Claim[]; avoid: Avoid[]; gaps: string[]; sources: Source[]; updated_at: string; updated_by: "owner" | "research" };

const PROFILE_COLS = `cp.competitor_product_id::text id, cp.what_it_is, cp.mechanism, cp.evidence_level, cp.evidence, cp.sessions, cp.price_text,
  cp.price_min::float8 price_min, cp.price_max::float8 price_max, cp.presence, cp.regulatory, cp.strengths, cp.weaknesses, cp.avoid, cp.sources,
  cp.updated_at::text updated_at, cp.updated_by`;
const OUR_COLS = `o.product_id::text product_id, o.what_it_is, o.evidence_level, o.evidence, o.allowed, o.avoid, o.gaps, o.sources, o.updated_at::text updated_at, o.updated_by`;
const USER_COLS = "u.competitor_product_id::text competitor_product_id, u.name_ar, u.name_en, u.city_ar, u.city_en, u.note, u.url";

/** The last done visit at each clinic (any rep) and a doctor there to open; one query for all the clinics of the view. */
async function clinicVisits(clinicIds: string[]) {
  if (!clinicIds.length) return new Map<string, { doctor_id: string; day: string | null; rep: string | null }>();
  const r = await query<{ clinic_id: string; doctor_id: string; day: string | null; rep: string | null }>(`
    SELECT DISTINCT ON (k.clinic_id) k.clinic_id::text clinic_id, d.id::text doctor_id, lv.day, lv.rep
    FROM doctor_clinic_links k JOIN doctors d ON d.id=k.doctor_id LEFT JOIN LATERAL (SELECT (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day, u.name rep, v.visited_at
      FROM visits v JOIN users u ON u.id=v.sales_rep_id WHERE v.doctor_id=d.id AND ${visitClinicSql()}=k.clinic_id AND ${isDone()} ORDER BY v.visited_at DESC LIMIT 1) lv ON true
    WHERE k.clinic_id = ANY($1::uuid[]) AND d.merged_into IS NULL
    ORDER BY k.clinic_id, lv.visited_at DESC NULLS LAST, d.created_at`, [clinicIds]);
  return new Map(r.rows.map(x => [x.clinic_id, x]));
}

/** A known user's matched clinic as the card links it: to a doctor there (the latest visited) when there is one. */
const clinicLink = (c: ClinicRef | null, visits: Awaited<ReturnType<typeof clinicVisits>>) => c ? { id: c.id, name: c.name, doctor_id: visits.get(c.id)?.doctor_id || null } : null;

const activeClinics = async () => (await query<ClinicRef>("SELECT id::text id, name, city FROM clinics WHERE active AND merged_into IS NULL")).rows;

export type Opportunity = {
  key: string; clinic_id: string | null; name: string; city: string; doctor_id: string | null;
  field: { doctors: number; day: string } | null; public: { url: string; note: string } | null;
  last_visit: { day: string; rep: string } | null;
};
/**
 * «فرص»: the clinics using a competitor, from field reports (the latest report of a doctor there says «يستخدمه حاليًا») and from
 * public sources, one row per clinic; both kinds first, then field reports, then the public ones matched to our clinics.
 */
function opportunities(using: CompetitorLive["using"], known: Array<KnownUser & { clinic: ClinicRef | null }>, visits: Awaited<ReturnType<typeof clinicVisits>>): Opportunity[] {
  const rows = new Map<string, Opportunity>();
  for (const u of using) {
    const prev = rows.get(u.clinic);
    if (prev?.field) { prev.field.doctors++; continue; }
    const v = visits.get(u.clinic);
    rows.set(u.clinic, {
      key: u.clinic, clinic_id: v ? u.clinic : null, name: u.clinic_name || u.doctor, city: u.city, doctor_id: v?.doctor_id || u.doctor_id,
      field: { doctors: 1, day: u.day }, public: null, last_visit: v?.day ? { day: v.day, rep: v.rep || "" } : { day: u.day, rep: u.rep },
    });
  }
  for (const k of known) {
    const id = k.clinic?.id, v = id ? visits.get(id) : undefined, prev = id ? rows.get(id) : undefined;
    if (prev) { prev.public = { url: k.url, note: k.note }; continue; }
    rows.set(id || `public:${k.name_ar}|${k.city_ar}`, {
      key: id || `public:${k.name_ar}|${k.city_ar}`, clinic_id: id || null, name: k.clinic?.name || k.name_ar, city: k.clinic?.city || k.city_ar, doctor_id: v?.doctor_id || null,
      field: null, public: { url: k.url, note: k.note }, last_visit: v?.day ? { day: v.day, rep: v.rep || "" } : null,
    });
  }
  const rank = (o: Opportunity) => (o.field && o.public ? 0 : o.field ? 1 : o.clinic_id ? 2 : 3);
  return [...rows.values()].sort((a, b) => rank(a) - rank(b) || (b.field?.day || "").localeCompare(a.field?.day || "") || a.name.localeCompare(b.name, "ar"));
}

/** The «الملفات» view for the owner and the sales manager: every active competitor product with its profile, live figures and «فرص». */
export async function profilesView(days: number, today: string) {
  const [report, profiles, points, users, ours, reps, clinics, pending] = await Promise.all([
    competitorReport(days, today),
    query<ProfileRow>(`SELECT ${PROFILE_COLS} FROM competitor_profiles cp`),
    query<PointRow>(`SELECT competitor_product_id::text competitor_product_id, product_id::text product_id, text, verified, urls FROM competitor_talking_points ORDER BY product_id, sort, text`),
    query<UserRow>(`SELECT ${USER_COLS} FROM competitor_known_users u ORDER BY u.created_at, u.name_ar`),
    query<OurRow>(`SELECT ${OUR_COLS} FROM our_product_profiles o`),
    query<{ product_id: string; rep: string }>(`SELECT p.id::text product_id, u.name rep FROM products p JOIN users u ON u.id=p.rep_id AND u.active WHERE p.active`),
    activeClinics(),
    query<{ id: string; n: number }>(`SELECT competitor_product_id::text id, count(*)::int n FROM competitor_profile_proposals WHERE status='pending' GROUP BY 1`),
  ]);
  const live = new Map(report.products.map(p => [p.id, p]));
  const prof = new Map(profiles.rows.map(p => [p.id, p]));
  const repOf = new Map(reps.rows.map(r => [r.product_id, r.rep]));
  const matched = users.rows.map(u => ({ ...u, clinic: matchClinic(u, clinics) })), clinicIds = new Set(clinics.map(c => c.id));
  const visits = await clinicVisits([...new Set([
    ...matched.flatMap(u => u.clinic ? [u.clinic.id] : []),
    ...report.products.flatMap(p => p.using.map(u => u.clinic)).filter(id => clinicIds.has(id)),
  ])]);
  const pend = new Map(pending.rows.map(r => [r.id, r.n])), ourName = new Map(report.ours.map(o => [o.id, o.name]));
  const cards = report.catalogProducts.map(c => {
    const l = live.get(c.id) || null, known = matched.filter(u => u.competitor_product_id === c.id);
    return {
      id: c.id, name: c.name, company: c.company, targets: c.targets,
      owners: [...new Set(c.targets.flatMap(t => repOf.get(t) ? [repOf.get(t)!] : []))],
      profile: prof.get(c.id) || null,
      points: points.rows.filter(p => p.competitor_product_id === c.id).map(p => ({ ...p, product: ourName.get(p.product_id) || "" })),
      known: known.map(k => ({ ...k, clinic: clinicLink(k.clinic, visits) })),
      live: l && { mentions: l.mentions, clinics: l.clinics, trend: l.trend, prices: l.prices, threatens: l.threatens, offers: l.offers },
      opportunities: opportunities(l?.using || [], known, visits),
      pending: pend.get(c.id) || 0,
    };
  }).sort((a, b) => (b.live?.mentions || 0) - (a.live?.mentions || 0) || +!!b.profile - +!!a.profile || a.name.localeCompare(b.name));
  const ourProf = new Map(ours.rows.map(o => [o.product_id, o]));
  return {
    from: report.from, to: report.to, days, cards,
    ours: report.ours.map(o => ({ id: o.id, name: o.name, price: o.price, rep: repOf.get(o.id) || null, profile: ourProf.get(o.id) || null })),
    pending: pending.rows.reduce((s, r) => s + r.n, 0),
  };
}
export type ProfilesView = Awaited<ReturnType<typeof profilesView>>;
export type ProfileCard = ProfilesView["cards"][number];

/* ───── the rep's battle cards ───── */

/**
 * The read-only battle cards of a rep: the competitors of his own products (products.rep_id) with the talking points for those
 * products only, the clinics known from public sources, and the doctors of his own visits whose latest report says they use it.
 * No other rep's reports, no prices reported in the field, no proposals. `ownProducts` null: every card (owner, manager).
 */
export async function battleCards(repId: string | null, ownProducts: string[] | null) {
  const scope = ownProducts ?? null;
  const [cards, ours, points, users, clinics, mine] = await Promise.all([
    query<ProfileRow & { name: string; company: string; targets: string[] }>(`SELECT ${PROFILE_COLS}, p.name, c.name company,
        ARRAY(SELECT t.product_id::text FROM competitor_product_targets t WHERE t.competitor_product_id=p.id AND ($1::uuid[] IS NULL OR t.product_id = ANY($1::uuid[]))) targets
      FROM competitor_profiles cp JOIN competitor_products p ON p.id=cp.competitor_product_id AND p.active JOIN competitor_companies c ON c.id=p.company_id
      WHERE $1::uuid[] IS NULL OR EXISTS (SELECT 1 FROM competitor_product_targets t WHERE t.competitor_product_id=p.id AND t.product_id = ANY($1::uuid[]))
      ORDER BY p.name`, [scope]),
    query<OurRow & { name: string }>(`SELECT ${OUR_COLS}, p.name FROM our_product_profiles o JOIN products p ON p.id=o.product_id AND p.active
      WHERE $1::uuid[] IS NULL OR o.product_id = ANY($1::uuid[]) ORDER BY p.sort_order, p.name`, [scope]),
    query<PointRow & { product: string }>(`SELECT t.competitor_product_id::text competitor_product_id, t.product_id::text product_id, pr.name product, t.text, t.verified, t.urls
      FROM competitor_talking_points t JOIN products pr ON pr.id=t.product_id WHERE $1::uuid[] IS NULL OR t.product_id = ANY($1::uuid[]) ORDER BY pr.sort_order, pr.name, t.sort`, [scope]),
    query<UserRow>(`SELECT ${USER_COLS} FROM competitor_known_users u ORDER BY u.created_at, u.name_ar`),
    activeClinics(),
    repId ? query<{ pid: string; doctor_id: string; doctor: string; clinic_name: string; day: string }>(`
      SELECT * FROM (SELECT DISTINCT ON (vc.competitor_product_id, v.doctor_id) vc.competitor_product_id::text pid, vc.usage, v.doctor_id::text doctor_id, d.name doctor,
          COALESCE(${visitClinicNameSql()},'') clinic_name, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day
        FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id AND v.sales_rep_id=$1 JOIN doctors d ON d.id=v.doctor_id
        WHERE vc.competitor_product_id IS NOT NULL ORDER BY vc.competitor_product_id, v.doctor_id, v.visited_at DESC) x
      WHERE usage='current' ORDER BY day DESC`, [repId]).then(r => r.rows) : Promise.resolve([]),
  ]);
  const matched = users.rows.map(u => ({ ...u, clinic: matchClinic(u, clinics) }));
  const visits = await clinicVisits([...new Set(matched.flatMap(u => u.clinic ? [u.clinic.id] : []))]);
  return {
    ours: ours.rows,
    cards: cards.rows.map(c => ({
      ...c,
      points: points.rows.filter(p => p.competitor_product_id === c.id),
      known: matched.filter(u => u.competitor_product_id === c.id).map(u => ({ ...u, clinic: clinicLink(u.clinic, visits) })),
      mine: mine.filter(m => m.pid === c.id),
    })),
  };
}
export type BattleCards = Awaited<ReturnType<typeof battleCards>>;
export type BattleCard = BattleCards["cards"][number];

/* ───── the owner's edits ───── */

export async function saveProfile(actor: string, competitorId: string, b: ProfileInput) {
  return transaction(async c => {
    if (!(await c.query("SELECT 1 FROM competitor_products WHERE id=$1", [competitorId])).rowCount) throw new CompetitorError("المنتج المنافس غير موجود", 404);
    const ids = [...new Set(b.talking_points.map(t => t.productId))];
    if (ids.length && (await c.query<{ n: number }>("SELECT count(*)::int n FROM products WHERE id = ANY($1::uuid[])", [ids])).rows[0].n !== ids.length) throw new CompetitorError("أحد منتجاتنا غير موجود");
    await c.query(`INSERT INTO competitor_profiles(competitor_product_id, what_it_is, mechanism, evidence_level, evidence, sessions, price_text, price_min, price_max, presence, regulatory,
        strengths, weaknesses, avoid, sources, updated_at, updated_by, updated_by_user)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now(), 'owner', $16)
      ON CONFLICT (competitor_product_id) DO UPDATE SET what_it_is=$2, mechanism=$3, evidence_level=$4, evidence=$5, sessions=$6, price_text=$7, price_min=$8, price_max=$9,
        presence=$10, regulatory=$11, strengths=$12, weaknesses=$13, avoid=$14, sources=$15, updated_at=now(), updated_by='owner', updated_by_user=$16`,
    [competitorId, b.what_it_is, b.mechanism, b.evidence_level, b.evidence, b.sessions, b.price_text, b.price_min, b.price_max, b.presence, b.regulatory,
      JSON.stringify(b.strengths), JSON.stringify(b.weaknesses), JSON.stringify(b.avoid), JSON.stringify(b.sources), actor]);
    await c.query("DELETE FROM competitor_talking_points WHERE competitor_product_id=$1", [competitorId]);
    const tp = b.talking_points.filter((t, i, a) => a.findIndex(x => x.productId === t.productId && x.text === t.text) === i);
    if (tp.length) await c.query(`INSERT INTO competitor_talking_points(competitor_product_id, product_id, sort, text, verified, urls)
      SELECT $1, x.pid, x.n, x.text, x.verified, ARRAY(SELECT jsonb_array_elements_text(x.urls)) FROM unnest($2::uuid[], $3::int[], $4::text[], $5::boolean[], $6::jsonb[]) x(pid, n, text, verified, urls)`,
    [competitorId, tp.map(t => t.productId), tp.map((_, i) => i), tp.map(t => t.text), tp.map(t => t.verified), tp.map(t => JSON.stringify(t.urls))]);
    await writeKnownUsers(c, competitorId, b.known_users, "owner", true);
    await audit(c, actor, "update", "competitor_profile", competitorId, { evidence_level: b.evidence_level, points: tp.length, known_users: b.known_users.length, sources: b.sources.length });
  });
}

/** Writes known users (new ones marked `by`); `replace` removes the ones not in the list (the owner's full edit). */
async function writeKnownUsers(c: Pick<PoolClient, "query">, competitorId: string, list: KnownUser[], by: "owner" | "research", replace: boolean) {
  if (replace) await c.query(`DELETE FROM competitor_known_users WHERE competitor_product_id=$1
      AND (lower(btrim(name_ar)), city_ar) NOT IN (SELECT lower(btrim(x.n)), x.c FROM unnest($2::text[], $3::text[]) x(n, c))`, [competitorId, list.map(u => u.name_ar), list.map(u => u.city_ar)]);
  if (!list.length) return;
  await c.query(`INSERT INTO competitor_known_users(competitor_product_id, name_ar, name_en, city_ar, city_en, note, url, added_by)
    SELECT $1, x.na, x.ne, x.ca, x.ce, x.note, x.url, $8 FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) x(na, ne, ca, ce, note, url)
    ON CONFLICT (competitor_product_id, lower(btrim(name_ar)), city_ar) DO UPDATE SET name_en=EXCLUDED.name_en, city_en=EXCLUDED.city_en, note=EXCLUDED.note, url=EXCLUDED.url`,
  [competitorId, list.map(u => u.name_ar), list.map(u => u.name_en), list.map(u => u.city_ar), list.map(u => u.city_en), list.map(u => u.note), list.map(u => u.url), by]);
}

export async function saveOurProfile(actor: string, productId: string, b: OurProfileInput) {
  return transaction(async c => {
    if (!(await c.query("SELECT 1 FROM products WHERE id=$1", [productId])).rowCount) throw new CompetitorError("المنتج غير موجود", 404);
    await c.query(`INSERT INTO our_product_profiles(product_id, what_it_is, evidence_level, evidence, allowed, avoid, gaps, sources, updated_at, updated_by, updated_by_user)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8, now(), 'owner', $9)
      ON CONFLICT (product_id) DO UPDATE SET what_it_is=$2, evidence_level=$3, evidence=$4, allowed=$5, avoid=$6, gaps=$7, sources=$8, updated_at=now(), updated_by='owner', updated_by_user=$9`,
    [productId, b.what_it_is, b.evidence_level, b.evidence, JSON.stringify(b.allowed), JSON.stringify(b.avoid), JSON.stringify(b.gaps), JSON.stringify(b.sources), actor]);
    await audit(c, actor, "update", "our_product_profile", productId, { evidence_level: b.evidence_level, allowed: b.allowed.length, avoid: b.avoid.length, gaps: b.gaps.length });
  });
}

/* ───── research proposals ───── */

const STATE_COLS = `cp.price_text, cp.price_min::float8 price_min, cp.price_max::float8 price_max, cp.presence, cp.regulatory, cp.evidence, cp.evidence_level, cp.sources`;
const EMPTY_STATE: ProfileState = { price_text: "", price_min: null, price_max: null, presence: "", regulatory: "", evidence: "", evidence_level: "none", sources: [] };

/** «تحديثات مقترحة»: the pending proposals with the profile's live value of each field (the before side), and the latest runs. */
export async function proposalsView() {
  const [rows, runs] = await Promise.all([
    query<{ id: string; competitor_id: string; name: string; field: Field; summary: string; proposed: Proposed; sources: Source[]; created_at: string; state: ProfileState | null; users: KnownUser[] }>(`
      SELECT pp.id::text id, pp.competitor_product_id::text competitor_id, p.name, pp.field, pp.summary, pp.proposed, pp.sources, pp.created_at::text created_at,
        (SELECT to_jsonb(s) FROM (SELECT ${STATE_COLS} FROM competitor_profiles cp WHERE cp.competitor_product_id=pp.competitor_product_id) s) state,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en, 'city_ar', u.city_ar, 'city_en', u.city_en, 'note', u.note, 'url', u.url))
          FROM competitor_known_users u WHERE u.competitor_product_id=pp.competitor_product_id), '[]'::jsonb) users
      FROM competitor_profile_proposals pp JOIN competitor_products p ON p.id=pp.competitor_product_id
      WHERE pp.status='pending' ORDER BY p.name, pp.field`),
    query<{ id: string; run_key: string; trigger: string; status: string; reason: string; competitors: number; proposals: number; searches: number; input_tokens: number; output_tokens: number; errors: Array<{ name: string; error: string }>; started_at: string; finished_at: string | null }>(`
      SELECT id::text id, run_key, trigger, status, reason, competitors, proposals, searches, input_tokens, output_tokens, errors, started_at::text started_at, finished_at::text finished_at
      FROM competitor_research_runs ORDER BY started_at DESC LIMIT 6`),
  ]);
  return {
    proposals: rows.rows.map(({ state, users, ...r }) => ({ ...r, current: currentValue(state || EMPTY_STATE, r.field, users) })),
    runs: runs.rows,
  };
}
export type ProposalsView = Awaited<ReturnType<typeof proposalsView>>;

/** The owner accepts (applies the change, updated_by research) or rejects one pending proposal; audit-logged either way. */
export async function decideProposal(actor: string, id: string, accept: boolean) {
  return transaction(async c => {
    const x = (await c.query<{ competitor_id: string; field: Field; proposed: Proposed; sources: Source[] }>(`SELECT competitor_product_id::text competitor_id, field, proposed, sources
      FROM competitor_profile_proposals WHERE id=$1 AND status='pending' FOR UPDATE`, [id])).rows[0];
    if (!x) throw new CompetitorError("الاقتراح غير موجود أو سبق البت فيه", 404);
    let changed = false;
    if (accept) {
      const state = (await c.query<ProfileState>(`SELECT ${STATE_COLS} FROM competitor_profiles cp WHERE cp.competitor_product_id=$1 FOR UPDATE`, [x.competitor_id])).rows[0];
      if (!state) throw new CompetitorError("لا يوجد ملف لهذا المنافس", 404);
      const users = (await c.query<KnownUser>(`SELECT name_ar, name_en, city_ar, city_en, note, url FROM competitor_known_users WHERE competitor_product_id=$1`, [x.competitor_id])).rows;
      const a = applyProposal(state, users, x.proposed, x.sources);
      changed = a.changed;
      const p = { ...state, ...a.patch };
      await c.query(`UPDATE competitor_profiles SET price_text=$2, price_min=$3, price_max=$4, presence=$5, regulatory=$6, evidence=$7, evidence_level=$8, sources=$9,
          updated_at=now(), updated_by='research', updated_by_user=$10 WHERE competitor_product_id=$1`,
      [x.competitor_id, p.price_text, p.price_min, p.price_max, p.presence, p.regulatory, p.evidence, p.evidence_level, JSON.stringify(p.sources), actor]);
      if (a.addUsers.length) await writeKnownUsers(c, x.competitor_id, a.addUsers, "research", false);
    }
    await c.query("UPDATE competitor_profile_proposals SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1", [id, accept ? "accepted" : "rejected", actor]);
    await audit(c, actor, accept ? "accept" : "reject", "competitor_profile_proposal", id, { competitor: x.competitor_id, field: x.field, changed });
    return { changed };
  });
}
