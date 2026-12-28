import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { similarity } from "@/lib/collections";
import { competitorKey, rankCompetitors, topCounts, type CompetitorEntry, type Mention, type Usage } from "@/lib/competitors-core";
import { visitCitySql, visitClinicNameSql, visitClinicSql } from "@/lib/visit-clinic";

/** Competitor intelligence: the catalog, the entries saved with a visit and the owner / sales manager view (rules in lib/competitors-core). */

export class CompetitorError extends Error { constructor(message: string, public status = 400) { super(message); } }

/**
 * Active catalog products for the visit form (name, company), by company then name. With `ids` (a rep's products,
 * lib/product-scope): the competitors of those products, and the ones not tied to any of our products.
 */
export async function activeCatalog(ids: string[] | null = null) {
  return (await query<{ id: string; name: string; company: string }>(`SELECT p.id::text id, p.name, c.name company FROM competitor_products p
    JOIN competitor_companies c ON c.id=p.company_id WHERE p.active AND c.active
      AND ($1::uuid[] IS NULL OR NOT EXISTS (SELECT 1 FROM competitor_product_targets t WHERE t.competitor_product_id=p.id)
        OR EXISTS (SELECT 1 FROM competitor_product_targets t WHERE t.competitor_product_id=p.id AND t.product_id = ANY($1::uuid[])))
    ORDER BY c.name, p.name`, [ids])).rows;
}
export type CatalogOption = Awaited<ReturnType<typeof activeCatalog>>[number];

/**
 * Writes a visit's competitor entries on the visit's transaction. A typed name that matches a catalog product or a merged
 * spelling is stored as that product; any other name is kept as free text for the owner or the manager to add or merge.
 */
export async function saveVisitCompetitors(c: Pick<PoolClient, "query">, visitId: string, entries: CompetitorEntry[]) {
  if (!entries.length) return;
  const ids = [...new Set(entries.flatMap(e => e.productId ? [e.productId] : []))];
  if (ids.length) {
    const n = (await c.query(`SELECT count(*)::int n FROM competitor_products WHERE id = ANY($1::uuid[])`, [ids])).rows[0].n;
    if (n !== ids.length) throw new CompetitorError("منتج منافس غير موجود في القائمة");
  }
  const keys = [...new Set(entries.flatMap(e => e.productId ? [] : [competitorKey(e.name || "")]))];
  const known = new Map<string, string>();
  if (keys.length) for (const r of (await c.query<{ k: string; id: string }>(`SELECT norm_name k, id::text id FROM competitor_products WHERE norm_name = ANY($1::text[])
      UNION ALL SELECT norm_name, competitor_product_id::text FROM competitor_aliases WHERE norm_name = ANY($1::text[])`, [keys])).rows) known.set(r.k, r.id);
  const rows = entries.map(e => {
    const key = e.productId ? "" : competitorKey(e.name || ""), pid = e.productId || known.get(key) || null;
    return { pid, raw: pid ? "" : (e.name || "").trim(), key: pid ? "" : key, usage: e.usage, price: e.price ?? null, offer: e.offer || "", note: e.note || "" };
  });
  await c.query(`INSERT INTO visit_competitors(visit_id, competitor_product_id, raw_name, norm_name, usage, price, offer, note)
    SELECT $1, x.pid, x.raw, x.key, x.usage, x.price, x.offer, x.note FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::numeric[], $7::text[], $8::text[]) x(pid, raw, key, usage, price, offer, note)`,
    [visitId, rows.map(r => r.pid), rows.map(r => r.raw), rows.map(r => r.key), rows.map(r => r.usage), rows.map(r => r.price), rows.map(r => r.offer), rows.map(r => r.note)]);
}

/** A visit's competitor entries for display (the daily report): name, usage, price, offer, note. */
export async function visitCompetitors(visitIds: string[]) {
  if (!visitIds.length) return new Map<string, VisitCompetitor[]>();
  const r = await query<VisitCompetitor & { visit_id: string }>(`SELECT vc.visit_id::text visit_id, COALESCE(p.name, vc.raw_name) name, c.name company, vc.usage, vc.price::float8 price, vc.offer, vc.note
    FROM visit_competitors vc LEFT JOIN competitor_products p ON p.id=vc.competitor_product_id LEFT JOIN competitor_companies c ON c.id=p.company_id
    WHERE vc.visit_id = ANY($1::uuid[]) ORDER BY vc.created_at, vc.id`, [visitIds]);
  const out = new Map<string, VisitCompetitor[]>();
  for (const { visit_id, ...x } of r.rows) out.set(visit_id, [...(out.get(visit_id) || []), x]);
  return out;
}
export type VisitCompetitor = { name: string; company: string | null; usage: Usage; price: number | null; offer: string; note: string };

