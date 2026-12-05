import { query } from "@/lib/db";
import { FREQ_DEFAULT } from "@/lib/plan-week-core";
import { pausedSql } from "@/lib/doctor-pauses";

/**
 * A rep's area: the cities the admin gave them (rep_cities), or — when none were set — the cities
 * they actually worked in the last 90 days. Everything here counts only that rep's visits and own-product sales.
 */
export const cityKey = (c: string | null | undefined) => (c || "").trim().toLowerCase();
export const monthDays = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
/** Share of the month already behind us (counts today), for prorating the visits a doctor needs. */
export const monthFrac = (today: string, month = today.slice(0, 7)) => month < today.slice(0, 7) ? 1 : month > today.slice(0, 7) ? 0 : Number(today.slice(8, 10)) / monthDays(month);

export async function repCities(repIds: string[]): Promise<Map<string, { cities: string[]; assigned: boolean }>> {
  const out = new Map<string, { cities: string[]; assigned: boolean }>();
  if (!repIds.length) return out;
  const [set, worked] = await Promise.all([
    query<{ rep_id: string; city: string }>("SELECT rep_id, city FROM rep_cities WHERE rep_id = ANY($1::uuid[]) ORDER BY city", [repIds]),
    query<{ rep_id: string; city: string }>(`SELECT DISTINCT x.rep_id, btrim(d.city) city FROM (
        SELECT v.sales_rep_id rep_id, v.doctor_id FROM visits v WHERE v.sales_rep_id = ANY($1::uuid[]) AND v.visited_at > now() - interval '90 days'
        UNION SELECT p.user_id, pi.doctor_id FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.user_id = ANY($1::uuid[]) AND pi.planned_date > now()::date - 90) x
      JOIN doctors d ON d.id=x.doctor_id WHERE btrim(COALESCE(d.city,'')) <> '' ORDER BY 2`, [repIds]),
  ]);
  for (const id of repIds) {
    const own = set.rows.filter(r => r.rep_id === id).map(r => r.city);
    out.set(id, own.length ? { cities: own, assigned: true } : { cities: worked.rows.filter(r => r.rep_id === id).map(r => r.city), assigned: false });
  }
  return out;
}

export async function frequencies(): Promise<Record<string, number>> {
  const r = await query<{ classification: string; visits_per_month: number }>("SELECT classification, visits_per_month FROM plan_frequencies").catch(() => ({ rows: [] }));
  const f = { ...FREQ_DEFAULT }; for (const x of r.rows) f[String(x.classification).toUpperCase()] = Number(x.visits_per_month);
  return f;
}

/** Light coverage numbers for many reps at once (for the score and the admin matrix): per rep and city, required vs. done this month. */
export async function coverageRows(repIds: string[], month: string, end: string) {
  if (!repIds.length) return [];
  const m1 = `${month}-01`;
  return (await query<{ rep_id: string; city: string; doctor_id: string; cls: string | null; n: number }>(`
    WITH v AS (SELECT sales_rep_id rep_id, doctor_id, count(*)::int n FROM visits WHERE sales_rep_id = ANY($1::uuid[]) AND status::text IN ('completed','follow_up')
      AND (visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date GROUP BY 1, 2)
    SELECT u.id rep_id, btrim(COALESCE(d.city,'')) city, d.id doctor_id, NULLIF(upper(d.classification),'') cls, COALESCE(v.n, 0) n
    FROM unnest($1::uuid[]) u(id) JOIN doctors d ON d.status='active' AND NOT ${pausedSql("u.id", "d.id", "$2::date")}
    LEFT JOIN v ON v.rep_id=u.id AND v.doctor_id=d.id`, [repIds, m1, end])).rows;
}
