import { query } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { repScores, PART_AR, PARTS } from "@/lib/rep-score";
import { cityKey, coverageRows, repCities } from "@/lib/territory";
import { monthTargets } from "@/lib/sales-pace";
import { reorderDue } from "@/lib/smart";
import { classCoverage, expenseRollup, pctOf, changePct, reportEnd, salesSummary, shiftMonth, monthLabel } from "@/lib/monthly-report-core";

export * from "@/lib/monthly-report-core";

const DONE = "('completed','follow_up')";
const R = (x: number) => Math.round(x);

/** Active reps for the admin's picker. */
export async function activeReps() {
  return (await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY name")).rows;
}

/**
 * Everything the monthly rep report prints, for one rep and one month (up to today while the month runs).
 * It reuses the app's own definitions: the score (rep-score), the rep's area and doctor list (territory),
 * month targets (sales-pace, same precedence as the sales hub), own-product sales (daftra_sales_v.rep_id),
 * the open follow-up rules (follow_up_done_at / later completed visit / doctor_followups) and reorder rhythm (smart).
 * Returns null when the id is not an active rep.
 */
export async function monthlyReport(repId: string, month: string, today: string) {
  const rep = (await query<{ id: string; name: string; product: string | null }>(`SELECT u.id, u.name, p.name product FROM users u LEFT JOIN products p ON p.id=u.assigned_product_id
    WHERE u.id=$1 AND u.role='sales_rep' AND u.active`, [repId])).rows[0];
  if (!rep) return null;
  const m1 = `${month}-01`, end = reportEnd(month, today), running = month === today.slice(0, 7);
  // a follow-up is overdue at month end when its date has passed by then (today, while the month runs)
  const overdueBefore = running ? today : addDays(end, 1);
  const year = month.slice(0, 4), prev = shiftMonth(month, -1);
  const months = Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);

  const [cityMap, scores, visits, items, newDocs, cov, fu, salesByMonth, targets, clinics, products, expenses, reorder] = await Promise.all([
    repCities([repId]),
    repScores(month, today, repId),
    query<{ visits: number; days: number; cancelled: number }>(`SELECT count(*) FILTER (WHERE status::text IN ${DONE})::int visits,
        count(DISTINCT (visited_at AT TIME ZONE 'Asia/Riyadh')::date) FILTER (WHERE status::text IN ${DONE})::int days,
        count(*) FILTER (WHERE status::text='cancelled')::int cancelled
      FROM visits WHERE sales_rep_id=$1 AND (visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date`, [repId, m1, end]),
    query<{ sample_units: number; sample_visits: number; order_lines: number; order_units: number; order_visits: number }>(`SELECT
        COALESCE(sum(vi.quantity) FILTER (WHERE vi.kind='sample'),0)::int sample_units,
        count(DISTINCT v.id) FILTER (WHERE vi.kind='sample')::int sample_visits,
        count(*) FILTER (WHERE vi.kind='order' AND vi.approval_status<>'rejected')::int order_lines,
        COALESCE(sum(vi.quantity) FILTER (WHERE vi.kind='order' AND vi.approval_status<>'rejected'),0)::int order_units,
        count(DISTINCT v.id) FILTER (WHERE vi.kind='order' AND vi.approval_status<>'rejected')::int order_visits
      FROM visit_items vi JOIN visits v ON v.id=vi.visit_id
      WHERE v.sales_rep_id=$1 AND v.status::text IN ${DONE} AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2::date AND $3::date`, [repId, m1, end]),
    // doctors this rep visited for the first time this month
    query<{ n: number }>(`SELECT count(*)::int n FROM (SELECT doctor_id, min((visited_at AT TIME ZONE 'Asia/Riyadh')::date) first FROM visits
        WHERE sales_rep_id=$1 AND status::text IN ${DONE} GROUP BY 1) x WHERE x.first BETWEEN $2::date AND $3::date`, [repId, m1, end]),
    coverageRows([repId], month, end),
    followupStats(repId, m1, end, overdueBefore),
    query<{ m: string; v: number }>(`SELECT to_char(month,'YYYY-MM') m, COALESCE(sum(value),0)::float8 v FROM daftra_sales_v
      WHERE rep_id=$1 AND month >= LEAST($2::date, $3::date) AND invoice_date <= $4::date GROUP BY 1`, [repId, `${year}-01-01`, `${prev}-01`, end]).catch(() => ({ rows: [] as Array<{ m: string; v: number }> })),
    Promise.all(months.map(async mm => [mm, (await monthTargets([repId], mm).catch(() => new Map<string, number>())).get(repId) || 0] as const)),
    query<{ name: string; city: string | null; v: number; invoices: number }>(`SELECT COALESCE(c.name, s.client_name) name, c.city, sum(s.value)::float8 v, count(DISTINCT s.invoice_id)::int invoices
      FROM daftra_sales_v s LEFT JOIN clinics c ON c.id=s.clinic_id WHERE s.rep_id=$1 AND s.invoice_date BETWEEN $2::date AND $3::date GROUP BY 1,2 ORDER BY 3 DESC LIMIT 8`, [repId, m1, end]).catch(() => ({ rows: [] as Array<{ name: string; city: string | null; v: number; invoices: number }> })),
    query<{ name: string; v: number; qty: number; prev: number }>(`SELECT COALESCE(p.name, s.item) name,
        COALESCE(sum(s.value) FILTER (WHERE s.month=$2::date),0)::float8 v, COALESCE(sum(s.quantity) FILTER (WHERE s.month=$2::date),0)::float8 qty,
        COALESCE(sum(s.value) FILTER (WHERE s.month=$3::date),0)::float8 prev
      FROM daftra_sales_v s LEFT JOIN products p ON p.id=s.product_id WHERE s.rep_id=$1 AND s.month IN ($2::date, $3::date) AND s.invoice_date <= $4::date
      GROUP BY 1 HAVING sum(s.value) FILTER (WHERE s.month=$2::date) > 0 ORDER BY 2 DESC LIMIT 8`, [repId, m1, `${prev}-01`, end]).catch(() => ({ rows: [] as Array<{ name: string; v: number; qty: number; prev: number }> })),
    query<{ category: string; status: string; amount: number; n: number }>(`SELECT c.name category, e.status, sum(e.amount)::float8 amount, count(*)::int n
      FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE e.rep_id=$1 AND e.expense_date BETWEEN $2::date AND $3::date GROUP BY 1,2`, [repId, m1, end]),
    reorderDue(today, { repId, ahead: 30 }).catch(() => []),
  ]);

  // the rep's list = active, not paused doctors in his cities (the same list the score's coverage uses)
  const keys = new Set((cityMap.get(repId)?.cities || []).map(cityKey));
  const mine = cov.filter(c => !keys.size || keys.has(cityKey(c.city)));
  const aMissed = mine.filter(c => c.cls === "A" && c.n === 0).map(c => c.doctor_id);
  const aList = aMissed.length ? (await query<{ id: string; name: string; clinic: string; city: string; last: string | null }>(`SELECT d.id, d.name, COALESCE(d.clinic_name,'') clinic, COALESCE(btrim(d.city),'') city,
      (SELECT max((v.visited_at AT TIME ZONE 'Asia/Riyadh')::date)::text FROM visits v WHERE v.doctor_id=d.id AND v.sales_rep_id=$2 AND v.status::text IN ${DONE}) last
    FROM doctors d WHERE d.id = ANY($1::uuid[]) ORDER BY last NULLS FIRST, d.name LIMIT 10`, [aMissed, repId])).rows : [];

  const v = visits.rows[0] || { visits: 0, days: 0, cancelled: 0 }, it = items.rows[0];
  const s = scores.rows[0] || null;
  const actual: Record<string, number> = Object.fromEntries(salesByMonth.rows.map(r => [r.m, Number(r.v)]));
  const target: Record<string, number> = Object.fromEntries(targets);
  const exp = expenseRollup(expenses.rows);

  return {
    rep: { id: rep.id, name: rep.name, product: rep.product, cities: cityMap.get(repId)?.cities || [], assigned: !!cityMap.get(repId)?.assigned },
    month, label: monthLabel(month), from: m1, to: end, running, today,
    activity: {
      visits: v.visits, fieldDays: v.days, workDays: s?.raw.workDays ?? 0, perDay: v.days ? Math.round(v.visits / v.days * 10) / 10 : null, cancelled: v.cancelled,
      planned: s?.raw.planned ?? 0, planDone: s?.raw.planDone ?? 0, planPct: s ? pctOf(s.raw.planDone, s.raw.planned) : null,
      newDoctors: newDocs.rows[0]?.n ?? 0,
      samples: { units: it?.sample_units ?? 0, visits: it?.sample_visits ?? 0 }, orders: { lines: it?.order_lines ?? 0, units: it?.order_units ?? 0, visits: it?.order_visits ?? 0 },
    },
    coverage: classCoverage(mine),
    followups: fu.counts,
    sales: {
      ...salesSummary(month, actual, target),
      clinics: clinics.rows.map(c => ({ name: c.name, city: c.city || "", value: R(c.v), invoices: c.invoices })),
      products: products.rows.map(p => ({ name: p.name, value: R(p.v), qty: R(p.qty), prev: R(p.prev), change: changePct(p.v, p.prev) })),
    },
    score: s ? {
      score: s.score, prev: s.prev, lift: s.lift, liftPts: s.liftPts, weights: scores.weights,
      parts: PARTS.map(k => ({ key: k, label: PART_AR[k], weight: scores.weights[k], value: s.parts[k] === null ? null : Math.round(s.parts[k]! * 100) })),
      raw: s.raw,
    } : null,
    expenses: exp,
    next: {
      aMissed: { total: aMissed.length, rows: aList },
      overdue: { total: fu.counts.overdue, rows: fu.overdue },
      reorder: { total: reorder.length, rows: reorder.slice(0, 10).map(r => ({ clinic: r.clinic_name, next: r.next_expected, days_to: r.days_to, monthly: R(r.monthly_avg), top: r.top.slice(0, 2).join("، ") })) },
    },
  };
}
export type MonthlyReport = NonNullable<Awaited<ReturnType<typeof monthlyReport>>>;

