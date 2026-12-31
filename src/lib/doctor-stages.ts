import { query } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { clientsOfClinicSql } from "@/lib/clinic-groups";
import { monthEnd } from "@/lib/targets-core";
import {
  ACTION_AR, BUY_DAYS, STAGES, isHot, moveOf, nextAction, stageAt,
  type Action, type PairFacts, type Reaction, type Stage,
} from "@/lib/doctor-stage-core";
import { SAMPLE_WINDOW_DAYS, EXISTING_DAYS, groupAttempts, judge, tally, takesWithoutOrder, type Buy, type Judged, type SampleLine } from "@/lib/sample-core";
import { freshInterest, sampleNearing, type Opportunity } from "@/lib/owner-alerts-core";

/**
 * The data side of the doctor stages (lib/doctor-stage-core) and the sample conversion (lib/sample-core).
 * Four reads, no per-row queries: products, doctors, presentations + samples on done visits, and the clinics' Daftra
 * purchases (daftra_sales_v, excl. VAT) through every Daftra customer of a clinic. Optionally a fifth: who visits whom.
 * - A (doctor, product) pair belongs to the product's owner (products.rep_id), as sales do.
 * - A rep's doctors: active doctors he made a done visit to within VISITED_DAYS (coverage has no territory, so a visit is the tie).
 * - Rejected sample lines do not count. Clinics with no Daftra customer have no purchase history, so their samples are not judged.
 */
export const VISITED_DAYS = 180;

type Product = { id: string; name: string; rep_id: string | null; shared_rep_id: string | null; active: boolean };
/** A rep works with the products he owns or shares (the shared product's second rep). */
const worksWith = (p: Product, rep: string) => p.rep_id === rep || p.shared_rep_id === rep;
type Doc = { id: string; name: string; clinic_id: string | null; /** the main clinic and the others */ clinic_ids: string[]; clinic: string | null; city: string; cls: string | null; active: boolean };
type Ev = { k: "p" | "s"; doctor_id: string; product_id: string; day: string; reaction: Reaction | null; units: number; clinic_id: string | null };
type Opts = { today: string; buysFrom: string; owner?: string | null; doctor?: string; visitsFrom?: string };

const key = (a: string, b: string) => `${a}|${b}`;
function push<K, V>(m: Map<K, V[]>, k: K, v: V) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }

