import { isDone } from "@/lib/rep-metrics";
import { query } from "@/lib/db";
import { annualByRep } from "@/lib/targets";
import { riyadhDateParts } from "@/lib/plan-reminders";
import { visitCitySql, visitClinicNameSql } from "@/lib/visit-clinic";

class AnnualReportFilterError extends Error {}

// Annual targets cannot be compared with a partial or cross-year sales window.
export function annualReportSelection(params: URLSearchParams) {
  const allowed = new Set(['reportType', 'year', 'repId', 'search', 'from', 'to']);
  if ([...params.keys()].some(key => !allowed.has(key) || params.getAll(key).length !== 1))
    throw new AnnualReportFilterError('Unsupported annual report filter');
  const rawYear = params.get('year') ?? riyadhDateParts().date.slice(0, 4);
  if (!/^20[0-9]{2}$/.test(rawYear)) throw new AnnualReportFilterError('Invalid annual report year');
  const year = Number(rawYear), from = params.get('from'), to = params.get('to');
  if ((from !== null || to !== null) && (from !== `${year}-01-01` || to !== `${year}-12-31`))
    throw new AnnualReportFilterError('Annual report requires the complete calendar year');
  return {year, repId: params.get('repId'), search: (params.get('search') ?? '').trim().toLowerCase()};
}

/** Annual target (lib/targets: the sum of the rep's products) against Daftra sales for every rep (active or not) for one calendar year. */
async function annualSales(year: number, repId: string | null, search: string) {
  const values: unknown[] = [`${year}-01-01`, `${year + 1}-01-01`];
  const conditions = ["u.role='sales_rep'", "u.sales_to IS NULL"];
  if (repId) { values.push(repId); conditions.push(`u.id=$${values.length}`); }
  if (search) { values.push(`%${search}%`); conditions.push(`LOWER(u.name) LIKE $${values.length}`); }
  const [rows, targets] = await Promise.all([query<{ rep_id: string; rep_name: string; house: boolean; achieved: string }>(`SELECT u.id AS rep_id,u.name AS rep_name,u.house,
    COALESCE(s.achieved,0)::numeric AS achieved
    FROM users u
    LEFT JOIN (SELECT fs.rep_id, SUM(fs.value) AS achieved
      FROM daftra_sales_v fs WHERE fs.status='approved' AND fs.month >= $1::date AND fs.month < $2::date
      GROUP BY fs.rep_id) s ON s.rep_id=u.id
    WHERE ${conditions.join(' AND ')} ORDER BY u.name`, values), annualByRep(year)]);
  // eliteSkin is listed only once it has something to show
  return rows.rows.filter(r => !r.house || Number(r.achieved) || targets.get(r.rep_id)?.amount).map(r => {
    const target = Math.round((targets.get(r.rep_id)?.amount ?? 0) * 100) / 100, achieved = Number(r.achieved);
    return { rep_id: r.rep_id, rep_name: r.rep_name, annual_sales_target: target, achieved, remaining: Math.max(0, Math.round((target - achieved) * 100) / 100) };
  }).sort((a, b) => b.remaining - a.remaining || a.rep_name.localeCompare(b.rep_name));
}

