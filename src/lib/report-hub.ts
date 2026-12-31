import { query } from "@/lib/db";
import { systemPulse } from "@/lib/system-pulse";
import { house } from "@/lib/house";
import { monthTargets } from "@/lib/targets";
import { repBoard } from "@/lib/rep-board";
import { repScores } from "@/lib/rep-score";
import { PART_AR } from "@/lib/rep-score-core";
import { decliningClients } from "@/lib/clinic-account";
import { reorderDue } from "@/lib/smart";
import { addDays, pct, sar } from "@/lib/fmt";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { pendingPlanSql } from "@/lib/admin-pending";
import { sampleRates } from "@/lib/doctor-stages";
import { visitCitySql, visitClinicSql } from "@/lib/visit-clinic";

/**
 * The decision reports: one loader per view (summary, sales, reps, market, money), all on the same filters.
 * Sales splits come from daftra_sales_v (credited to reps by product); profit, collection and costs from the Daftra mirror (company level).
 * The sales manager gets summary/reps/market without company money (see lib/manager-scope).
 */
export type View = "summary" | "reps" | "market" | "products";
export const VIEWS: View[] = ["summary", "reps", "market", "products"];
export type HubFilters = { from: string; to: string; repId: string; city: string };
export type Tone = "good" | "warn" | "bad" | "info";
export type Kpi = { id: string; label: string; value: number; unit: "sar" | "n" | "pct"; prev: number | null; target: number | null; tone: Tone; view: View };
export type Decision = { level: "danger" | "warn"; text: string; detail: string; href: string; weight: number; assignee?: string; action?: string };

const r0 = (n: number) => Math.round(n || 0);
const delta = (a: number, b: number | null) => b ? Math.round((a - b) / Math.abs(b) * 100) : null;
const span = (f: HubFilters) => Math.round((Date.parse(`${f.to}T00:00:00Z`) - Date.parse(`${f.from}T00:00:00Z`)) / 864e5) + 1;
export const prevOf = (f: HubFilters): HubFilters => ({ ...f, from: addDays(f.from, -span(f)), to: addDays(f.from, -1) });

/** Sales from daftra_sales_v grouped by one dimension, for the period and the one before it, with the filters applied. */
async function salesBy(dim: "rep" | "city" | "client" | "item" | "month", f: HubFilters) {
  const p = prevOf(f);
  const key = { rep: "COALESCE(u.name,'بدون مندوب')", city: "COALESCE(NULLIF(btrim(c.city),''),'بدون مدينة')", client: "COALESCE(c.name, s.client_name)", item: "s.item", month: "to_char(s.invoice_date,'YYYY-MM')" }[dim];
  const extra = dim === "rep" ? ", s.rep_id::text id" : dim === "client" ? ", max(COALESCE(NULLIF(btrim(c.city),''),'')) city, max(s.clinic_id::text) clinic_id" : "";
  const vals: unknown[] = [p.from, f.to, f.from]; const where: string[] = ["s.invoice_date BETWEEN $1::date AND $2::date"];
  if (f.repId) { vals.push(f.repId); where.push(`s.rep_id = $${vals.length}::uuid`); }
  if (f.city) { vals.push(f.city.trim().toLowerCase()); where.push(`lower(btrim(COALESCE(c.city,''))) = $${vals.length}`); }
  const r = await query<{ k: string; cur: number; prev: number; qty: number; id?: string; city?: string; clinic_id?: string }>(`
    SELECT ${key} k${extra}, COALESCE(sum(s.value) FILTER (WHERE s.invoice_date >= $3::date),0)::float8 cur, COALESCE(sum(s.value) FILTER (WHERE s.invoice_date < $3::date),0)::float8 prev,
      COALESCE(sum(s.quantity) FILTER (WHERE s.invoice_date >= $3::date),0)::float8 qty
    FROM daftra_sales_v s LEFT JOIN clinics c ON c.id = s.clinic_id LEFT JOIN users u ON u.id = s.rep_id
    WHERE ${where.join(" AND ")} GROUP BY ${dim === "rep" ? "1, s.rep_id" : "1"} ORDER BY 2 DESC NULLS LAST`, vals).catch(() => ({ rows: [] }));
  return r.rows.map(x => ({ ...x, cur: r0(x.cur), prev: r0(x.prev), qty: Math.round(x.qty * 10) / 10, delta: delta(x.cur, x.prev) }));
}