/**
 * Follow-ups of the month, by the same rules as lib/followups-sql but as of the month's end:
 * a visit follow-up closes when the rep marks it done or on the next completed visit to that doctor; a task closes when completed.
 * opened = set during the month, closed = closed during the month, overdue = open at month end with its date already passed.
 */
async function followupStats(repId: string, m1: string, end: string, overdueBefore: string) {
  const rows = (await query<{ source: string; doctor: string; clinic: string; due: string; opened: string; closed: string | null; note: string }>(`
    SELECT 'visit' source, d.name doctor, COALESCE(d.clinic_name,'') clinic, v.follow_up_at::date::text due, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text opened,
      (LEAST(v.follow_up_done_at, (SELECT min(v2.visited_at) FROM visits v2 WHERE v2.doctor_id=v.doctor_id AND v2.sales_rep_id=v.sales_rep_id
          AND v2.visited_at>v.visited_at AND v2.status::text IN ${DONE})) AT TIME ZONE 'Asia/Riyadh')::date::text closed,
      COALESCE(v.follow_up_note,'') note
    FROM visits v JOIN doctors d ON d.id=v.doctor_id AND COALESCE(d.status,'active')='active'
    WHERE v.sales_rep_id=$1 AND v.follow_up_at IS NOT NULL AND v.status::text<>'cancelled' AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date <= $2::date
    UNION ALL
    SELECT 'task', d.name, COALESCE(d.clinic_name,''), f.due_at::text, (f.created_at AT TIME ZONE 'Asia/Riyadh')::date::text,
      (f.completed_at AT TIME ZONE 'Asia/Riyadh')::date::text, concat_ws(' — ', NULLIF(f.title,''), NULLIF(f.note,''))
    FROM doctor_followups f JOIN doctors d ON d.id=f.doctor_id AND COALESCE(d.status,'active')='active'
    WHERE f.sales_rep_id=$1 AND f.status<>'cancelled' AND (f.created_at AT TIME ZONE 'Asia/Riyadh')::date <= $2::date`, [repId, end])).rows;
  return followupCounts(rows, m1, end, overdueBefore);
}