async function loadFacts(o: Opts) {
  const ev: unknown[] = [], evW: string[] = [];
  if (o.doctor) { ev.push(o.doctor); evW.push(`v.doctor_id=$${ev.length}::uuid`); }
  if (o.owner) { ev.push(o.owner); evW.push(`x.product_id IN (SELECT p.id FROM products p WHERE p.rep_id=$${ev.length}::uuid OR p.shared_rep_id=$${ev.length}::uuid)`); }
  const w = evW.map(x => ` AND ${x}`).join("");
  const buy: unknown[] = [o.buysFrom, o.today];
  let buyW = "";
  if (o.doctor) { buy.push(o.doctor); buyW += ` AND c.id IN (SELECT k.clinic_id FROM doctor_clinic_links k WHERE k.doctor_id=$${buy.length}::uuid)`; }
  let own = "";
  if (o.owner) { buy.push(o.owner); own = ` AND s.product_id IN (SELECT p.id FROM products p WHERE p.rep_id=$${buy.length}::uuid OR p.shared_rep_id=$${buy.length}::uuid)`; }
  const [products, doctors, events, buys, visits] = await Promise.all([
    query<Product>("SELECT id::text id, name, rep_id::text rep_id, shared_rep_id::text shared_rep_id, active FROM products ORDER BY sort_order, name"),
    query<Doc>(`SELECT d.id::text id, d.name, d.clinic_id::text clinic_id, ARRAY(SELECT k.clinic_id::text FROM doctor_clinic_links k WHERE k.doctor_id=d.id) clinic_ids, COALESCE(c.name, NULLIF(btrim(d.clinic_name), '')) clinic,
        COALESCE(NULLIF(btrim(d.city), ''), NULLIF(btrim(c.city), ''), '') city, NULLIF(upper(btrim(d.classification)), '') cls, COALESCE(d.status, 'active')='active' active
      FROM doctors d LEFT JOIN clinics c ON c.id=d.clinic_id ${o.doctor ? "WHERE d.id=$1::uuid" : ""}`, o.doctor ? [o.doctor] : []),
    query<Ev>(`SELECT x.k, v.doctor_id::text doctor_id, x.product_id::text product_id, ${visitDay()}::text AS day, x.reaction, x.units, v.clinic_id::text clinic_id FROM (
        SELECT 'p' k, pp.visit_id, pp.product_id, pp.reaction, 0 units FROM visit_presented_products pp
        UNION ALL SELECT 's', vi.visit_id, vi.product_id, NULL, vi.quantity FROM visit_items vi WHERE vi.kind='sample' AND vi.approval_status<>'rejected'
      ) x JOIN visits v ON v.id=x.visit_id WHERE ${isDone()}${w} ORDER BY v.visited_at`, ev),
    query<{ clinic_id: string; product_id: string | null; day: string | null; value: number | null }>(`
      WITH cc AS (SELECT DISTINCT c.id clinic_id, k.client_id FROM clinics c CROSS JOIN LATERAL ${clientsOfClinicSql("c.id")} k(client_id) WHERE k.client_id IS NOT NULL${buyW})
      SELECT cc.clinic_id::text clinic_id, s.product_id::text product_id, s.invoice_date::text AS day, sum(s.value)::float8 value
      FROM cc LEFT JOIN daftra_sales_v s ON s.client_id=cc.client_id AND s.invoice_date BETWEEN $1::date AND $2::date AND s.product_id IS NOT NULL${own}
      GROUP BY 1, 2, 3 ORDER BY 3`, buy),
    o.visitsFrom ? query<{ rep: string; doctor_id: string; day: string }>(`SELECT DISTINCT v.sales_rep_id::text rep, v.doctor_id::text doctor_id, ${visitDay()}::text AS day
      FROM visits v WHERE ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date${o.owner ? " AND v.sales_rep_id=$3::uuid" : ""} ORDER BY 3`,
      o.owner ? [o.visitsFrom, o.today, o.owner] : [o.visitsFrom, o.today]) : Promise.resolve({ rows: [] as Array<{ rep: string; doctor_id: string; day: string }> }),
  ]);
  const pres = new Map<string, PairFacts["pres"]>(), samples = new Map<string, SampleLine[]>(), bought = new Map<string, Buy[]>(), linked = new Set<string>();
  for (const e of events.rows) {
    if (e.k === "p") push(pres, key(e.doctor_id, e.product_id), { day: e.day, reaction: e.reaction! });
    else push(samples, key(e.doctor_id, e.product_id), { doctor_id: e.doctor_id, day: e.day, units: Number(e.units), clinic_id: e.clinic_id });
  }
  for (const b of buys.rows) { linked.add(b.clinic_id); if (b.product_id && b.day) push(bought, key(b.clinic_id, b.product_id), { day: b.day, value: Number(b.value) }); }
  const seen = new Map<string, Map<string, string[]>>();
  for (const v of visits.rows) { const m = seen.get(v.rep) || new Map<string, string[]>(); push(m, v.doctor_id, v.day); seen.set(v.rep, m); }
  const docs = new Map(doctors.rows.map(d => [d.id, d]));
  const buysOf = (doctorId: string, productId: string) =>
    (docs.get(doctorId)?.clinic_ids ?? []).flatMap(c => bought.get(key(c, productId)) ?? []).sort((a, b) => a.day.localeCompare(b.day));
  return {
    products: new Map(products.rows.map(p => [p.id, p])), docs, pres, samples, linked, seen,
    pair: (doctorId: string, productId: string): PairFacts => ({
      pres: pres.get(key(doctorId, productId)) ?? [], samples: (samples.get(key(doctorId, productId)) ?? []).map(s => s.day), buys: buysOf(doctorId, productId).map(b => b.day),
    }),
    /** Doctors a rep visited (done) in (asOf − VISITED_DAYS, asOf], active only. */
    doctorsOf: (rep: string, asOf: string) => {
      const from = addDays(asOf, -VISITED_DAYS);
      return [...(seen.get(rep) ?? new Map<string, string[]>())].filter(([id, days]) => docs.get(id)?.active && days.some(d => d > from && d <= asOf)).map(([id]) => id);
    },
    /** Every sample attempt with its status, per clinic and product (clinics linked to Daftra only). */
    attempts: (today: string) => {
      const groups = new Map<string, { clinic_id: string; product_id: string; lines: SampleLine[] }>();
      let unlinked = 0;
      for (const [k, lines] of samples) {
        const [doctorId, productId] = k.split("|"), main = docs.get(doctorId)?.clinic_id;
        // a sample is judged by the orders of the clinic it was given in
        for (const l of lines) {
          const c = l.clinic_id ?? main;
          if (!c || !linked.has(c)) { unlinked += l.units; continue; }
          const g = groups.get(key(c, productId)) || { clinic_id: c, product_id: productId, lines: [] };
          g.lines.push(l); groups.set(key(c, productId), g);
        }
      }
      const out: Array<Judged & { clinic_id: string; product_id: string }> = [];
      for (const g of groups.values()) for (const a of groupAttempts(g.lines)) out.push({ ...judge(a, bought.get(key(g.clinic_id, g.product_id)) ?? [], today), clinic_id: g.clinic_id, product_id: g.product_id });
      return { list: out, unlinked };
    },
  };
}
type Facts = Awaited<ReturnType<typeof loadFacts>>;

