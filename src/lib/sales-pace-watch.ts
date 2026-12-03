import { query } from "@/lib/db";
import { salesPace } from "@/lib/sales-pace";

/**
 * Daily morning nudge:
 * - Every rep with a target: their own one-line pace message.
 * - Admins on day 10/20/25 and in the last 5 days: a summary of reps below 85%.
 * One row per person per day via `notification_date`.
 */
const sar = (n: number) => `${Math.round(n || 0).toLocaleString("en-US")} ر.س`;

async function put(uid: string, kind: string, msg: string, url: string, day: string, force = false) {
  const has = (await query("SELECT 1 FROM task_notifications WHERE user_id=$1 AND kind=$2 AND notification_date=$3::date LIMIT 1", [uid, kind, day])).rowCount;
  if (has && !force) return 0;
  await query("INSERT INTO task_notifications(user_id,task_id,kind,message,action_url,notification_date) VALUES($1,NULL,$2,$3,$4,$5::date)", [uid, kind, msg, url, day]); return 1;
}

export async function sendPaceNudge(today: string, force = false) {
  try {
    const p = await salesPace(today, null);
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
      const behind = p.reps.filter(r => r.target && (r.status === "bad" || r.status === "warn"));
      if (behind.length) {
        const list = behind.slice(0, 5).map(r => `${r.name} ${r.pct}%`).join(" · ");
        const msg = day >= p.days - 4 ? `⏰ آخر ${p.days - day + 1} أيام في الشهر — ${behind.length} مندوب متأخر: ${list}` : `📊 متابعة ${day}/${p.days}: ${behind.length} مندوب تحت 95% — ${list}`;
        const admins = (await query<{ id: string }>("SELECT id FROM users WHERE role::text='admin' AND active")).rows;
        for (const a of admins) sent += await put(a.id, "sales_pace", msg, "/sales", today, force);
      }
    }
    return { sent };
  } catch (e) { console.error("pace nudge", e); return { sent: 0 }; }
}
