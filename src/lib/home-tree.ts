import { query } from "@/lib/db";
import { commitmentFor } from "@/lib/commitment";
import { HOUSE_SELLS } from "@/lib/house";
import { coverageRows, isDone, visitDay } from "@/lib/rep-metrics";
import { leaveDays, monthEnd, ownersByMonth, productList, yearPlans } from "@/lib/targets";
import { workDays } from "@/lib/targets-core";
import type { TreeData } from "@/lib/home-tree-core";

const TOP_CLINICS = 4;
const r2 = (x: number) => Math.round(x * 100) / 100;
const DONE_FATES = new Set(["on_day", "early", "late"]);

/**
 * The month behind the home's tree, one value per working day (Sun–Thu). Same sources and rules as the pages it sums up:
 * sales are daftra_sales_v.value and the month targets of lib/targets (the figures of /sales), planned visits are judged by
 * lib/commitment («الالتزام بالخطة»), class-A doctors by rep-metrics.coverageRows. What was sold on a Friday or a Saturday is
 * put on the working day before it (on the first one at the start of a month), so the days always add up to the month.
 */
export async function homeTree(today: string): Promise<TreeData> {
  const month = today.slice(0, 7), from = `${month}-01`, to = monthEnd(month), days = workDays(from, to), N = days.length;
  const td = days.filter(d => d <= today).length - 1, at = (d: string) => Math.max(0, days.filter(x => x <= d).length - 1), zero = () => Array.from({ length: N }, () => 0);
  const [users, products, sales] = await Promise.all([
    query<{ id: string; name: string; house: boolean }>(`SELECT id::text id, name, house FROM users WHERE role='sales_rep' AND ${HOUSE_SELLS} ORDER BY house, name`),
    productList(),
    query<{ rep_id: string | null; product_id: string | null; key: string | null; clinic: string; day: string; v: number }>(`
      SELECT s.rep_id::text rep_id, s.product_id::text product_id, COALESCE(s.clinic_id::text, 'k' || s.client_id::text) AS key, COALESCE(max(c.name), max(s.client_name), '—') clinic, s.invoice_date::text AS day, sum(s.value)::float8 v
      FROM daftra_sales_v s LEFT JOIN clinics c ON c.id=s.clinic_id WHERE s.invoice_date BETWEEN $1::date AND $2::date GROUP BY 1, 2, 3, 5`, [from, today]),
  ]);
  const ids = users.rows.filter(u => !u.house).map(u => u.id);
  const [ownerOf, plans, leaves, cm, cover, firstA] = await Promise.all([
    ownersByMonth(products), yearPlans(Number(month.slice(0, 4)), products), leaveDays(ids, from, to),
    commitmentFor(from, to, { repIds: ids, today, detail: true }), coverageRows(ids, month, today),
    query<{ rep_id: string; doctor_id: string; day: string }>(`SELECT v.sales_rep_id::text rep_id, v.doctor_id::text doctor_id, min(${visitDay()})::text AS day FROM visits v
      WHERE v.sales_rep_id = ANY($1::uuid[]) AND ${isDone()} AND ${visitDay()} BETWEEN $2::date AND $3::date GROUP BY 1, 2`, [ids, from, today]),
  ]);
  const items = cm.items ?? [], docs = [...new Set(items.map(i => i.doctor_id))];
  const cls = new Map((docs.length ? (await query<{ id: string; c: string | null }>("SELECT id::text id, NULLIF(upper(btrim(classification)),'') c FROM doctors WHERE id = ANY($1::uuid[])", [docs])).rows : []).map(d => [d.id, d.c ?? ""]));
  const seen = new Map(firstA.rows.map(x => [`${x.rep_id}|${x.doctor_id}`, x.day]));
  const target = (pid: string) => plans.get(pid)?.months.find(c => c.month === month)?.amount ?? 0;
  const series = (rows: typeof sales.rows) => { const a = zero(); for (const x of rows) a[at(x.day)] += Number(x.v); return a.map(r2); };
  const name = new Map(products.map(p => [p.id, p.name])), known = new Set(users.rows.map(u => u.id));

  const reps = users.rows.map(u => {
    const own = sales.rows.filter(s => s.rep_id === u.id), mine = products.filter(p => ownerOf(p, month) === u.id), off = leaves.get(u.id) ?? new Set<string>();
    const list = mine.map(p => ({ id: p.id, name: p.name, target: target(p.id), a: series(own.filter(s => s.product_id === p.id)) }));
    // what he sold of a product that is not his this month (or is not listed) stays in his total
    const rest = own.filter(s => !mine.some(p => p.id === s.product_id));
    if (rest.length) list.push({ id: "other", name: "منتجات أخرى", target: 0, a: series(rest) });
    const plan = items.filter(i => i.rep_id === u.id), by = new Map<string, { cls: string; plan: number[]; done: number[] }>();
    for (const i of plan) { const c = cls.get(i.doctor_id) ?? "", row = by.get(c) ?? { cls: c, plan: zero(), done: zero() }; row.plan[at(i.day)]++; if (DONE_FATES.has(i.fate)) row.done[at(i.day)]++; by.set(c, row); }
    const classA = cover.filter(c => c.rep_id === u.id && c.cls?.trim() === "A"), a = zero();
    for (const c of classA) { const day = seen.get(`${u.id}|${c.doctor_id}`); if (day) a[at(day)]++; }
    return { id: u.id, name: u.name, house: u.house, off: days.flatMap((d, i) => off.has(d) ? [i] : []), products: list,
      visits: { open: plan.filter(i => i.fate === "open" && i.day <= today).length, outside: cm.reps.find(r => r.rep_id === u.id)?.outside ?? 0, cls: [...by.values()].sort((x, y) => (x.cls || "~").localeCompare(y.cls || "~")) },
      classA: classA.length ? { total: classA.length, a } : null };
  }).filter(r => !r.house || r.products.length > 0);

  const ofProduct = (id: string, label: string, rep: string, goal: number, rows: typeof sales.rows) => {
    const clinics = [...new Set(rows.map(s => s.key))].map(k => { const own = rows.filter(s => s.key === k); return { id: k ?? "-", name: own[0].clinic, a: series(own), total: own.reduce((s, x) => s + Number(x.v), 0) }; }).sort((x, y) => y.total - x.total);
    const top = clinics.slice(0, clinics.length > TOP_CLINICS + 1 ? TOP_CLINICS : TOP_CLINICS + 1), others = clinics.slice(top.length);
    return { id, name: label, rep, target: goal, a: series(rows), clinics: [...top.map(({ id: cid, name: cname, a }) => ({ id: cid, name: cname, a })),
      ...(others.length ? [{ id: "rest", name: `باقي العيادات (${others.length})`, a: others.reduce((t, c) => t.map((v, i) => r2(v + c.a[i])), zero()) }] : [])] };
  };
  const list = products.map(p => ofProduct(p.id, p.name, p.rep_name ?? "", target(p.id), sales.rows.filter(s => s.product_id === p.id))).filter(p => p.target > 0 || p.a.some(v => v));
  const unlisted = sales.rows.filter(s => !s.product_id || !name.has(s.product_id));
  if (unlisted.length) list.push(ofProduct("other", "منتجات أخرى", "", 0, unlisted));
  return { today, month, days, td, reps, products: list, former: series(sales.rows.filter(s => s.rep_id && !known.has(s.rep_id))), noRep: r2(sales.rows.filter(s => !s.rep_id).reduce((s, x) => s + Number(x.v), 0)) };
}