const STAGE_ZERO = () => Object.fromEntries(STAGES.map(s => [s, 0])) as Record<Stage, number>;
const activeProducts = (f: Facts, owner?: string | null) => [...f.products.values()].filter(p => p.active && (!owner || worksWith(p, owner)));

/* ───────────────────────── one doctor ───────────────────────── */

/** The doctor's stage with each active product (a rep: his own products), and whether his clinic is linked to Daftra. */
export async function doctorStages(doctorId: string, today: string, owner: string | null) {
  const f = await loadFacts({ today, doctor: doctorId, owner, buysFrom: addDays(today, -BUY_DAYS) });
  const d = f.docs.get(doctorId);
  return {
    linked: !!d?.clinic_ids.some(c => f.linked.has(c)),
    products: activeProducts(f, owner).map(p => { const x = f.pair(doctorId, p.id); return { product_id: p.id, name: p.name, stage: stageAt(x, today), action: nextAction(x, today)?.action ?? null }; }),
  };
}

/** «مهتمون لم يشتروا» per doctor (clinics linked to Daftra): the product with the latest such interest. One rule with the stages. */
export async function hotProducts(owner: string | null, today: string): Promise<Map<string, string>> {
  const f = await loadFacts({ today, owner, buysFrom: addDays(today, -BUY_DAYS) });
  const best = new Map<string, { day: string; name: string }>();
  for (const k of f.pres.keys()) {
    const [doctorId, productId] = k.split("|"), p = f.products.get(productId);
    if (!p || !f.docs.get(doctorId)?.clinic_ids.some(c => f.linked.has(c))) continue;
    const x = f.pair(doctorId, productId);
    if (!isHot(x, today)) continue;
    const day = x.pres.at(-1)!.day;
    if ((best.get(doctorId)?.day ?? "") < day) best.set(doctorId, { day, name: p.name });
  }
  return new Map([...best].map(([id, b]) => [id, b.name]));
}

/**
 * The owner's opportunities (lib/owner-alerts), active doctors and products only: a fresh «مهتم» per doctor and product, and
 * every sample attempt nearing the end of its window without an order (clinics linked to Daftra, as every judged sample).
 * Each belongs to the product's owner.
 */
export async function salesOpportunities(today: string): Promise<Opportunity[]> {
  const [f, reps] = await Promise.all([loadFacts({ today, buysFrom: addDays(today, -BUY_DAYS) }), query<{ id: string; name: string }>("SELECT id::text id, name FROM users")]);
  const repName = new Map(reps.rows.map(r => [r.id, r.name]));
  const base = (doctorId: string, productId: string) => {
    const d = f.docs.get(doctorId), p = f.products.get(productId);
    return d?.active && p?.active ? { doctor_id: doctorId, doctor: d.name, product_id: productId, product: p.name, rep: repName.get(p.rep_id ?? "") ?? null } : null;
  };
  const out: Opportunity[] = [];
  for (const k of f.pres.keys()) {
    const [doctorId, productId] = k.split("|"), b = base(doctorId, productId), x = f.pair(doctorId, productId);
    if (b && freshInterest(x, today)) out.push({ ...b, type: "interest", since: x.pres.at(-1)!.day });
  }
  for (const a of f.attempts(today).list) {
    const b = base(a.doctor_id, a.product_id);
    if (b && sampleNearing(a, today)) out.push({ ...b, type: "sample", since: a.first, days_left: a.days_left ?? 0 });
  }
  return out.sort((a, b) => b.since.localeCompare(a.since));
}

/**
 * «زيارات كثيرة بلا تقدم»: active doctor and product pairs whose last `n` presentations all read «مهتم», with no sample given
 * and nothing bought (the stage has stood at «مهتم» for n visits). Each belongs to the product's owner.
 */