/**
 * What the doctor and his clinic use or have tried: the latest report of each competitor product, current users first.
 * `card` is the competitor product whose battle card the viewer may open: it has a profile and, for a rep (`ownProducts`),
 * competes with one of his products.
 */
export async function doctorCompetitors(doctorId: string, ownProducts: string[] | null = null) {
  const r = await query<{ name: string; company: string | null; usage: Usage; price: number | null; day: string; doctor: string | null; card: string | null }>(`
    SELECT * FROM (SELECT DISTINCT ON (COALESCE(vc.competitor_product_id::text, vc.norm_name)) COALESCE(p.name, vc.raw_name) name, c.name company, vc.usage, vc.price::float8 price,
        (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day, CASE WHEN d.id<>$1 THEN d.name END doctor,
        CASE WHEN EXISTS (SELECT 1 FROM competitor_profiles cp WHERE cp.competitor_product_id=p.id)
          AND ($2::uuid[] IS NULL OR EXISTS (SELECT 1 FROM competitor_product_targets t WHERE t.competitor_product_id=p.id AND t.product_id = ANY($2::uuid[]))) THEN p.id::text END card
      FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id JOIN doctors d ON d.id=v.doctor_id
      LEFT JOIN competitor_products p ON p.id=vc.competitor_product_id LEFT JOIN competitor_companies c ON c.id=p.company_id
      WHERE v.doctor_id=$1 OR ${visitClinicSql()} IN (SELECT clinic_id FROM doctor_clinic_links WHERE doctor_id=$1)
      ORDER BY COALESCE(vc.competitor_product_id::text, vc.norm_name), v.visited_at DESC) x
    ORDER BY (usage='current') DESC, day DESC LIMIT 12`, [doctorId, ownProducts]);
  return r.rows;
}
export type DoctorCompetitor = Awaited<ReturnType<typeof doctorCompetitors>>[number];

/* ───── the owner / sales manager view ───── */

/** The catalog with our products each one competes with, our products (with the Daftra list price, net of VAT) and the names waiting to be added. */
export async function catalogView() {
  const [companies, products, ours, unknown] = await Promise.all([
    query<{ id: string; name: string; active: boolean; products: number }>(`SELECT c.id::text id, c.name, c.active, (SELECT count(*)::int FROM competitor_products p WHERE p.company_id=c.id) products FROM competitor_companies c ORDER BY c.active DESC, c.name`),
    query<{ id: string; name: string; company_id: string; company: string; active: boolean; targets: string[]; mentions: number }>(`SELECT p.id::text id, p.name, p.company_id::text company_id, c.name company, p.active,
        COALESCE((SELECT array_agg(t.product_id::text) FROM competitor_product_targets t WHERE t.competitor_product_id=p.id), '{}') targets,
        (SELECT count(*)::int FROM visit_competitors vc WHERE vc.competitor_product_id=p.id) mentions
      FROM competitor_products p JOIN competitor_companies c ON c.id=p.company_id ORDER BY p.active DESC, c.name, p.name`),
    query<{ id: string; name: string; price: number | null }>(`SELECT p.id::text id, p.name, NULLIF(dp.list_price,0)::float8 price FROM products p LEFT JOIN daftra_products dp ON dp.id=p.daftra_product_id WHERE p.active ORDER BY p.sort_order, p.name`),
    query<{ key: string; name: string; mentions: number; last: string; reps: string }>(`SELECT vc.norm_name key, mode() WITHIN GROUP (ORDER BY vc.raw_name) name, count(*)::int mentions,
        max((v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::text last, string_agg(DISTINCT u.name, '، ') reps
      FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id JOIN users u ON u.id=v.sales_rep_id
      WHERE vc.competitor_product_id IS NULL GROUP BY vc.norm_name ORDER BY count(*) DESC, max(v.visited_at) DESC`),
  ]);
  // the closest catalog product to each waiting name, offered as a one-click merge
  const unknownRows = unknown.rows.map(u => {
    const best = products.rows.map(p => ({ p, s: similarity(u.name, p.name) })).sort((a, b) => b.s - a.s)[0];
    return { ...u, suggestion: best && best.s >= 0.5 ? { id: best.p.id, name: best.p.name } : null };
  });
  return { companies: companies.rows, products: products.rows, ours: ours.rows, unknown: unknownRows };
}
export type CatalogView = Awaited<ReturnType<typeof catalogView>>;