async function aUnseen(f: HubFilters) {
  const vals: unknown[] = [f.from, f.to]; let w = "";
  if (f.city) { vals.push(f.city.trim().toLowerCase()); w = `AND lower(btrim(COALESCE(d.city,''))) = $3`; }
  return (await query<{ city: string; a: number; seen: number }>(`SELECT COALESCE(NULLIF(btrim(d.city),''),'بدون مدينة') city, count(*)::int a,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM visits v WHERE v.doctor_id=d.id AND ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date))::int seen
    FROM doctors d WHERE d.status='active' AND upper(COALESCE(d.classification,''))='A' ${w} GROUP BY 1 ORDER BY count(*) DESC`, vals)).rows;
}

/** Visits and doctors per city for the period. */
async function cities(f: HubFilters) {
  const vals: unknown[] = [f.from, f.to]; let rep = "";
  if (f.repId) { vals.push(f.repId); rep = `AND v.sales_rep_id = $3::uuid`; }
  return (await query<{ city: string; doctors: number; visited: number; visits: number }>(`SELECT COALESCE(NULLIF(btrim(d.city),''),'بدون مدينة') city, count(DISTINCT d.id)::int doctors,
      count(DISTINCT v.doctor_id)::int visited, count(v.id)::int visits
    FROM doctors d LEFT JOIN visits v ON v.doctor_id=d.id AND ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date ${rep}
    WHERE d.status='active' GROUP BY 1 ORDER BY 2 DESC`, vals)).rows;
}

export async function hubSummary(f: HubFilters, today: string, manager: boolean) {
  const [pulse, scores, unseen, decl, pend] = await Promise.all([
    systemPulse(f.from, f.to, f.repId || null, today),
    repScores(f.to.slice(0, 7), today).catch(() => null),
    aUnseen(f),
    decliningClients(f.repId || null, today).catch(() => []),
    query<{ n: number }>(`SELECT count(*)::int n FROM plans p WHERE ${pendingPlanSql("p")}`).then(r => r.rows[0]?.n || 0).catch(() => 0),
  ]);
  const c = pulse.cards;
  const sc = (scores?.rows || []).filter(r => r.score !== null && (!f.repId || r.rep_id === f.repId));
  const avg = sc.length ? Math.round(sc.reduce((s, r) => s + r.score!, 0) / sc.length) : 0;
  const avgPrev = sc.filter(r => r.prev !== null).length ? Math.round(sc.filter(r => r.prev !== null).reduce((s, r) => s + r.prev!, 0) / sc.filter(r => r.prev !== null).length) : null;
  const aTot = unseen.reduce((s, x) => s + x.a, 0), aSeen = unseen.reduce((s, x) => s + x.seen, 0);
  const kpis: Kpi[] = [
    { id: "sales", label: "المبيعات", value: c.sales.value, unit: "sar", prev: c.sales.prev, target: c.sales.target || null, tone: c.sales.tone, view: "reps" },
    { id: "visits", label: "الزيارات", value: c.visits.value, unit: "n", prev: c.visits.prev, target: null, tone: c.visits.tone, view: "reps" },
    { id: "a", label: "تغطية أطباء A", value: pct(aSeen, aTot) ?? 0, unit: "pct", prev: null, target: 100, tone: (pct(aSeen, aTot) ?? 0) >= 80 ? "good" : (pct(aSeen, aTot) ?? 0) >= 60 ? "warn" : "bad", view: "market" },
    { id: "score", label: "تقييم الفريق", value: avg, unit: "n", prev: avgPrev, target: 100, tone: avg >= 80 ? "good" : avg >= 60 ? "warn" : "bad", view: "reps" },
  ];
  const d: Decision[] = [];
  for (const t of pulse.team) if (t.target > 0 && t.sales_pct !== null && t.sales_pct < 75)
    d.push({ level: t.sales_pct < 50 ? "danger" : "warn", text: `${t.name} حقق ${t.sales_pct}% فقط من هدفه`, detail: `${sar(t.sales)} من ${sar(t.target)}`, href: `/admin/reps/${t.id}`, weight: t.target - t.sales, assignee: t.name, action: "التركيز على أهم العملاء الذين لم يشتروا" });
  for (const x of decl.slice(0, 6)) d.push({ level: x.status === "stopped" ? "danger" : "warn", text: x.status === "stopped" ? `${x.name} توقف عن الطلب منذ ${x.days_since} يوم` : `${x.name} يطلب أقل بـ ${Math.abs(Math.round(x.change ?? 0))}%`,
    detail: `متوسطه ${sar(x.monthly_avg)} شهريًا${x.rep_name ? ` · ${x.rep_name}` : ""}`, href: x.doctor_id ? `/doctors/${x.doctor_id}` : "/admin/reports?view=market", weight: x.monthly_avg * (x.status === "stopped" ? 3 : 2), assignee: x.rep_name || undefined, action: x.status === "stopped" ? "زيارة عاجلة واستعادة العميل" : "متابعة وعرض بديل" });
  if (aTot && aTot - aSeen > 0) d.push({ level: aSeen / aTot < 0.6 ? "danger" : "warn", text: `${aTot - aSeen} طبيب A لم يزرهم أحد في الفترة`, detail: unseen.filter(x => x.a > x.seen).slice(0, 3).map(x => `${x.city} ${x.a - x.seen}`).join(" · "), href: "/plans?tab=coverage", weight: (aTot - aSeen) * 500 });
  for (const r of sc.filter(r => r.score! < 50)) d.push({ level: "warn", text: `تقييم ${r.name} ${r.score}/100`, detail: r.lift ? `أضعف بند: ${PART_AR[r.lift]}` : "", href: `/admin/reps/${r.rep_id}`, weight: (50 - r.score!) * 300 });
  if (pend) d.push({ level: "warn", text: `${pend} خطة بانتظار اعتمادك`, detail: "", href: "/plans", weight: pend * 1000 });
  if (c.expenses.pending_n && !manager) d.push({ level: "warn", text: `${c.expenses.pending_n} مصروف بانتظار موافقتك`, detail: sar(c.expenses.pending), href: "/expenses", weight: c.expenses.pending });
  return { kpis, decisions: d.sort((a, b) => (a.level === b.level ? 0 : a.level === "danger" ? -1 : 1) || b.weight - a.weight).slice(0, 5), more: Math.max(0, d.length - 5) };
}