export async function stuckPairs(today: string, n: number) {
  const [f, reps] = await Promise.all([loadFacts({ today, buysFrom: addDays(today, -BUY_DAYS) }), query<{ id: string; name: string }>("SELECT id::text id, name FROM users")]);
  const repName = new Map(reps.rows.map(r => [r.id, r.name]));
  const out: Array<{ doctor_id: string; product: string; rep_id: string | null; rep: string | null; visits: number; since: string; last: string }> = [];
  for (const k of f.pres.keys()) {
    const [doctorId, productId] = k.split("|"), d = f.docs.get(doctorId), p = f.products.get(productId);
    if (!d?.active || !p?.active) continue;
    const x = f.pair(doctorId, productId), pres = x.pres.filter(e => e.day <= today), tail = pres.slice(-n);
    if (tail.length < n || tail.some(e => e.reaction !== "interested") || stageAt(x, today) !== "interested") continue;
    let run = 0; for (let i = pres.length - 1; i >= 0 && pres[i].reaction === "interested"; i--) run++;
    out.push({ doctor_id: doctorId, product: p.name, rep_id: p.rep_id, rep: repName.get(p.rep_id ?? "") ?? null, visits: run, since: pres[pres.length - run].day, last: pres.at(-1)!.day });
  }
  return out.sort((a, b) => b.visits - a.visits || a.since.localeCompare(b.since));
}

/* ───────────────────────── the rep's «المتابعة» ───────────────────────── */

export type FollowItem = { product: string; action: Action | "pending"; label: string; since: string; days_left: number | null; units: number | null };
export type FollowDoctor = { id: string; name: string; clinic: string | null; city: string; cls: string | null; items: FollowItem[]; days_left: number | null };

/** The rep's doctors with a next step on his products, and his samples still inside the window; one row per doctor. */
export async function repFollowDoctors(rep: string, today: string) {
  const f = await loadFacts({ today, owner: rep, buysFrom: addDays(today, -BUY_DAYS), visitsFrom: addDays(today, -VISITED_DAYS) });
  const products = activeProducts(f, rep), rows = new Map<string, FollowItem[]>();
  for (const a of f.attempts(today).list) {
    const p = f.products.get(a.product_id), d = f.docs.get(a.doctor_id);
    if (a.status !== "pending" || !p || !worksWith(p, rep) || !d?.active) continue;
    push(rows, a.doctor_id, { product: p.name, action: "pending", label: "في المهلة", since: a.first, days_left: a.days_left, units: a.units });
  }
  for (const id of f.doctorsOf(rep, today)) for (const p of products) {
    if (rows.get(id)?.some(i => i.product === p.name)) continue;
    const n = nextAction(f.pair(id, p.id), today);
    if (n) push(rows, id, { product: p.name, action: n.action, label: ACTION_AR[n.action], since: n.since, days_left: null, units: null });
  }
  const order: Record<FollowItem["action"], number> = { pending: 0, follow_order: 1, sample: 2, represent: 3 };
  const doctors: FollowDoctor[] = [...rows].map(([id, items]) => {
    const d = f.docs.get(id)!, left = items.filter(i => i.days_left !== null).map(i => i.days_left!);
    items.sort((a, b) => order[a.action] - order[b.action] || (a.days_left ?? 0) - (b.days_left ?? 0) || b.since.localeCompare(a.since));
    return { id, name: d.name, clinic: d.clinic, city: d.city, cls: d.cls, items, days_left: left.length ? Math.min(...left) : null };
  }).sort((a, b) => (a.days_left ?? 1e6) - (b.days_left ?? 1e6) || order[a.items[0].action] - order[b.items[0].action] || b.items[0].since.localeCompare(a.items[0].since));
  return { today, window: SAMPLE_WINDOW_DAYS, doctors };
}

/* ───────────────────────── the team: stages ───────────────────────── */

const prevMonth = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)); return d.toISOString().slice(0, 7); };

/**
 * «الأطباء» for a month: each rep's pairs (his active products × his doctors at the month's end), the stage of each at the
 * month's end (today in the running month) against the previous month's end, and each product's stage spread.
 */
