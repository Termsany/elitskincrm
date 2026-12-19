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
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24, minute: Number(get("minute")) };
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

function reminderMessage(names) {
  if (names.length === 1) return `لديك اليوم زيارة واحدة: ${names[0]}`;
  return `لديك اليوم ${names.length === 2 ? "زيارتان" : `${names.length} زيارات`}: ${names.join("، ")}`;
}

/** The morning list of the day's planned visits (kind daily_plan, see src/lib/notifications/registry.ts); one per plan and day. */
async function sendDailyPlanReminders(date, db = pool) {
  const rows = await db.query(`
    SELECT p.id plan_id, p.user_id, d.name doctor_name
    FROM plans p
    JOIN users u ON u.id=p.user_id AND u.active=true
    JOIN plan_items pi ON pi.plan_id=p.id
    JOIN doctors d ON d.id=pi.doctor_id
    -- same plan rule as the rep's home and the bell (rep-metrics.countedPlan): every plan that is not rejected
    WHERE p.status::text <> 'rejected' AND pi.planned_date=$1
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
  // system health (src/lib/app-health.ts): error and slow groups not seen for 30 days, backup and deploy records after 180
  ["error groups not seen for 30 days", "DELETE FROM app_errors WHERE last_seen < now() - interval '30 days'"],
  ["backup and deploy records older than 180 days", "DELETE FROM ops_runs WHERE at < now() - interval '180 days'"],
];

export async function runDailyCleanup(db = pool) {
  const removed = {};
  for (const [label, sql] of CLEANUP_STATEMENTS) {
    const result = await db.query(sql);
    removed[label] = result.rowCount ?? 0;
  }
  return removed;
}

/** Calls a scheduled-job endpoint of the app with the CRON_SECRET bearer; throws on a missing secret, timeout or non-2xx. */
export async function callCron(path, { secret = process.env.CRON_SECRET, baseUrl = process.env.APP_BASE_URL || "http://app:3100", fetchImpl = fetch, timeoutMs = 60_000 } = {}) {
  const token = secret?.trim();
  if (!token) throw new Error("CRON_SECRET is not configured");
  const response = await fetchImpl(new URL(path, baseUrl), {
    method: "GET", headers: { authorization: `Bearer ${token}` }, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response.json().catch(() => ({}));
}

/**
 * Hourly Daftra sync: due from minute 5 of each Riyadh hour, once per hour. `lastHour` is the hour key it last ran
 * (in memory); after a restart the caller also skips when daftra_sync finished less than 50 minutes ago.
 */
export function dueHourlySync(lastHour, now = new Date()) {
  const { date, hour, minute } = riyadhParts(now);
  const key = `${date}T${String(hour).padStart(2, "0")}`;
  return { key, due: minute >= 5 && lastHour !== key };
}

export async function daftraSyncedRecently(db = pool) {
  const result = await db.query("SELECT finished_at > now() - interval '50 minutes' AS recent FROM daftra_sync WHERE id=1");
  return result.rows[0]?.recent === true;
}

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const riyadhWeekday = (now) => WEEKDAY[new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Riyadh", weekday: "short" }).format(now)];

/**
 * App jobs on a Riyadh schedule. Each runs once per period (a day, or a month for `monthDay`), recorded in worker_job_runs
 * so a restart never repeats it; from `at` until `until` (hour, exclusive) on its day, so a late start still catches up
 * the same day but never sends a morning message in the evening. `retryMin`: minutes between attempts after a failure (default 60).
 */
export const SCHEDULED_JOBS = [
  // reorder suggestions for the reps (skips Fri/Sat itself)
  { job: "smart_daily", path: "/api/admin/smart-daily", at: [7, 55], until: 12, timeoutMs: 300_000 },
  // the admins' morning summary, then the weekly/monthly reports, sales alerts and pace messages
  { job: "morning_summary", path: "/api/admin/morning-summary", at: [8, 0], until: 12, timeoutMs: 300_000 },
  // the owner's alerts: A doctors not visited for 14 days and sales opportunities, one digest each (skips Fri/Sat itself)
  { job: "owner_alerts", path: "/api/admin/owner-alerts", at: [8, 5], until: 12, timeoutMs: 300_000 },
  // last month's executive report (PDF) into the owner's library, retried every 30 minutes that day
  { job: "exec_monthly_report", path: "/api/admin/reports/executive", monthDay: 1, at: [8, 15], until: 24, timeoutMs: 600_000, retryMin: 30 },
  // last month's report notice to every rep and admin
  { job: "monthly_report_notify", path: "/api/reports/monthly/notify", monthDay: 1, at: [9, 0], until: 24, timeoutMs: 120_000 },
  // the monthly competitor research (Claude with web search) into proposals for the owner; one run per month, retried hourly that day
  { job: "competitor_research", path: "/api/competitors/research", monthDay: 3, at: [3, 20], until: 24, timeoutMs: 1_800_000, retryMin: 60 },
  // remind each rep with no plan for next week (the week starts on Sunday); nothing is filled in for him
  { job: "auto_plans", path: "/api/plans/auto", weekday: 4, at: [12, 0], until: 24, timeoutMs: 300_000 },
  // the weekly visits report (Sunday to Thursday) into the library
  { job: "visit_weekly_report", path: "/api/admin/visits/weekly-report", weekday: 4, at: [18, 0], until: 24, timeoutMs: 300_000 },
  // each rep's day as a PDF into the library, and one notice to the owner; late in the day, so a failure is retried every 5 minutes
  { job: "visit_daily_report", path: "/api/admin/visits/daily-report", at: [23, 45], until: 24, timeoutMs: 600_000, retryMin: 5 },
  // the owner's system watch: one digest of new or spiking server errors, and a notice when a daily backup is late
  { job: "system_watch", path: "/api/admin/system-watch", at: [9, 10], until: 24, timeoutMs: 120_000 },
];

/** Consecutive failed health checks of the app (one a minute) before the owner is told it is not answering. */
export const HEALTH_FAILS_TO_ALERT = 5;

/** The app health watch after one check: `alert` once per outage, at the HEALTH_FAILS_TO_ALERT-th failure in a row; a success resets it. */
export function nextHealthState(state, ok, now = new Date()) {
  if (ok) return { fails: 0, since: null, alerted: false, alert: false };
  const fails = state.fails + 1, alert = fails >= HEALTH_FAILS_TO_ALERT && !state.alerted;
  return { fails, since: state.since ?? now, alerted: state.alerted || alert, alert };
}

export async function appHealthy({ baseUrl = process.env.APP_BASE_URL || "http://app:3100", fetchImpl = fetch } = {}) {
  try {
    const response = await fetchImpl(new URL("/api/health", baseUrl), { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return response.ok && (await response.json().catch(() => ({}))).ok === true;
  } catch {
    return false;
  }
}

/** «البرنامج لا يستجيب» to the owner (kind app_down, see src/lib/notifications/registry.ts); at most one in 6 hours. */
export async function sendAppDown(fails, since, db = pool) {
  const { hour, minute } = riyadhParts(since);
  const message = `لم يستجب البرنامج لفحص الصحة ${fails} مرات متتالية منذ الساعة ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} بتوقيت الرياض. تحقق من الخادم.`;
  const result = await db.query(`
    INSERT INTO task_notifications(user_id, task_id, kind, message, action_url)
    SELECT u.id, NULL, 'app_down', $1, '/admin/system' FROM users u
    WHERE u.role::text='admin' AND u.active
      AND NOT EXISTS (SELECT 1 FROM task_notifications n WHERE n.user_id=u.id AND n.kind='app_down' AND n.created_at > now() - interval '6 hours')
  `, [message]);
  return result.rowCount ?? 0;
}

/** The attempt slot of a due job: a failed attempt is retried in the next slot (every `retryMin` minutes, else every hour). */
export function attemptKey(job, now = new Date()) {
  const { hour, minute } = riyadhParts(now);
  return `${job.period}:${job.retryMin ? Math.floor((hour * 60 + minute) / job.retryMin) : hour}`;
}

/** The scheduled jobs due on this tick, each with its period key; `lastRun` maps a job to the period it last completed. */
export function dueScheduledJobs(lastRun, now = new Date(), jobs = SCHEDULED_JOBS) {
  const { date, hour, minute } = riyadhParts(now), weekday = riyadhWeekday(now), minutes = hour * 60 + minute;
  return jobs.filter((j) => {
    if (j.weekday !== undefined && j.weekday !== weekday) return false;
    if (j.monthDay !== undefined && Number(date.slice(8, 10)) !== j.monthDay) return false;
    return minutes >= j.at[0] * 60 + j.at[1] && hour < j.until;
  }).map((j) => ({ ...j, period: j.monthDay !== undefined ? date.slice(0, 7) : date })).filter((j) => lastRun[j.job] !== j.period);
}

export async function jobRan(job, period, db = pool) {
  const result = await db.query("SELECT 1 FROM worker_job_runs WHERE job=$1 AND period=$2", [job, period]);
  return (result.rowCount ?? 0) > 0;
}

export async function markJobRan(job, period, db = pool) {
  await db.query("INSERT INTO worker_job_runs(job, period) VALUES($1,$2) ON CONFLICT DO NOTHING", [job, period]);
}

/**
 * Runs `task` in the background unless the previous run of the same job is still going, so a slow job never holds up
 * the minute loop. Errors are logged, never thrown.
 */
export function runDetached(inFlight, name, task) {
  if (inFlight.has(name)) return false;
  const run = Promise.resolve().then(task).catch((error) => console.error(`${name} failed`, error?.message ?? error)).finally(() => inFlight.delete(name));
  inFlight.set(name, run);
  return true;
}

async function runPeriodicJobs(state, inFlight, now) {
  runDetached(inFlight, "push dispatch", async () => {
    const r = await callCron("/api/push/dispatch", { timeoutMs: 110_000 });
    if (r.sent || r.failed) console.log(`push dispatch: ${r.sent ?? 0} sent, ${r.failed ?? 0} failed, ${r.removed ?? 0} devices removed`);
  });

  const sync = dueHourlySync(state.syncHour, now);
  if (sync.due && !inFlight.has("daftra sync")) {
    state.syncHour = sync.key;
    runDetached(inFlight, "daftra sync", async () => {
      if (await daftraSyncedRecently().catch(() => false)) return;
      const r = await callCron("/api/admin/daftra/sync", { timeoutMs: 300_000 });
      console.log(`daftra sync ${sync.key}: ${r.skipped ? `skipped (${r.skipped})` : r.outcome ?? "done"}`);
    });
  }

  for (const j of dueScheduledJobs(state.jobRuns, now)) {
    // a failed attempt is retried at most once an hour (or every retryMin minutes)
    const attempt = attemptKey(j, now);
    if (state.jobTried[j.job] === attempt) continue;
    state.jobTried[j.job] = attempt;
    runDetached(inFlight, j.job, async () => {
      if (!(await jobRan(j.job, j.period))) {
        await callCron(j.path, { timeoutMs: j.timeoutMs });
        await markJobRan(j.job, j.period);
        console.log(`${j.job} done for ${j.period}`);
      }
      state.jobRuns[j.job] = j.period;
    });
  }
}

async function runWorker() {
  console.log("reminder worker started — daily reminders from Asia/Riyadh 08:00, scheduled jobs per SCHEDULED_JOBS");
  const lastRun = { plans: "", tasks: "", cleanup: "" };
  const periodic = { syncHour: "", jobRuns: {}, jobTried: {} };
  const inFlight = new Map();
  let dbFailures = 0;
  let health = { fails: 0, since: null, alerted: false };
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
    health = nextHealthState(health, await appHealthy(), now);
    if (health.fails) console.error(`reminder worker: the app failed its health check (${health.fails} in a row)`);
    if (health.alert) {
      try {
        console.error(`app down: notified ${await sendAppDown(health.fails, health.since)} admin(s)`);
      } catch (error) {
        health.alerted = false; // retried on the next tick
        console.error("app down notice failed", error.message);
      }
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
      const calendar = await callCron("/api/calendar/reminders");
      if (calendar.created) console.log(`inserted ${calendar.created} calendar reminders`);
    } catch (error) {
      console.error("calendar reminders failed", error.message);
    }
    if (due.tasks) {
      try {
        const tasks = await callCron("/api/tasks/reminders");
        lastRun.tasks = due.date;
        console.log(`inserted ${Number(tasks.created) || 0} task reminders for ${due.date}`);
      } catch (error) {
        console.error("task reminders failed", error.message);
      }
    }
    if (!dbFailed) await runPeriodicJobs(periodic, inFlight, now);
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