/** Rows for the workbook sheets. `reportType=sales` returns the annual sheet only; otherwise the visit sheets for from/to, rep and city. */
export async function getDetailedReportData(searchParams: URLSearchParams) {
  if (searchParams.get('reportType') === 'sales') {
    const {year, repId, search} = annualReportSelection(searchParams);
    return {visits:[],products:[],samples:[],sampleDoctors:[],sales:await annualSales(year, repId, search)};
  }
  const repId=searchParams.get("repId"), city=searchParams.get("city"), from=searchParams.get("from"), to=searchParams.get("to");
  const vals:unknown[]=[]; const conds=["true"];
  const add=(sql:string,value:unknown)=>{vals.push(value);conds.push(sql.replace("?",`$${vals.length}`));};
  if(repId)add("v.sales_rep_id=?",repId);
  if(from)add("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date >= ?::date",from);
  if(to)add("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date <= ?::date",to);
  if(city)add(`${visitCitySql()}=?`,city);
  const where=conds.join(" AND ");

  const visits=await query(`SELECT v.id,v.visited_at,v.status,v.notes,u.id rep_id,u.name rep_name,d.id doctor_id,d.name doctor_name,${visitClinicNameSql()} clinic_name,${visitCitySql()} city,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='sample'),0)::int samples,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='order'),0)::int orders,
    COALESCE(string_agg(DISTINCT p.name, '، ') FILTER(WHERE vi.kind='sample'),'') sample_products,
    COALESCE(string_agg(DISTINCT p.name, '، ') FILTER(WHERE vi.kind='order'),'') order_products,
    COALESCE((SELECT string_agg(x.label, '، ' ORDER BY x.name)
      FROM (SELECT DISTINCT pp.name, pp.name || ' · ' || CASE vp.reaction WHEN 'interested' THEN 'مهتم' WHEN 'not_interested' THEN 'غير مهتم' ELSE 'محايد' END label
        FROM visit_presented_products vp JOIN products pp ON pp.id=vp.product_id WHERE vp.visit_id=v.id) x),'') presented_products
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    LEFT JOIN visit_items vi ON vi.visit_id=v.id LEFT JOIN products p ON p.id=vi.product_id
    WHERE ${where} GROUP BY v.id,u.id,u.name,d.id,d.name,d.clinic_name,d.city ORDER BY v.visited_at DESC`,[...vals]);

  const products=await query(`WITH item_product AS (
      SELECT vi.visit_id,vi.product_id,
        COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='sample'),0)::int samples,
        COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='order'),0)::int orders,
        0::int presented,0::int interested,0::int neutral,0::int not_interested
      FROM visit_items vi GROUP BY vi.visit_id,vi.product_id
    ), presented_product AS (
      SELECT vp.visit_id,vp.product_id,0::int samples,0::int orders,
        count(*)::int presented,
        count(*) FILTER(WHERE vp.reaction='interested')::int interested,
        count(*) FILTER(WHERE vp.reaction='neutral')::int neutral,
        count(*) FILTER(WHERE vp.reaction='not_interested')::int not_interested
      FROM visit_presented_products vp GROUP BY vp.visit_id,vp.product_id
    ), c AS (
      SELECT * FROM item_product UNION ALL SELECT * FROM presented_product
    )
    SELECT p.id product_id,p.name product_name,
      count(DISTINCT v.id)::int visits,count(DISTINCT v.sales_rep_id)::int reps,count(DISTINCT v.doctor_id)::int doctors,
      COALESCE(sum(c.samples),0)::int samples,COALESCE(sum(c.orders),0)::int orders,
      COALESCE(sum(c.presented),0)::int presented,COALESCE(sum(c.interested),0)::int interested,
      COALESCE(sum(c.neutral),0)::int neutral,COALESCE(sum(c.not_interested),0)::int not_interested,
      max(v.visited_at) last_activity
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    JOIN c ON c.visit_id=v.id JOIN products p ON p.id=c.product_id
    WHERE ${where} AND ${isDone()} GROUP BY p.id,p.name ORDER BY samples DESC,presented DESC,orders DESC,p.name`,[...vals]);

  const samples=await query(`SELECT vi.id,v.visited_at,u.id rep_id,u.name rep_name,d.id doctor_id,d.name doctor_name,${visitClinicNameSql()} clinic_name,${visitCitySql()} city,p.id product_id,p.name product_name,vi.quantity,vi.sample_purpose
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    JOIN visit_items vi ON vi.visit_id=v.id AND vi.kind='sample' JOIN products p ON p.id=vi.product_id
    WHERE ${where} ORDER BY v.visited_at DESC`,[...vals]);

  const sampleDoctors=await query(`SELECT d.id doctor_id,d.name doctor_name,d.clinic_name,d.city,
    count(DISTINCT v.id)::int sample_visits,COALESCE(sum(vi.quantity),0)::int samples,
    count(DISTINCT vi.product_id)::int products_count,string_agg(DISTINCT p.name,'، ' ORDER BY p.name) products,
    string_agg(DISTINCT u.name,'، ' ORDER BY u.name) reps,max(v.visited_at) last_sample
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    JOIN visit_items vi ON vi.visit_id=v.id AND vi.kind='sample' JOIN products p ON p.id=vi.product_id
    WHERE ${where} AND ${isDone()} GROUP BY d.id,d.name,d.clinic_name,d.city ORDER BY samples DESC,d.name`,[...vals]);

  return {visits:visits.rows,products:products.rows,samples:samples.rows,sampleDoctors:sampleDoctors.rows,sales:[]};
}