/** Ranking of the active reps for the month of the period's end, from the same rows as «المناديب». */
export async function hubReps(f: HubFilters, today: string, manager: boolean) {
  const month = f.to.slice(0, 7), line = f.repId ? null : await house();
  const [b, sold, goal] = await Promise.all([repBoard(today, { manager, month, repId: f.repId || undefined, active: true }),
    line ? query<{ v: number }>("SELECT COALESCE(sum(value),0)::float8 v FROM daftra_sales_v WHERE rep_id=$1 AND month=$2::date", [line.id, `${month}-01`]) : null,
    line ? monthTargets([line.id], month) : null]);
  const sales = r0(sold?.rows[0]?.v ?? 0), target = r0(line ? goal!.get(line.id) ?? 0 : 0);
  // eliteSkin has no visits or score to rank: its month's sales are given beside the ranking
  return { month: b.month, house: line && (sales || target) ? { name: line.name, sales, target } : null, rows: [...b.rows].sort((x, y) => (y.score ?? -1) - (x.score ?? -1)) };
}

async function clinicSales(f: HubFilters) {
  const vals: unknown[] = [f.from, f.to]; const where: string[] = ["s.clinic_id IS NOT NULL", "s.invoice_date >= $1::date", "s.invoice_date < $2::date"];
  if (f.repId) { vals.push(f.repId); where.push(`s.rep_id = $${vals.length}::uuid`); }
  if (f.city) { vals.push(f.city.trim().toLowerCase()); where.push(`lower(btrim(COALESCE(c.city,''))) = $${vals.length}`); }
  return (await query<{ clinic_id: string; clinic_name: string; rep_name: string; sales: number; units: number; visits: number; last_visit: string | null }>(
    `SELECT s.clinic_id::text clinic_id, c.name clinic_name, COALESCE(u.name,'—') rep_name,
            SUM(s.value)::float8 sales, SUM(s.quantity)::float8 units,
            (SELECT count(*) FROM visits v JOIN doctors d ON d.id = v.doctor_id WHERE ${visitClinicSql()} = s.clinic_id AND ${isDone()} AND ${visitDay()} BETWEEN $1::date AND $2::date)::int visits,
            (SELECT max(${visitDay("v2")})::text FROM visits v2 JOIN doctors d2 ON d2.id = v2.doctor_id WHERE ${visitClinicSql("v2", "d2")} = s.clinic_id AND ${isDone("v2")}) last_visit
     FROM daftra_sales_v s JOIN clinics c ON c.id = s.clinic_id LEFT JOIN users u ON u.id = s.rep_id
     WHERE ${where.join(" AND ")}
     GROUP BY s.clinic_id, c.name, u.name ORDER BY sales DESC`, vals).catch(() => ({ rows: [] }))).rows;
}

