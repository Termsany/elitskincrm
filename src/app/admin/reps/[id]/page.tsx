import { isDone } from "@/lib/rep-metrics";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { query } from "@/lib/db";
import { riyadhToday, UUID_RE } from "@/lib/fmt";
import { repBoard } from "@/lib/rep-board";
import { repWeek } from "@/lib/plan-week";
import { weekStartOf } from "@/lib/plan-week-core";
import { itemDone } from "@/lib/rep-metrics";
import { leaveBalances, payrollMonth } from "@/lib/hr";
import { custodyOf } from "@/lib/custody";
import { repOverview, repVisits } from "@/lib/rep-profile";
import { profileViewer } from "@/lib/rep-profile-core";
import RepProfile from "./RepProfile";
import { pickTab } from "./tabs";
import { viewerOf } from "@/lib/coaching-core";
import { repCoaching } from "@/lib/coaching";
import { deviceStatuses } from "@/lib/devices";
import { clinicBalances } from "@/lib/clinic-balances";

const PAGE = 25;
type SP = { tab?: string; page?: string; month?: string };

/**
 * «ملف المندوب»: «الملف» (his day, target, plan compliance and visit quality, doctors to visit, rides and last visits), his visits
 * (paged), his plans and this week, the monthly report, «التطوير» (coaching rides) and, under «إدارة» for the owner only, the custody
 * and the account and HR file. Each tab loads only its own data. A rep never opens it; the sales manager never gets the owner's tabs.
 */
export default async function RepPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const viewer = profileViewer(user);
  if (!viewer) redirect("/");
  const { id } = await params, sp = await searchParams;
  if (!UUID_RE.test(id)) notFound();
  const owner = viewer === "owner", today = riyadhToday();
  const tab = pickTab(sp.tab, owner);
  const row = (await repBoard(today, { manager: !owner, repId: id })).rows[0];
  if (!row) notFound();
  const device = (await deviceStatuses(user, [id]))[id];

  let body: Parameters<typeof RepProfile>[0]["data"];
  if (tab === "overview") body = { tab, view: JSON.parse(JSON.stringify(await repOverview(id, today, viewerOf(user)!))) };
  else if (tab === "visits") {
    const page = Math.max(1, Math.min(1000, Number(sp.page) || 1));
    const [visits, total] = await Promise.all([repVisits(id, PAGE, (page - 1) * PAGE), query<{ n: number; done: number }>(`SELECT count(*)::int n, count(*) FILTER (WHERE ${isDone()})::int done FROM visits v WHERE v.sales_rep_id=$1`, [id])]);
    body = { tab, page, pages: Math.max(1, Math.ceil(total.rows[0].n / PAGE)), total: total.rows[0].done, visits };
  } else if (tab === "plans") {
    // the sales manager never sees clinic balances: the ranking keeps «حان موعد الطلب» (a sales fact) without the payment line
    const noPayment = owner ? undefined : (await clinicBalances(today, id).catch(() => [])).map(b => ({ ...b, unpaid: 0, overdue: 0 }));
    const [week, plans] = await Promise.all([repWeek(id, weekStartOf(today), today, { balances: noPayment }), query<{ id: string; period: string; start: string; end: string; status: string; planned: number; done: number }>(`
      SELECT p.id::text id, p.period::text period, p.period_start::text start, p.period_end::text "end", p.status::text status,
        (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) planned,
        (SELECT count(*) FILTER (WHERE ${itemDone()})::int FROM plan_items pi WHERE pi.plan_id=p.id) done
      FROM plans p WHERE p.user_id=$1 ORDER BY p.period_start DESC, p.created_at DESC LIMIT 12`, [id])]);
    body = { tab, week, plans: plans.rows };
  } else if (tab === "report") {
    const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(sp.month || "") && sp.month! <= today.slice(0, 7) ? sp.month! : today.slice(0, 7);
    body = { tab, month };
  } else if (tab === "coaching") {
    body = { tab, coaching: JSON.parse(JSON.stringify(await repCoaching(id, viewerOf(user)!))) };
  } else if (tab === "custody") {
    const [custody, products] = await Promise.all([custodyOf(id), query<{ id: string; name: string }>("SELECT id::text id, name FROM products WHERE active ORDER BY sort_order, name")]);
    body = { tab, custody, products: products.rows };
  } else {
    const month = today.slice(0, 7);
    const [acct, products, leave, pay] = await Promise.all([
      query<{ name: string; email: string; job_title: string; university: string; hire_date: string | null; iqama_expiry: string | null; salary: number }>(`
        SELECT u.name, u.email, COALESCE(u.job_title,'') job_title,
          COALESCE(u.university,'') university, u.hire_date::text hire_date, u.iqama_expiry::text iqama_expiry, COALESCE(u.salary,0)::float8 salary
        FROM users u WHERE u.id=$1`, [id]),
      query<{ id: string; name: string }>("SELECT id::text id, name FROM products WHERE active AND rep_id=$1 ORDER BY sort_order, name", [id]),
      leaveBalances([id], Number(today.slice(0, 4))),
      payrollMonth(month, id),
    ]);
    body = { tab, account: acct.rows[0], products: products.rows, leave: leave[id] || null, pay: pay[0] || null, month };
  }
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/reps">
    <RepProfile row={row} owner={owner} data={body} device={device} />
  </AppShell>;
}
