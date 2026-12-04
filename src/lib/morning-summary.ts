import { query } from "@/lib/db";
import { salesPace } from "@/lib/smart";
import { lastWorkDay } from "@/lib/sales-pace";
import { addDays } from "@/lib/fmt";
import { openFollowupsSql } from "@/lib/followups";


export type Morning = {
  date: string; yesterday: string;
  visits: { total: number; reps: Array<{ name: string; n: number }>; idle: string[] };
  pending: number; onLeave: string[]; followupsToday: number; salesYesterday: number;
  behind?: string[];
};

/**
 * What a manager should know first thing: the last working day's visits (Sun–Thu; on Sunday that is Thursday),
 * idle reps, decisions waiting, who is away, follow-ups due. `yesterday` is that last working day; sales are the calendar day before.
 */
export async function morningSummary(today: string, pending: number, opts: { manager?: boolean } = {}): Promise<Morning> {
  const y = lastWorkDay(today);
  const prev = addDays(today, -1);
  const q = async <T extends Record<string, unknown>>(sql: string, v: unknown[] = []) => (await query<T>(sql, v)).rows;
  const [reps, leave, fu, sales] = await Promise.all([
    q<{ id: string; name: string; n: number }>(`SELECT u.id, u.name, count(v.id) FILTER (WHERE v.status::text='completed')::int n FROM users u
      LEFT JOIN visits v ON v.sales_rep_id=u.id AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date = $1::date
      WHERE u.role='sales_rep' AND u.active GROUP BY u.id, u.name ORDER BY n DESC, u.name`, [y]),
    q<{ requester_id: string; name: string; s: string; e: string }>(`SELECT r.requester_id, u.name, r.start_date::text s, r.end_date::text e FROM service_requests r JOIN users u ON u.id=r.requester_id
      WHERE r.kind='leave' AND r.status IN ('approved','completed','closed') AND r.start_date <= $1::date AND r.end_date >= $2::date`, [today, y]).catch(() => []),
    q<{ n: number }>(`SELECT count(*)::int n FROM (${openFollowupsSql()}) o WHERE o.due = $1::date`, [today]).catch(() => [{ n: 0 }]),
    opts.manager ? Promise.resolve([{ v: 0 }]) : q<{ v: number }>(`SELECT COALESCE(sum(value),0)::float8 v FROM daftra_sales_v WHERE invoice_date = $1::date`, [prev]).catch(() => [{ v: 0 }]),
  ]);
  const pace = await salesPace(today).catch(() => []);
  const awayIds = new Set(leave.filter(l => l.s <= y && l.e >= y).map(l => l.requester_id));
  return {
    date: today, yesterday: y,
    visits: { total: reps.reduce((s, r) => s + r.n, 0), reps: reps.filter(r => r.n > 0).map(r => ({ name: r.name, n: r.n })), idle: reps.filter(r => !r.n && !awayIds.has(r.id)).map(r => r.name) },
    pending,
    onLeave: [...new Set(leave.filter(l => l.s <= today && l.e >= today).map(l => l.name))], followupsToday: fu[0]?.n || 0, salesYesterday: sales[0]?.v || 0,
    behind: pace.filter(p => p.behind).map(p => p.name),
  };
}

export function morningText(m: Morning) {
  const k = (n: number) => Math.round(n).toLocaleString("en-US");
  return [
    `☀️ ${m.yesterday === addDays(m.date, -1) ? "أمس" : "آخر يوم عمل"} ${m.visits.total} زيارة`,
    m.visits.idle.length ? `${m.visits.idle.length} بلا زيارات` : null,
    m.salesYesterday ? `مبيعات ${k(m.salesYesterday)} ر.س` : null,
    m.pending ? `${m.pending} بانتظار قرارك` : null,
    m.behind?.length ? `متأخرون عن الهدف: ${m.behind.join("، ")}` : null,
    m.onLeave.length ? `في إجازة: ${m.onLeave.join("، ")}` : null,
  ].filter(Boolean).join(" · ");
}
