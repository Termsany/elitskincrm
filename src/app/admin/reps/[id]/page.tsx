import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { query } from "@/lib/db";
import { riyadhToday, UUID_RE } from "@/lib/fmt";
import { repBoard } from "@/lib/rep-board";
import { repWeek } from "@/lib/plan-week";
import { weekStartOf } from "@/lib/plan-week-core";
import { isDone, itemDone, visitDay } from "@/lib/rep-metrics";
import { leaveBalances, payrollMonth } from "@/lib/hr";
import { custodyOf } from "@/lib/custody";
import RepProfile from "./RepProfile";
import { TABS, type Tab } from "./tabs";
import { viewerOf } from "@/lib/coaching-core";
import { repCoaching } from "@/lib/coaching";

const PAGE = 25;
type SP = { tab?: string; page?: string; month?: string };

/** One rep: «نظرة», his visits (paged), his plans, the monthly report, «التطوير» (coaching rides) and, for the owner, the custody and the account and HR file. Each tab loads only its own data. */
export default async function RepPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  const { id } = await params, sp = await searchParams;
  if (!UUID_RE.test(id)) notFound();
  const owner = !user.manager, today = riyadhToday();
  const tab: Tab = TABS.some(t => t.key === sp.tab && (owner || !("owner" in t))) ? sp.tab as Tab : "overview";
  const row = (await repBoard(today, { manager: !owner, repId: id })).rows[0];
  if (!row) notFound();

  let body: Parameters<typeof RepProfile>[0]["data"];
  if (tab === "overview") body = { tab, week: await repWeek(id, weekStartOf(today), today) };
  else if (tab === "visits") {
    const page = Math.max(1, Math.min(1000, Number(sp.page) || 1));
    const [list, total] = await Promise.all([
      query<{ id: string; day: string; time: string; status: string; done: boolean; doctor_id: string; doctor: string; clinic: string; cls: string | null; notes: string; samples: number }>(`
        SELECT v.id::text id, ${visitDay()}::text AS day, to_char(v.visited_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') "time", v.status::text status, ${isDone()} done,
          d.id::text doctor_id, d.name doctor, COALESCE(d.clinic_name,'') clinic, NULLIF(upper(d.classification),'') cls, COALESCE(v.notes,'') notes,
          (SELECT COALESCE(sum(vi.quantity),0)::int FROM visit_items vi WHERE vi.visit_id=v.id AND vi.kind='sample') samples
        FROM visits v JOIN doctors d ON d.id=v.doctor_id WHERE v.sales_rep_id=$1 ORDER BY v.visited_at DESC LIMIT ${PAGE} OFFSET $2`, [id, (page - 1) * PAGE]),
      query<{ n: number }>("SELECT count(*)::int n FROM visits WHERE sales_rep_id=$1", [id]),
    ]);
    body = { tab, page, pages: Math.max(1, Math.ceil(total.rows[0].n / PAGE)), total: total.rows[0].n, visits: list.rows };
  } else if (tab === "plans") {
    const plans = await query<{ id: string; period: string; start: string; end: string; status: string; planned: number; done: number }>(`
      SELECT p.id::text id, p.period::text period, p.period_start::text start, p.period_end::text "end", p.status::text status,
        (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) planned,
        (SELECT count(*) FILTER (WHERE ${itemDone()})::int FROM plan_items pi WHERE pi.plan_id=p.id) done
      FROM plans p WHERE p.user_id=$1 ORDER BY p.period_start DESC, p.created_at DESC LIMIT 12`, [id]);
    body = { tab, plans: plans.rows };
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
    <RepProfile row={row} owner={owner} data={body} />
  </AppShell>;
}