export async function hubMarket(f: HubFilters, today: string) {
  const [decl, due, unseen, cs, growth, topClinics] = await Promise.all([
    decliningClients(f.repId || null, today).catch(() => []),
    reorderDue(today, { repId: f.repId || undefined, ahead: 10 }).catch(() => []),
    aUnseen(f), cities(f), salesBy("client", f), clinicSales(f),
  ]);
  const inCity = (c: string | null | undefined) => !f.city || (c || "").trim().toLowerCase() === f.city.trim().toLowerCase();
  const ids = [...new Set([...decl.map(x => x.clinic_id), ...due.map(x => x.clinic_id)].filter(Boolean))] as string[];
  const cityOf = new Map((ids.length ? (await query<{ id: string; city: string | null }>("SELECT id, city FROM clinics WHERE id = ANY($1::uuid[])", [ids])).rows : []).map(r => [r.id, r.city]));
  const here = (clinicId: string | null) => !f.city || (!!clinicId && inCity(cityOf.get(clinicId)));
  const csales = await salesBy("city", f);
  const sm = new Map(csales.map(x => [x.k, x]));
  return {
    clinics: topClinics.map(c => ({ ...c, sales: r0(c.sales), units: r0(c.units) })),
    declining: decl.filter(x => here(x.clinic_id)).map(x => ({ name: x.name, clinic: x.clinic_name, rep: x.rep_name, status: x.status, days: x.days_since, change: x.change, monthly: r0(x.monthly_avg), last: x.last, doctor_id: x.doctor_id })),
    reorder: due.filter(x => here(x.clinic_id)).map(x => ({ clinic: x.clinic_name, next: x.next_expected, days_to: x.days_to, gap: x.usual_gap, monthly: r0(x.monthly_avg), top: x.top.slice(0, 2).join("، "), doctor_id: x.doctors[0]?.id || "" })),
    cities: cs.filter(x => inCity(x.city)).map(x => { const u = unseen.find(y => y.city === x.city); const s = sm.get(x.city); return { city: x.city, doctors: x.doctors, visited: x.visited, coverage: pct(x.visited, x.doctors), visits: x.visits,
      a: u?.a ?? 0, a_unseen: u ? u.a - u.seen : 0, sales: s?.cur ?? 0, sales_delta: s?.delta ?? null }; }),
    growing: growth.filter(x => x.prev > 0 && x.cur > x.prev).sort((a, b) => (b.cur - b.prev) - (a.cur - a.prev)).slice(0, 10).map(x => ({ name: x.k, city: x.city || "", sales: x.cur, prev: x.prev, delta: x.delta })),
    newClients: growth.filter(x => !x.prev && x.cur > 0).slice(0, 10).map(x => ({ name: x.k, city: x.city || "", sales: x.cur })),
  };
}

