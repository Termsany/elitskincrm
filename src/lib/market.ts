import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";

/**
 * «حجم السوق»: outside estimates (market_sizes) and, only where the owner marked an estimate as covering the same scope
 * as the company's sales of the linked products, the company's share = its sales before VAT in that year ÷ the estimate.
 * An estimate that is not comparable, has no product, or is smaller than the company's own sales gives no share.
 */
export class MarketError extends Error { constructor(message: string, public status = 400) { super(message); } }
export type MarketRow = { id: string; category: string; region: string; year: number; value_sar: number; original: string; source_name: string; source_url: string; read_on: string;
  note: string; comparable: boolean; product_ids: string[]; active: boolean; sales: number | null; share: number | null; why: string | null; stale: boolean };
export const STALE_MONTHS = 12;

/** The share and, when there is none, the reason. Pure. */
export function shareOf(m: { comparable: boolean; product_ids: string[]; value_sar: number }, sales: number | null): { share: number | null; why: string | null } {
  if (!m.product_ids.length) return { share: null, why: "لم يُربط بمنتج" };
  if (!m.comparable) return { share: null, why: "النطاق لم يُعتمد مطابقًا لمبيعات الشركة" };
  if (sales === null) return { share: null, why: "لا توجد مبيعات مسجلة لهذه السنة" };
  if (sales > m.value_sar) return { share: null, why: "مبيعات الشركة أكبر من حجم السوق المُدخل؛ راجع المصدر أو النطاق" };
  return { share: Math.round(sales / m.value_sar * 1000) / 10, why: null };
}

export async function marketSizes(today: string): Promise<MarketRow[]> {
  const r = await query<Omit<MarketRow, "share" | "why" | "stale">>(`
    SELECT m.id::text id, m.category, m.region, m.year, m.value_sar::float8 value_sar, m.original, m.source_name, m.source_url, m.read_on::text read_on, m.note, m.comparable,
      m.product_ids::text[] product_ids, m.active,
      CASE WHEN cardinality(m.product_ids) = 0 THEN NULL ELSE (SELECT sum(v.value)::float8 FROM daftra_sales_v v WHERE v.product_id = ANY(m.product_ids) AND v.month >= make_date(m.year, 1, 1) AND v.month < make_date(m.year + 1, 1, 1)) END sales
    FROM market_sizes m ORDER BY m.active DESC, m.category, m.year DESC, m.source_name`);
  const limit = new Date(`${today}T00:00:00Z`); limit.setUTCMonth(limit.getUTCMonth() - STALE_MONTHS);
  return r.rows.map(m => ({ ...m, sales: m.sales === null ? null : Math.round(m.sales), ...shareOf(m, m.sales), stale: m.read_on < limit.toISOString().slice(0, 10) }));
}

const text = (x: unknown, max: number) => String(x ?? "").trim().slice(0, max);
/** The owner adds an estimate or corrects one (id given). The source and the day it was read are required. */
export async function saveMarketSize(actorId: string, b: Record<string, unknown>, today: string): Promise<string> {
  const id = b.id ? String(b.id) : null, category = text(b.category, 120), region = text(b.region, 80) || "السعودية", year = Math.round(Number(b.year)), value = Number(b.value_sar);
  const source = text(b.source_name, 160), url = text(b.source_url, 500), read = String(b.read_on || today), ids = Array.isArray(b.product_ids) ? b.product_ids.map(String) : [];
  if (id && !UUID_RE.test(id)) throw new MarketError("طلب غير صحيح");
  if (category.length < 2) throw new MarketError("اكتب فئة السوق");
  if (!(year >= 2015 && year <= Number(today.slice(0, 4)) + 1)) throw new MarketError("السنة غير صحيحة");
  if (!(value > 0)) throw new MarketError("حجم السوق بالريال يجب أن يكون أكبر من صفر");
  if (source.length < 2) throw new MarketError("اكتب اسم المصدر");
  if (url && !/^https:\/\/\S+$/.test(url)) throw new MarketError("رابط المصدر يجب أن يبدأ بـ https://");
  if (!/^20\d\d-\d\d-\d\d$/.test(read) || read > today) throw new MarketError("تاريخ القراءة غير صحيح");
  if (ids.some(x => !UUID_RE.test(x))) throw new MarketError("منتج غير معروف");
  if (b.comparable === true && !ids.length) throw new MarketError("اربط التقدير بمنتج قبل اعتماد نطاقه مطابقًا");
  if ((await query("SELECT 1 FROM market_sizes WHERE category=$1 AND region=$2 AND year=$3 AND source_name=$4 AND ($5::uuid IS NULL OR id<>$5)", [category, region, year, source, id])).rowCount)
    throw new MarketError("يوجد تقدير بنفس الفئة والمنطقة والسنة والمصدر", 409);
  const args = [category, region, year, value, text(b.original, 80), source, url, read, text(b.note, 500), b.comparable === true, ids, b.active !== false];
  try {
    const r = id
      ? await query<{ id: string }>(`UPDATE market_sizes SET category=$1, region=$2, year=$3, value_sar=$4, original=$5, source_name=$6, source_url=$7, read_on=$8, note=$9, comparable=$10, product_ids=$11::uuid[], active=$12, updated_at=now() WHERE id=$13 RETURNING id::text id`, [...args, id])
      : await query<{ id: string }>(`INSERT INTO market_sizes(category, region, year, value_sar, original, source_name, source_url, read_on, note, comparable, product_ids, active, created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::uuid[],$12,$13) RETURNING id::text id`, [...args, actorId]);
    if (!r.rows[0]) throw new MarketError("التقدير غير موجود", 404);
    await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'market_size',$3,$4)", [actorId, id ? "update" : "create", r.rows[0].id, JSON.stringify({ category, region, year, value_sar: value, source, comparable: b.comparable === true, active: b.active !== false })]);
    return r.rows[0].id;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new MarketError("يوجد تقدير بنفس الفئة والمنطقة والسنة والمصدر", 409);
    throw e;
  }
}