/** Pure: opened / closed / overdue at `end` from follow-up rows (dates as YYYY-MM-DD), with the 10 oldest overdue. */
export function followupCounts(rows: Array<{ doctor: string; clinic: string; due: string; opened: string; closed: string | null; note: string }>, m1: string, end: string, overdueBefore: string) {
  const opened = rows.filter(r => r.opened >= m1 && r.opened <= end).length;
  const closed = rows.filter(r => r.closed && r.closed >= m1 && r.closed <= end).length;
  const late = rows.filter(r => r.opened <= end && (!r.closed || r.closed > end) && r.due < overdueBefore).sort((a, b) => a.due.localeCompare(b.due));
  return { counts: { opened, closed, overdue: late.length }, overdue: late.slice(0, 10).map(r => ({ doctor: r.doctor, clinic: r.clinic, due: r.due, note: r.note.slice(0, 120) })) };
}

/** Compact numbers for the AI summary (no names of doctors or clinics beyond the top lists). */
export function aiContext(d: MonthlyReport) {
  return {
    rep: d.rep.name, month: d.label, month_running: d.running, cities: d.rep.cities,
    activity: d.activity, coverage: d.coverage, followups: d.followups,
    sales: { ...d.sales, clinics: d.sales.clinics.slice(0, 5), products: d.sales.products.slice(0, 5) },
    score: d.score ? { score: d.score.score, prev: d.score.prev, parts: d.score.parts.map(p => ({ part: p.label, pct: p.value, weight: p.weight })) } : null,
    expenses: d.expenses.total,
    next_month: { a_doctors_not_visited: d.next.aMissed.total, overdue_followups: d.next.overdue.total, reorders_due: d.next.reorder.total },
  };
}

export const MONTHLY_AI_SYSTEM = `أنت محلل أداء مبيعات في شركة أدوية تجميلية. ستتلقى أرقام التقرير الشهري لمندوب مبيعات بصيغة JSON.
اكتب ملخصًا تنفيذيًا من 3 إلى 5 أسطر باللغة العربية الفصحى وبأسلوب مهني موجّه للإدارة:
- السطر الأول: الحكم العام على أداء الشهر.
- ثم أبرز نقطة قوة وأبرز نقطة ضعف مدعومتين بالأرقام.
- ثم توصية عملية واحدة أو اثنتين للشهر القادم.
القواعد: استخدم الأرقام الواردة فقط ولا تخترع أي رقم، واكتب الأرقام بالأرقام الغربية (0-9)، والمبالغ بالريال السعودي.
لا تستخدم عناوين أو تحيات أو رموزًا تعبيرية أو تنسيق Markdown، واكتب كل سطر جملة واحدة مستقلة.`;