export async function hubProducts(f: HubFilters, today: string) {
  const vals: unknown[] = [f.from, f.to]; const where: string[] = ["(v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date"];
  const salesWhere: string[] = ["s.invoice_date BETWEEN $1::date AND $2::date"];
  if (f.repId) { vals.push(f.repId); where.push(`v.sales_rep_id = $${vals.length}::uuid`); salesWhere.push(`s.rep_id = $${vals.length}::uuid`); }
  if (f.city) { vals.push(f.city.trim().toLowerCase()); where.push(`lower(btrim(COALESCE(${visitCitySql()}, cl.city, ''))) = $${vals.length}`); salesWhere.push(`lower(btrim(COALESCE(c.city, ''))) = $${vals.length}`); }
  const [presented, sampled, sold, objections, rates] = await Promise.all([
    query<{ product_id: string; product: string; presented: number; interested: number; neutral: number; not_interested: number; doctors: number; reps: number }>(`
      SELECT pp.product_id::text, p.name product, count(*)::int presented,
        count(*) FILTER (WHERE pp.reaction='interested')::int interested,
        count(*) FILTER (WHERE pp.reaction='neutral')::int neutral,
        count(*) FILTER (WHERE pp.reaction='not_interested')::int not_interested,
        count(DISTINCT v.doctor_id)::int doctors, count(DISTINCT v.sales_rep_id)::int reps
      FROM visit_presented_products pp JOIN visits v ON v.id=pp.visit_id JOIN products p ON p.id=pp.product_id
        LEFT JOIN doctors d ON d.id=v.doctor_id LEFT JOIN clinics cl ON cl.id=${visitClinicSql()}
      WHERE ${where.join(" AND ")} GROUP BY pp.product_id, p.name ORDER BY presented DESC`, vals),
    query<{ product_id: string; product: string; sample_units: number; sample_visits: number }>(`
      SELECT vi.product_id::text, p.name product, COALESCE(sum(vi.quantity),0)::int sample_units, count(DISTINCT v.id)::int sample_visits
      FROM visit_items vi JOIN visits v ON v.id=vi.visit_id JOIN products p ON p.id=vi.product_id
        LEFT JOIN doctors d ON d.id=v.doctor_id LEFT JOIN clinics cl ON cl.id=${visitClinicSql()}
      WHERE vi.kind='sample' AND ${where.join(" AND ")} GROUP BY vi.product_id, p.name`, vals),
    query<{ item: string; sales: number; qty: number }>(`
      SELECT s.item, sum(s.value)::float8 sales, sum(s.quantity)::float8 qty
      FROM daftra_sales_v s LEFT JOIN clinics c ON c.id=s.clinic_id
      WHERE ${salesWhere.join(" AND ")} GROUP BY s.item ORDER BY sales DESC`, vals),
    query<{ key: string; count: number }>(`
      SELECT obj.key, count(*)::int FROM visits v, jsonb_array_elements_text(v.insights::jsonb->'objections') obj(key)
        LEFT JOIN doctors d ON d.id=v.doctor_id LEFT JOIN clinics cl ON cl.id=${visitClinicSql()}
      WHERE v.insights IS NOT NULL AND ${where.join(" AND ")} GROUP BY 1 ORDER BY 2 DESC`, vals).catch(() => ({ rows: [] as Array<{ key: string; count: number }> })),
    sampleRates(f.from, f.to, today, { repId: f.repId, city: f.city }),
  ]);
  const sMap = new Map(sampled.rows.map(x => [x.product_id, x]));
  const soldMap = new Map(sold.rows.map(x => [x.item.trim().toLowerCase(), x]));
  const products = presented.rows.map(p => {
    const sm = sMap.get(p.product_id);
    const sl = soldMap.get(p.product.trim().toLowerCase());
    return {
      product: p.product, presented: p.presented, interested: p.interested, neutral: p.neutral, not_interested: p.not_interested,
      interest_pct: p.presented ? Math.round(p.interested / p.presented * 100) : 0,
      doctors: p.doctors, reps: p.reps,
      sample_units: sm?.sample_units ?? 0, sample_visits: sm?.sample_visits ?? 0,
      sales: r0(sl?.sales ?? 0), sold_qty: r0(sl?.qty ?? 0),
      /** samples that turned into a clinic order (lib/sample-core), attempts started in the period */
      conversion: rates.get(p.product_id) ?? null,
    };
  });
  const topSold = sold.rows.filter(x => !presented.rows.some(p => p.product.trim().toLowerCase() === x.item.trim().toLowerCase())).slice(0, 10).map(x => ({ item: x.item, sales: r0(x.sales), qty: r0(x.qty) }));
  return { products, topSold, objections: objections.rows };
}

export async function reportHub(view: View, f: HubFilters, today: string, manager: boolean) {
  switch (view) {
    case "reps": return hubReps(f, today, manager);
    case "market": return hubMarket(f, today);
    case "products": return hubProducts(f, today);
    default: return hubSummary(f, today, manager);
  }
}
export type HubData = { summary: Awaited<ReturnType<typeof hubSummary>>; reps: Awaited<ReturnType<typeof hubReps>>; market: Awaited<ReturnType<typeof hubMarket>>; products: Awaited<ReturnType<typeof hubProducts>> };

const DAY = /^20\d\d-\d\d-\d\d$/;
const UUID = /^[0-9a-f-]{36}$/i;
/** Filters from a query string (defaults: this month to today). */
export function parseHub(sp: URLSearchParams, today: string): HubFilters {
  const from = sp.get("from") || "", to = sp.get("to") || "";
  const ok = DAY.test(from) && DAY.test(to) && from <= to;
  return { from: ok ? from : `${today.slice(0, 7)}-01`, to: ok ? to : today, repId: UUID.test(sp.get("repId") || "") ? sp.get("repId")! : "", city: (sp.get("city") || "").slice(0, 80) };
}
