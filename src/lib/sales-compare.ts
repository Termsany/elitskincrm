/**
 * «مقارنة قبل التغيير»: what two decided changes would do to each month's sales, read only. Nothing is changed here.
 *  1. Returns today come off the month of the invoice they return (daftra_sales_v). The decision is to take a return off the
 *     month of its own document (credit note or refund receipt).
 *  2. An invoice line whose item matches no product is credited today to PETITRA. The decision is to show it apart as
 *     «غير منسوب».
 * The owner reads the difference month by month before either rule is applied.
 */
import { query } from "@/lib/db";

const r2 = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const shift = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
/** SQL: the line's item matches a product, by the owner's item map or by a product name inside the item (the view's own rule). */
const MATCHED = (item: string) => `(EXISTS (SELECT 1 FROM daftra_item_products m WHERE m.item_key = lower(btrim(${item})))
  OR EXISTS (SELECT 1 FROM products p WHERE ${item} ~* ('(^|[^[:alnum:]])' || regexp_replace(p.name, '([.^$*+?()\\[\\]{}|\\\\])', '\\\\\\1', 'g') || '([^[:alnum:]]|$)')))`;

export type ReturnsRow = { month: string; now: number; gross: number; deducted_now: number; returns_in_month: number; return_docs: number; proposed: number; diff: number };
export type UnattributedRow = { month: string; total: number; reps: { rep_id: string | null; name: string; value: number }[] };
export type Compare = {
  from: string; to: string;
  returns: ReturnsRow[]; returns_total: { now: number; proposed: number; diff: number };
  /** refunds on invoices that no stored return document explains, and return documents linked to no invoice: both make the comparison approximate */
  coverage: { invoice_refunds: number; stored_returns: number; unlinked_docs: number; unlinked_value: number };
  unattributed: UnattributedRow[]; unattributed_total: number; items: { item: string; value: number; units: number; lines: number }[];
  fallback_product: string | null;
};

/** The last `months` months up to the current one. */
export async function compare(today: string, months = 12): Promise<Compare> {
  const to = today.slice(0, 7), from = shift(to, -(months - 1)), a = `${from}-01`, b = `${shift(to, 1)}-01`;
  const [now, gross, ret, cov, un, items, fb] = await Promise.all([
    query<{ month: string; v: string }>("SELECT to_char(month,'YYYY-MM') AS month, sum(value) v FROM daftra_sales_v WHERE month >= $1::date AND month < $2::date GROUP BY 1", [a, b]),
    query<{ month: string; v: string }>(`SELECT to_char(i.invoice_date,'YYYY-MM') AS month, sum(it.net) v FROM daftra_invoices i JOIN daftra_invoice_items it ON it.invoice_id = i.id
      WHERE i.payment_status <> 3 AND it.quantity > 0 AND i.invoice_date >= $1::date AND i.invoice_date < $2::date GROUP BY 1`, [a, b]),
    query<{ month: string; v: string; n: number }>("SELECT to_char(doc_date,'YYYY-MM') AS month, sum(net) v, count(*)::int n FROM daftra_returns WHERE doc_date >= $1::date AND doc_date < $2::date GROUP BY 1", [a, b]),
    query<{ refunds: string; stored: string; unlinked: number; unlinked_value: string }>(`SELECT
      (SELECT COALESCE(sum(refund),0) FROM daftra_invoices WHERE payment_status <> 3 AND invoice_date >= $1::date AND invoice_date < $2::date) refunds,
      (SELECT COALESCE(sum(r.total),0) FROM daftra_returns r JOIN daftra_invoices i ON i.id = r.orig_id WHERE i.invoice_date >= $1::date AND i.invoice_date < $2::date) stored,
      (SELECT count(*)::int FROM daftra_returns WHERE orig_id IS NULL AND doc_date >= $1::date AND doc_date < $2::date) unlinked,
      (SELECT COALESCE(sum(net),0) FROM daftra_returns WHERE orig_id IS NULL AND doc_date >= $1::date AND doc_date < $2::date) unlinked_value`, [a, b]),
    query<{ month: string; rep_id: string | null; name: string | null; v: string }>(`SELECT to_char(s.month,'YYYY-MM') AS month, s.rep_id::text rep_id, u.name, sum(s.value) v
      FROM daftra_sales_v s LEFT JOIN users u ON u.id = s.rep_id WHERE s.month >= $1::date AND s.month < $2::date AND NOT ${MATCHED("s.item")} GROUP BY 1, 2, 3`, [a, b]),
    query<{ item: string; v: string; q: string; n: number }>(`SELECT s.item, sum(s.value) v, sum(s.quantity) q, count(DISTINCT s.invoice_id)::int n FROM daftra_sales_v s
      WHERE s.month >= $1::date AND s.month < $2::date AND NOT ${MATCHED("s.item")} GROUP BY 1 ORDER BY 2 DESC LIMIT 40`, [a, b]),
    query<{ name: string }>("SELECT name FROM products WHERE upper(name) = 'PETITRA' LIMIT 1"),
  ]);
  const list = Array.from({ length: months }, (_, i) => shift(to, -i));
  const pick = (rows: { month: string; v: string }[], m: string) => r2(rows.find(x => x.month === m)?.v);
  const returns = list.map(m => {
    const n = pick(now.rows, m), g = pick(gross.rows, m), r = pick(ret.rows, m), proposed = r2(g - r);
    return { month: m, now: n, gross: g, deducted_now: r2(g - n), returns_in_month: r, return_docs: ret.rows.find(x => x.month === m)?.n ?? 0, proposed, diff: r2(proposed - n) };
  });
  const sum = (k: "now" | "proposed" | "diff") => r2(returns.reduce((s, x) => s + x[k], 0));
  const unattributed = list.map(m => {
    const reps = un.rows.filter(x => x.month === m).map(x => ({ rep_id: x.rep_id, name: x.name ?? "بلا مندوب", value: r2(x.v) })).sort((x, y) => y.value - x.value);
    return { month: m, total: r2(reps.reduce((s, x) => s + x.value, 0)), reps };
  });
  const c = cov.rows[0];
  return {
    from, to, returns, returns_total: { now: sum("now"), proposed: sum("proposed"), diff: sum("diff") },
    coverage: { invoice_refunds: r2(c?.refunds), stored_returns: r2(c?.stored), unlinked_docs: c?.unlinked ?? 0, unlinked_value: r2(c?.unlinked_value) },
    unattributed, unattributed_total: r2(unattributed.reduce((s, x) => s + x.total, 0)),
    items: items.rows.map(x => ({ item: x.item, value: r2(x.v), units: r2(x.q), lines: x.n })), fallback_product: fb.rows[0]?.name ?? null,
  };
}
