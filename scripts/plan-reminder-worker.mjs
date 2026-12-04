import pg from "pg";
import { pathToFileURL } from "node:url";

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
// an idle client losing its connection must not crash the worker; the next query reports the failure
pool.on("error", (error) => console.error("reminder worker: idle database client error", error.message));

/** Consecutive failed database checks before the worker exits so Docker restarts it. */
export const MAX_DB_FAILURES = 10;

export function riyadhParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

/** Daily reminders go out from 08:00 Riyadh time onwards (once per day — a restart after 08:00 still sends them). */
export function isReminderHour(now = new Date()) {
  return riyadhParts(now).hour >= 8;
}

/**
 * Which once-a-day jobs are due on this tick. `lastRun` holds the Riyadh date each job last succeeded;
 * the database unique indexes also prevent duplicates if the worker restarts and runs a job again the same day.
 */
export function dueDailyJobs(lastRun, now = new Date()) {
  const { date, hour } = riyadhParts(now);
  return {
    date,
    plans: hour >= 8 && lastRun.plans !== date,
    tasks: hour >= 8 && lastRun.tasks !== date,
    cleanup: lastRun.cleanup !== date,
  };
}

export async function sendTaskReminders({ secret = process.env.CRON_SECRET, baseUrl = process.env.APP_BASE_URL || "http://app:3100", fetchImpl = fetch } = {}) {
  const token = secret?.trim();
  if (!token) throw new Error("CRON_SECRET is not configured");
  const response = await fetchImpl(new URL("/api/tasks/reminders", baseUrl), {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`task reminder endpoint returned HTTP ${response.status}`);
  const payload = await response.json();
  return Number(payload.created) || 0;
}

function reminderMessage(names) {
  if (names.length === 1) return `لديك اليوم زيارة واحدة: ${names[0]}`;
  return `لديك اليوم ${names.length === 2 ? "زيارتان" : `${names.length} زيارات`}: ${names.join("، ")}`;
}

async function sendDailyPlanReminders(date, db = pool) {
  const rows = await db.query(`
    SELECT p.id plan_id, p.user_id, d.name doctor_name
    FROM plans p
    JOIN users u ON u.id=p.user_id AND u.active=true
    JOIN plan_items pi ON pi.plan_id=p.id
    JOIN doctors d ON d.id=pi.doctor_id
    WHERE p.status='approved' AND pi.planned_date=$1
    ORDER BY p.user_id, p.id, d.name
  `, [date]);
  const groups = new Map();
  for (const row of rows.rows) {
    const key = `${row.user_id}:${row.plan_id}`;
    if (!groups.has(key)) groups.set(key, { userId: row.user_id, planId: row.plan_id, names: [] });
    groups.get(key).names.push(row.doctor_name);
  }
  let inserted = 0;
  for (const group of groups.values()) {
    const result = await db.query(`
      INSERT INTO task_notifications(user_id, task_id, plan_id, kind, message, notification_date)
      VALUES($1,NULL,$2,'daily_plan',$3,$4)
      ON CONFLICT (user_id, plan_id, notification_date, kind)
      WHERE plan_id IS NOT NULL AND notification_date IS NOT NULL
      DO NOTHING RETURNING id
    `, [group.userId, group.planId, reminderMessage(group.names), date]);
    inserted += result.rowCount ?? 0;
  }
  return inserted;
}

/** Daily housekeeping: expired sessions, stale rate-limit rows and old notifications. */
export const CLEANUP_STATEMENTS = [
  ["expired sessions", "DELETE FROM sessions WHERE expires_at < now()"],
  // the longest rate-limit window is one hour; keep rows that are still blocking
  ["old login attempts", "DELETE FROM login_attempts WHERE window_started_at < now() - interval '1 day' AND (blocked_until IS NULL OR blocked_until < now())"],
  ["read notifications older than 90 days", "DELETE FROM task_notifications WHERE is_read = true AND created_at < now() - interval '90 days' AND (snoozed_until IS NULL OR snoozed_until < now())"],
  ["unread notifications older than 180 days", "DELETE FROM task_notifications WHERE is_read = false AND created_at < now() - interval '180 days' AND (snoozed_until IS NULL OR snoozed_until < now())"],
];

export async function runDailyCleanup(db = pool) {
  const removed = {};
  for (const [label, sql] of CLEANUP_STATEMENTS) {
    const result = await db.query(sql);
    removed[label] = result.rowCount ?? 0;
  }
  return removed;
}

async function sendCalendarReminders({ secret = process.env.CRON_SECRET, baseUrl = process.env.APP_BASE_URL || "http://app:3100", fetchImpl = fetch } = {}) {
  const token = secret?.trim();
  if (!token) throw new Error("CRON_SECRET is not configured");
  const response = await fetchImpl(new URL("/api/calendar/reminders", baseUrl), { method: "GET", headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!response.ok) throw new Error(`calendar reminder endpoint returned HTTP ${response.status}`);
  const payload = await response.json();
  return Number(payload.created) || 0;
}

async function runWorker() {
  console.log("plan and task reminder worker started — daily reminders from Asia/Riyadh 08:00");
  const lastRun = { plans: "", tasks: "", cleanup: "" };
  let dbFailures = 0;
  while (true) {
    const now = new Date();
    const due = dueDailyJobs(lastRun, now);
    let dbFailed = false;
    try {
      await pool.query("SELECT 1");
    } catch (error) {
      dbFailed = true;
      console.error("reminder worker: database unreachable", error.message);
    }
    if (!dbFailed && due.plans) {
      try {
        const insertedPlans = await sendDailyPlanReminders(due.date);
        lastRun.plans = due.date;
        console.log(`inserted ${insertedPlans} daily plan reminders for ${due.date}`);
      } catch (error) {
        dbFailed = true;
        console.error("daily plan reminders failed", error);
      }
    }
    if (!dbFailed && due.cleanup) {
      try {
        const removed = await runDailyCleanup();
        lastRun.cleanup = due.date;
        console.log(`daily cleanup ${due.date}: ${Object.entries(removed).map(([label, n]) => `${n} ${label}`).join(", ")}`);
      } catch (error) {
        dbFailed = true;
        console.error("daily cleanup failed", error);
      }
    }
    try {
      const insertedCalendar = await sendCalendarReminders();
      if (insertedCalendar) console.log(`inserted ${insertedCalendar} calendar reminders`);
    } catch (error) {
      console.error("calendar reminders failed", error.message);
    }
    if (due.tasks) {
      try {
        const insertedTasks = await sendTaskReminders();
        lastRun.tasks = due.date;
        console.log(`inserted ${insertedTasks} task reminders for ${due.date}`);
      } catch (error) {
        console.error("task reminders failed", error.message);
      }
    }
    dbFailures = dbFailed ? dbFailures + 1 : 0;
    if (dbFailures >= MAX_DB_FAILURES) {
      console.error(`reminder worker: ${dbFailures} database failures in a row — exiting so Docker restarts it`);
      await pool.end().catch(() => {});
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runWorker();
}