/** The «المنافسون» view for the `days` up to `today`, against the same number of days before. */
export async function competitorReport(days: number, today: string) {
  const from = addDays(today, -(days - 1)), prevFrom = addDays(from, -days);
  const [mentions, using, catalog] = await Promise.all([
    query<{ pid: string; usage: Usage; price: number | null; offer: string; at: string; day: string; clinic: string; city: string; rep: string; doctor: string; doctor_id: string; clinic_name: string }>(`
      SELECT vc.competitor_product_id::text pid, vc.usage, vc.price::float8 price, vc.offer, v.visited_at::text AS at, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day,
        COALESCE(${visitClinicSql()}::text, d.id::text) clinic, COALESCE(${visitCitySql()},'') city, u.name rep, d.name doctor, d.id::text doctor_id, COALESCE(${visitClinicNameSql()},'') clinic_name
      FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id
      WHERE vc.competitor_product_id IS NOT NULL AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date ORDER BY v.visited_at DESC`, [prevFrom, today]),
    // who uses it now: each doctor's latest report of each product says «يستخدمه حاليًا»
    query<{ pid: string; day: string; doctor: string; doctor_id: string; clinic: string; clinic_name: string; city: string; rep: string; price: number | null }>(`
      SELECT * FROM (SELECT DISTINCT ON (vc.competitor_product_id, v.doctor_id) vc.competitor_product_id::text pid, vc.usage, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text AS day,
          d.name doctor, d.id::text doctor_id, COALESCE(${visitClinicSql()}::text, d.id::text) clinic, COALESCE(${visitClinicNameSql()},'') clinic_name, COALESCE(${visitCitySql()},'') city, u.name rep, vc.price::float8 price
        FROM visit_competitors vc JOIN visits v ON v.id=vc.visit_id JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id
        WHERE vc.competitor_product_id IS NOT NULL ORDER BY vc.competitor_product_id, v.doctor_id, v.visited_at DESC) x
      WHERE usage='current' ORDER BY day DESC`),
    catalogView(),
  ]);
  const ms: Mention[] = mentions.rows.map(m => ({ key: m.pid, clinic: m.clinic, usage: m.usage, price: m.price, at: m.at, current: m.day >= from }));
  const ours = new Map(catalog.ours.map(o => [o.id, o]));
  const cur = mentions.rows.filter(m => m.day >= from);
  const products = rankCompetitors(ms).map(r => {
    const p = catalog.products.find(x => x.id === r.key)!, mine = cur.filter(m => m.pid === r.key);
    return {
      ...r, id: r.key, name: p.name, company: p.company,
      threatens: p.targets.flatMap(t => ours.get(t) ? [ours.get(t)!] : []),
      offers: mine.filter(m => m.offer.trim()).slice(0, 5).map(m => ({ offer: m.offer, day: m.day, rep: m.rep, doctor: m.doctor })),
      cities: topCounts(mine.map(m => m.city), 3),
      using: using.rows.filter(u => u.pid === r.key),
    };
  });
  return {
    from, to: today, days, products,
    offers: cur.filter(m => m.offer.trim()).slice(0, 8).map(m => ({ offer: m.offer, day: m.day, rep: m.rep, doctor: m.doctor, product: catalog.products.find(x => x.id === m.pid)?.name || "" })),
    cities: topCounts(cur.map(m => m.city), 6),
    total: cur.length, prevTotal: mentions.rows.length - cur.length,
    unknown: catalog.unknown, companies: catalog.companies.filter(c => c.active), ours: catalog.ours,
    catalogProducts: catalog.products.filter(p => p.active).map(p => ({ id: p.id, name: p.name, company: p.company, targets: p.targets })),
  };
}
export type CompetitorReport = Awaited<ReturnType<typeof competitorReport>>;
export type CompetitorLive = CompetitorReport["products"][number];

