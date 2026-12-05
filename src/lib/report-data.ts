import { query } from "@/lib/db";
import { riyadhDateParts } from "@/lib/plan-reminders";

export class AnnualReportFilterError extends Error {}

// Annual targets cannot be compared with a partial or cross-year sales window.
export function annualReportSelection(params: URLSearchParams, allowFormat = false) {
  const allowed = new Set(['reportType', 'year', 'repId', 'search', 'from', 'to', ...(allowFormat ? ['format'] : [])]);
  if ([...params.keys()].some(key => !allowed.has(key) || params.getAll(key).length !== 1))
    throw new AnnualReportFilterError('Unsupported annual report filter');
  const rawYear = params.get('year') ?? riyadhDateParts().date.slice(0, 4);
  if (!/^20[0-9]{2}$/.test(rawYear)) throw new AnnualReportFilterError('Invalid annual report year');
  const year = Number(rawYear), from = params.get('from'), to = params.get('to');
  if ((from !== null || to !== null) && (from !== `${year}-01-01` || to !== `${year}-12-31`))
    throw new AnnualReportFilterError('Annual report requires the complete calendar year');
  return {year, repId: params.get('repId'), search: (params.get('search') ?? '').trim().toLowerCase()};
}

export async function getDetailedReportData(searchParams: URLSearchParams, opts: { unlimited?: boolean } = {}) {
  if (searchParams.get('reportType') === 'sales') {
    const {year, repId, search} = annualReportSelection(searchParams, true);
    const values: unknown[] = [year, `${year}-01-01`, `${year + 1}-01-01`];
    const conditions = ["u.role='sales_rep'"];
    if (repId) { values.push(repId); conditions.push(`u.id=$${values.length}`); }
    if (search) { values.push(`%${search}%`); conditions.push(`LOWER(u.name) LIKE $${values.length}`); }
    const sales = await query(`SELECT u.id AS rep_id,u.name AS rep_name,
      COALESCE(y.annual_amount,0)::numeric AS annual_sales_target,
      COALESCE(s.achieved,0)::numeric AS achieved,
      GREATEST(COALESCE(y.annual_amount,0)-COALESCE(s.achieved,0),0)::numeric AS remaining
      FROM users u LEFT JOIN rep_target_years y ON y.rep_id=u.id AND y.year=$1
      LEFT JOIN (SELECT fs.rep_id,
        SUM(fs.value) AS achieved
        FROM daftra_sales_v fs WHERE fs.status='approved' AND fs.month >= $2::date AND fs.month < $3::date
        GROUP BY fs.rep_id) s ON s.rep_id=u.id
      WHERE ${conditions.join(' AND ')} ORDER BY remaining DESC,u.name`, values);
    return {totals:{visits:0,active_reps:0,doctors:0,samples:0,orders:0},
      visits:[],products:[],samples:[],sampleDoctors:[],sales:sales.rows};
  }
  const repId=searchParams.get("repId"), productId=searchParams.get("productId"), search=searchParams.get("search")?.trim().toLowerCase()||"", city=searchParams.get("city"), status=searchParams.get("status"), from=searchParams.get("from"), to=searchParams.get("to");
  const vals:unknown[]=[]; const conds=["true"];
  const add=(sql:string,value:unknown)=>{vals.push(value);conds.push(sql.replace("?",`$${vals.length}`));};
  if(repId)add("v.sales_rep_id=?",repId);
  if(from)add("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date >= ?::date",from);
  if(to)add("(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date <= ?::date",to);
  if(city)add("d.city=?",city);
  if(status)add("v.status=?",status);
  if(search){vals.push(`%${search}%`);const si=vals.length;conds.push(`(LOWER(u.name) LIKE $${si} OR LOWER(d.name) LIKE $${si} OR LOWER(COALESCE(d.clinic_name,'')) LIKE $${si} OR LOWER(COALESCE(d.city,'')) LIKE $${si})`);}
  let productParamIndex=0;
  if(productId){vals.push(productId);productParamIndex=vals.length;conds.push(`(EXISTS(SELECT 1 FROM visit_items vf WHERE vf.visit_id=v.id AND vf.product_id=$${productParamIndex}) OR EXISTS(SELECT 1 FROM visit_presented_products vf WHERE vf.visit_id=v.id AND vf.product_id=$${productParamIndex}))`);}
  const where=conds.join(" AND ");
  const productLineFilter=productParamIndex?`AND vi.product_id=$${productParamIndex}`:"";
  const productReportFilter=productParamIndex?`AND c.product_id=$${productParamIndex}`:"";
  const presentedReportFilter=productParamIndex?` AND vp.product_id=$${productParamIndex}`:"";

  const totals=await query(`SELECT count(DISTINCT v.id)::int visits,count(DISTINCT v.sales_rep_id)::int active_reps,count(DISTINCT v.doctor_id)::int doctors,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='sample'),0)::int samples,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='order'),0)::int orders
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id LEFT JOIN visit_items vi ON vi.visit_id=v.id ${productLineFilter} WHERE ${where}`,[...vals]);

  const visits=await query(`SELECT v.id,v.visited_at,v.status,v.notes,u.id rep_id,u.name rep_name,d.id doctor_id,d.name doctor_name,d.clinic_name,d.city,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='sample'),0)::int samples,
    COALESCE(sum(vi.quantity) FILTER(WHERE vi.kind='order'),0)::int orders,
    COALESCE(string_agg(DISTINCT p.name, '، ') FILTER(WHERE vi.kind='sample'),'') sample_products,
    COALESCE(string_agg(DISTINCT p.name, '، ') FILTER(WHERE vi.kind='order'),'') order_products,
    COALESCE((SELECT string_agg(x.label, '، ' ORDER BY x.name)
      FROM (SELECT DISTINCT pp.name, pp.name || ' · ' || CASE vp.reaction WHEN 'interested' THEN 'مهتم' WHEN 'not_interested' THEN 'غير مهتم' ELSE 'محايد' END label
        FROM visit_presented_products vp JOIN products pp ON pp.id=vp.product_id WHERE vp.visit_id=v.id${presentedReportFilter}) x),'') presented_products
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    LEFT JOIN visit_items vi ON vi.visit_id=v.id ${productLineFilter} LEFT JOIN products p ON p.id=vi.product_id
    WHERE ${where} GROUP BY v.id,u.id,u.name,d.id,d.name,d.clinic_name,d.city ORDER BY v.visited_at DESC ${opts.unlimited?'':'LIMIT 1000'}`,[...vals]);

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
    WHERE ${where} ${productReportFilter} GROUP BY p.id,p.name ORDER BY samples DESC,presented DESC,orders DESC,p.name`,[...vals]);

  const samples=await query(`SELECT vi.id,v.visited_at,u.id rep_id,u.name rep_name,d.id doctor_id,d.name doctor_name,d.clinic_name,d.city,p.id product_id,p.name product_name,vi.quantity,vi.sample_purpose
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    JOIN visit_items vi ON vi.visit_id=v.id AND vi.kind='sample' JOIN products p ON p.id=vi.product_id
    WHERE ${where} ${productLineFilter} ORDER BY v.visited_at DESC ${opts.unlimited?'':'LIMIT 2000'}`,[...vals]);

  const sampleDoctors=await query(`SELECT d.id doctor_id,d.name doctor_name,d.clinic_name,d.city,
    count(DISTINCT v.id)::int sample_visits,COALESCE(sum(vi.quantity),0)::int samples,
    count(DISTINCT vi.product_id)::int products_count,string_agg(DISTINCT p.name,'، ' ORDER BY p.name) products,
    string_agg(DISTINCT u.name,'، ' ORDER BY u.name) reps,max(v.visited_at) last_sample
    FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id
    JOIN visit_items vi ON vi.visit_id=v.id AND vi.kind='sample' JOIN products p ON p.id=vi.product_id
    WHERE ${where} ${productLineFilter} GROUP BY d.id,d.name,d.clinic_name,d.city ORDER BY samples DESC,d.name`,[...vals]);

  const salesVals:unknown[]=[];const salesWhere:string[]=["u.role='sales_rep'","u.active=true"];let si=1;
  if(repId){salesVals.push(repId);salesWhere.push(`u.id=$${si++}`)}
  if(search){salesVals.push(`%${search}%`);salesWhere.push(`LOWER(u.name) LIKE $${si++}`)}
  const salesRiyadhYear=riyadhDateParts().date.slice(0,4);
  const salesDateFrom=from||`${salesRiyadhYear}-01-01`,salesDateTo=to||`${salesRiyadhYear}-12-31`;
  salesVals.push(salesDateFrom,salesDateTo);const sf=si++,st=si++;const targetYear=Number(salesDateFrom.slice(0,4));salesVals.push(targetYear);const ty=si++;
  const sales=await query(`SELECT u.id rep_id,u.name rep_name,COALESCE(y.annual_amount,0)::numeric annual_sales_target,
    COALESCE(s.achieved,0)::numeric AS achieved,
    GREATEST(COALESCE(y.annual_amount,0)-COALESCE(s.achieved,0),0)::numeric remaining
    FROM users u LEFT JOIN rep_target_years y ON y.rep_id=u.id AND y.year=$${ty}
    LEFT JOIN (SELECT fs.rep_id,SUM(fs.value) achieved
      FROM daftra_sales_v fs WHERE fs.status='approved' AND fs.month >= $${sf}::date AND fs.month < ($${st}::date + interval '1 day') GROUP BY fs.rep_id) s ON s.rep_id=u.id
    WHERE ${salesWhere.join(' AND ')} ORDER BY remaining DESC`,salesVals);
  return {totals:totals.rows[0],visits:visits.rows,products:products.rows,samples:samples.rows,sampleDoctors:sampleDoctors.rows,sales:sales.rows};
}
