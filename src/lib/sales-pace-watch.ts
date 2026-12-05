import { query } from "@/lib/db";
import { salesPace } from "@/lib/sales-pace";
import { putDaily, type DailyKind } from "@/lib/daily-notify";
import { PACE_BEHIND_PCT } from "@/lib/pace-rules";

/**
 * Daily morning nudge:
 * - Every rep with a target: their own one-line pace message.
 * - Admins on day 10/20/25 and in the last 5 days: a summary of the reps behind pace (status "bad": under PACE_BEHIND_PCT).
 * One row per person per day (unique index on kind + notification_date, migration 077). This is the only pace message a rep gets.
 */
const sar = (n: number) => `${Math.round(n || 0).toLocaleString("en-US")} ر.س`;

const put = (uid: string, kind: DailyKind, msg: string, url: string, day: string, force = false) => putDaily(uid, kind, msg, url, day, { force });

export async function sendPaceNudge(today: string, force = false) {
  try {
    const p = await salesPace(today, null, { sources: false });
    const day = Number(today.slice(8, 10));
    let sent = 0;
    // every rep with a target and at least one work day passed
    for (const r of p.reps) {
      if (!r.target || r.days_passed < 3) continue;
      const msg = r.status === "bad" ? `⚠ متابعة اليوم: المطلوب ${sar(r.required_per_day)} في اليوم × ${r.days_left} يوم متبقٍ · حتى اليوم ${sar(r.actual)} من ${sar(r.target)} (${r.pct}%)`
        : r.status === "warn" ? `📊 متابعة اليوم: ${sar(r.actual)} من ${sar(r.target)} (${r.pct}%) · ${sar(r.required_per_day)} في اليوم × ${r.days_left} يوم متبقٍ`
        : null;
      if (msg) sent += await put(r.rep_id, "sales_pace", msg, "/sales", today, force);
    }
    // admin summary on days 10, 20, 25, and the last 5 days of the month
    const isDanger = day === 10 || day === 20 || day === 25 || day >= p.days - 4;
    if (isDanger) {
      const behind = p.reps.filter(r => r.target && r.status === "bad");
      if (behind.length) {
        const list = behind.slice(0, 5).map(r => `${r.name} ${r.pct}%`).join(" · ");
        const msg = day >= p.days - 4 ? `⏰ آخر ${p.days - day + 1} أيام في الشهر — ${behind.length} مندوب متأخر: ${list}` : `📊 متابعة ${day}/${p.days}: ${behind.length} مندوب تحت ${PACE_BEHIND_PCT}% — ${list}`;
        const admins = (await query<{ id: string }>("SELECT id FROM users WHERE role::text='admin' AND active")).rows;
        for (const a of admins) sent += await put(a.id, "sales_pace", msg, "/sales", today, force);
      }
    }
    return { sent };
  } catch (e) { console.error("pace nudge", e); return { sent: 0 }; }
}