/* ───── catalog changes (the owner and the sales manager) ───── */

export const audit = (c: Pick<PoolClient, "query">, actor: string, action: string, entity: string, id: string, details: unknown) =>
  c.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,$2,$3,$4,$5)`, [actor, action, entity, id, JSON.stringify(details)]);
const unique = (e: unknown) => (e as { code?: string })?.code === "23505";

export async function saveCompany(actor: string, b: { id?: string; name: string; active?: boolean }) {
  try {
    return await transaction(async c => {
      const r = b.id
        ? await c.query<{ id: string }>("UPDATE competitor_companies SET name=$2, active=COALESCE($3, active) WHERE id=$1 RETURNING id::text id", [b.id, b.name, b.active ?? null])
        : await c.query<{ id: string }>("INSERT INTO competitor_companies(name) VALUES($1) RETURNING id::text id", [b.name]);
      if (!r.rows[0]) throw new CompetitorError("الشركة غير موجودة", 404);
      await audit(c, actor, b.id ? "update" : "create", "competitor_company", r.rows[0].id, b);
      return r.rows[0].id;
    });
  } catch (e) { if (unique(e)) throw new CompetitorError("الشركة موجودة بالفعل"); throw e; }
}

type ProductInput = { id?: string; companyId: string; name: string; targets: string[]; active?: boolean };
async function writeProduct(c: Pick<PoolClient, "query">, b: ProductInput) {
  const key = competitorKey(b.name);
  if (key.length < 2) throw new CompetitorError("اكتب اسم المنتج");
  const r = b.id
    ? await c.query<{ id: string }>("UPDATE competitor_products SET company_id=$2, name=$3, norm_name=$4, active=COALESCE($5, active) WHERE id=$1 RETURNING id::text id", [b.id, b.companyId, b.name, key, b.active ?? null])
    : await c.query<{ id: string }>("INSERT INTO competitor_products(company_id, name, norm_name) VALUES($1,$2,$3) RETURNING id::text id", [b.companyId, b.name, key]);
  const id = r.rows[0]?.id;
  if (!id) throw new CompetitorError("المنتج غير موجود", 404);
  await c.query("DELETE FROM competitor_product_targets WHERE competitor_product_id=$1", [id]);
  if (b.targets.length) await c.query("INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [id, b.targets]);
  // reports typed with this name before it was in the catalog now count for it
  await c.query("UPDATE visit_competitors SET competitor_product_id=$1 WHERE competitor_product_id IS NULL AND norm_name=$2", [id, key]);
  return id;
}

export async function saveProduct(actor: string, b: ProductInput) {
  try {
    return await transaction(async c => { const id = await writeProduct(c, b); await audit(c, actor, b.id ? "update" : "create", "competitor_product", id, b); return id; });
  } catch (e) { if (unique(e)) throw new CompetitorError("منتج بهذا الاسم موجود بالفعل"); if ((e as { code?: string })?.code === "23503") throw new CompetitorError("الشركة أو المنتج المرتبط غير موجود"); throw e; }
}

/** A waiting name becomes a new catalog product, or is merged into an existing one (its spelling is remembered for next time). */
export async function resolveUnknown(actor: string, key: string, to: { productId: string } | Omit<ProductInput, "id">) {
  try {
    return await transaction(async c => {
      const id = "productId" in to ? to.productId : await writeProduct(c, to);
      if (!(await c.query("SELECT 1 FROM competitor_products WHERE id=$1", [id])).rowCount) throw new CompetitorError("المنتج غير موجود", 404);
      if (key !== (await c.query<{ k: string }>("SELECT norm_name k FROM competitor_products WHERE id=$1", [id])).rows[0].k)
        await c.query("INSERT INTO competitor_aliases(norm_name, competitor_product_id) VALUES($1,$2) ON CONFLICT (norm_name) DO UPDATE SET competitor_product_id=$2", [key, id]);
      const n = await c.query("UPDATE visit_competitors SET competitor_product_id=$1 WHERE competitor_product_id IS NULL AND norm_name=$2", [id, key]);
      await audit(c, actor, "productId" in to ? "merge" : "create", "competitor_product", id, { from: key, reports: n.rowCount });
      return id;
    });
  } catch (e) { if (unique(e)) throw new CompetitorError("منتج بهذا الاسم موجود بالفعل؛ اختر الدمج معه"); throw e; }
}
