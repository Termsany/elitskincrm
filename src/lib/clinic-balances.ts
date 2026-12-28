import { query } from "@/lib/db";

export type ClinicBalance = { id: string; name: string; unpaid: number; overdue: number; shared: boolean;
  /** last Daftra invoice of the account, and whether its usual (median) reorder gap (≥3 order days in a year) has passed */
  last_order: string | null; due: boolean };

/**
 * Open Daftra balance of every linked CRM clinic, in one query, for the clinic cards.
 * Same rules as the clinic account card: open = unpaid > 0 and status unpaid/partial; overdue = past its due date.
 * A branch shows its company's balance; `shared` = another clinic with doctors uses the same Daftra customer.
 */
/** With repId, everything counts only the rep's own products: the reorder rhythm, and his proportional part of each open invoice. */
export async function clinicBalances(today: string, repId?: string | null): Promise<ClinicBalance[]> {
  const r = await query<ClinicBalance>(`
    WITH m AS (SELECT c.id, c.name, k.client_id FROM clinics c CROSS JOIN LATERAL (
        SELECT b.client_id FROM daftra_client_branches b WHERE b.clinic_id=c.id
        UNION SELECT l.client_id FROM daftra_client_links l WHERE l.clinic_id=c.id AND l.client_id IS NOT NULL
        UNION SELECT c.daftra_client_id WHERE c.daftra_client_id IS NOT NULL) k),
    sh AS (SELECT client_id, count(DISTINCT m.id) FILTER (WHERE EXISTS (SELECT 1 FROM doctor_clinic_links d WHERE d.clinic_id=m.id)) n FROM m GROUP BY client_id),
    bal AS (SELECT i.client_id, sum(i.unpaid * x.part) unpaid, sum(i.unpaid * x.part) FILTER (WHERE i.invoice_date + COALESCE(i.due_days,0) < $1::date) overdue
      FROM daftra_invoices i ${repId ? `JOIN (SELECT invoice_id, sum(value) v FROM daftra_sales_v WHERE rep_id = $2::uuid GROUP BY invoice_id) s ON s.invoice_id = i.id
      CROSS JOIN LATERAL (SELECT COALESCE(LEAST(1, s.v / NULLIF(i.net * CASE WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END, 0)), 0) AS part) x`
      : "CROSS JOIN LATERAL (SELECT 1::numeric AS part) x"}
      WHERE i.unpaid > 0 AND i.payment_status IN (0,1) GROUP BY i.client_id),
    od AS (SELECT DISTINCT client_id, invoice_date d
      FROM ${repId ? "daftra_sales_v WHERE rep_id = $2::uuid AND client_id IS NOT NULL AND" : "daftra_invoices WHERE payment_status <> 3 AND"} invoice_date > $1::date - 365 AND invoice_date <= $1::date),
    -- usual reorder gap = the median gap between order days, as in clinic-account.analyzeAccount
    ord AS (SELECT client_id, max(d) last_order, CASE WHEN count(*) >= 3 THEN percentile_cont(0.5) WITHIN GROUP (ORDER BY g) END gap
      FROM (SELECT client_id, d, (d - lag(d) OVER (PARTITION BY client_id ORDER BY d))::float8 g FROM od) x GROUP BY client_id)
    SELECT m.id, max(m.name) AS name, COALESCE(sum(bal.unpaid),0)::float8 unpaid, COALESCE(sum(bal.overdue),0)::float8 overdue, bool_or(sh.n > 1) shared,
      max(ord.last_order)::text last_order, COALESCE(bool_or(ord.gap IS NOT NULL AND ord.last_order + ceil(ord.gap)::int <= $1::date), false) due
    FROM m JOIN sh USING (client_id) LEFT JOIN bal USING (client_id) LEFT JOIN ord USING (client_id) GROUP BY m.id`, repId ? [today, repId] : [today]);
  return r.rows.map(x => ({ ...x, unpaid: Math.round(x.unpaid), overdue: Math.round(x.overdue), shared: !!x.shared, due: !!x.due }));
}