export async function teamStages(month: string, today: string) {
  const end = monthEnd(month) < today ? monthEnd(month) : today, prev = monthEnd(prevMonth(month));
  const [f, reps] = await Promise.all([
    loadFacts({ today: end, buysFrom: addDays(prev, -BUY_DAYS), visitsFrom: addDays(end, -VISITED_DAYS) }),
    query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep' AND active ORDER BY name"),
  ]);
  const byProduct = new Map<string, Record<Stage, number>>();
  const rows = reps.rows.map(r => {
    const products = activeProducts(f, r.id), doctors = f.doctorsOf(r.id, end), stages = STAGE_ZERO();
    let up = 0, down = 0;
    for (const p of products) {
      const ps = byProduct.get(p.id) || STAGE_ZERO();
      for (const id of doctors) {
        const x = f.pair(id, p.id), cur = stageAt(x, end), mv = moveOf(stageAt(x, prev), cur);
        stages[cur]++; ps[cur]++;
        if (mv === "up") up++; else if (mv === "down") down++;
      }
      byProduct.set(p.id, ps);
    }
    return { id: r.id, name: r.name, doctors: doctors.length, products: products.length, up, down, net: up - down, stages };
  });
  const owners = new Map(reps.rows.map(r => [r.id, r.name]));
  return {
    month, as_of: end, prev_end: prev, rows,
    products: [...byProduct].map(([id, stages]) => { const p = f.products.get(id)!; return { id, name: p.name, rep: owners.get(p.rep_id ?? "") ?? null, stages }; }),
  };
}

/* ───────────────────────── the team: samples ───────────────────────── */

type JudgedRow = Judged & { clinic_id: string; product_id: string };
/** Attempts whose first sample falls in [from, to], with the product's owner and the doctor's city. */
export async function judgedSamples(from: string, to: string, today: string) {
  const f = await loadFacts({ today, buysFrom: addDays(from, -EXISTING_DAYS) });
  const { list, unlinked } = f.attempts(today);
  return { f, unlinked, list: list.filter(a => a.first >= from && a.first <= to).map(a => ({ ...a, rep_id: f.products.get(a.product_id)?.rep_id ?? null, city: f.docs.get(a.doctor_id)?.city ?? "" })) };
}

/** Conversion rate per product for attempts started in [from, to] (the decision reports' product funnel). */
export async function sampleRates(from: string, to: string, today: string, opts: { repId?: string; city?: string } = {}) {
  const { list } = await judgedSamples(from, to, today);
  const city = (opts.city || "").trim().toLowerCase();
  const by = new Map<string, JudgedRow[]>();
  for (const a of list) if ((!opts.repId || a.rep_id === opts.repId) && (!city || a.city.trim().toLowerCase() === city)) push(by, a.product_id, a);
  return new Map([...by].map(([id, xs]) => [id, tally(xs).rate]));
}

/** One rep's (product owner's) sample conversion for attempts started in [from, to]: the same tally as his row in «العينات». */
export async function repSamples(repId: string, from: string, to: string, today: string) {
  const { list } = await judgedSamples(from, to, today);
  return tally(list.filter(a => a.rep_id === repId));
}

/** «العينات»: per rep (product owner), per product, and the doctors who take samples without ordering. */
export async function teamSamples(from: string, to: string, today: string) {
  const [{ f, list, unlinked }, reps] = await Promise.all([judgedSamples(from, to, today), query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep' AND NOT house ORDER BY name")]);
  const repName = new Map(reps.rows.map(r => [r.id, r.name]));
  const group = <K extends string>(by: (a: (typeof list)[number]) => K) => { const m = new Map<K, typeof list>(); for (const a of list) push(m, by(a), a); return m; };
  const byDoctor = group(a => a.doctor_id);
  return {
    from, to, window: SAMPLE_WINDOW_DAYS, unlinked, total: tally(list),
    reps: [...group(a => a.rep_id ?? "")].map(([id, xs]) => ({ id, name: id ? repName.get(id) ?? "—" : "بلا مندوب", ...tally(xs) })).sort((a, b) => b.units - a.units),
    products: [...group(a => a.product_id)].map(([id, xs]) => ({ id, name: f.products.get(id)?.name ?? "—", ...tally(xs) })).sort((a, b) => b.units - a.units),
    flagged: [...byDoctor].filter(([, xs]) => takesWithoutOrder(xs)).map(([id, xs]) => {
      const d = f.docs.get(id), open = xs.filter(x => x.status !== "existing");
      return { id, name: d?.name ?? "—", clinic: d?.clinic ?? null, rep: [...new Set(xs.map(x => repName.get(x.rep_id ?? "")).filter(Boolean))].join("، ") || null,
        units: open.reduce((s, x) => s + x.units, 0), lost: open.filter(x => x.status === "lost").length, last: xs.reduce((m, x) => x.last > m ? x.last : m, "") };
    }).sort((a, b) => b.units - a.units),
  };
}
