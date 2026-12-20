import { sar } from "@/lib/fmt";
import { salesPace } from "@/lib/sales-pace";
import { PACE_BEHIND_PCT } from "@/lib/pace-rules";
import { notify } from "@/lib/notifications/notify";

/**
 * Daily morning nudge:
 * - Every rep with a target: their own one-line pace message.
 * - Admins on day 10/20/25 and in the last 5 days: a summary of the reps behind pace (status "bad": under PACE_BEHIND_PCT).
 * One row per person per day (unique index on kind + notification_date, migration 077). This is the only pace message a rep gets.
 */

export async function sendPaceNudge(today: string, force = false) {
  try {
    const p = await salesPace(today, null, { sources: false });
    const day = Number(today.slice(8, 10));
    let sent = 0;
    // every rep with a target and at least one work day passed
    for (const r of p.reps) {
      if (!r.target || r.days_passed < 3) continue;
      // after the month's last working day there is no daily need: say what is still missing instead of «× 0 يوم»
      const msg = !r.days_left ? (r.remaining > 0 && r.status !== "good" ? `📊 انتهت أيام العمل هذا الشهر: ${sar(r.actual)} من ${sar(r.target)} · المتبقي على الهدف ${sar(r.remaining)}` : null)
        : r.status === "bad" ? `⚠ متابعة اليوم: المطلوب ${sar(r.required_per_day)} في اليوم × ${r.days_left} يوم متبقٍ · حتى اليوم ${sar(r.actual)} من ${sar(r.target)} (${r.pct}%)`
        : r.status === "warn" ? `📊 متابعة اليوم: ${sar(r.actual)} من ${sar(r.target)} (${r.pct}%) · ${sar(r.required_per_day)} في اليوم × ${r.days_left} يوم متبقٍ`
        : null;
      if (msg) sent += (await notify({ kind: "sales_pace", to: r.rep_id, message: msg, url: "/sales", day: today, refresh: force })).written;
    }
    // admin summary on days 10, 20, 25, and the last 5 days of the month
    const isDanger = day === 10 || day === 20 || day === 25 || day >= p.days - 4;
    if (isDanger) {
      const behind = p.reps.filter(r => r.target && r.status === "bad");
      if (behind.length) {
        const list = behind.slice(0, 5).map(r => `${r.name} ${r.pct}%`).join(" · ");
        const msg = day >= p.days - 4 ? `⏰ آخر ${p.days - day + 1} أيام في الشهر — ${behind.length} مندوب متأخر: ${list}` : `📊 متابعة ${day}/${p.days}: ${behind.length} مندوب تحت ${PACE_BEHIND_PCT}% — ${list}`;
        sent += (await notify({ kind: "sales_pace", to: { group: "admins" }, message: msg, url: "/sales", day: today, refresh: force })).written;
      }
    }
    return { sent };
  } catch (e) { console.error("pace nudge", e); return { sent: 0 }; }
}
