import { NextResponse } from "next/server";
import { taskReminderDateWindow } from "@/lib/plan-reminders";
import { query } from "@/lib/db";
import { cronAuthorized } from "@/lib/cron-auth";
import { notify } from "@/lib/notifications/notify";
import { remindPrepOnDay } from "@/lib/month-prep";
import { remindBehind, syncMeasuredTasks } from "@/lib/task-measure";

type TaskRow = { id: string; title: string; assignees: string[] };

/** Open tasks with their assignees (inactive users are left out by notify). */
const TASKS = `SELECT t.id, t.title, COALESCE(array_agg(a.user_id::text) FILTER (WHERE a.user_id IS NOT NULL), '{}') AS assignees
  FROM tasks t LEFT JOIN task_assignees a ON a.task_id=t.id
  WHERE t.status IN ('pending','in_progress') AND t.archived=false AND %COND% GROUP BY t.id, t.title`;

/**
 * Daily from 08:00 Riyadh (reminder worker): a reminder the day before a task is due (once per task, assignee and day),
 * and one overdue notice per task and assignee that later runs refresh in place (a read one stays read).
 */
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const { today, tomorrow } = taskReminderDateWindow();
  // measured tasks first: the ones whose period ended are closed here, so they never turn into «متأخرة»
  let behind = 0, prep = 0;
  try { prep = await remindPrepOnDay(today); } catch (e) { console.error("month prep", e); }
  try { await syncMeasuredTasks({}, today); behind = await remindBehind(today); } catch (e) { console.error("measured tasks", e); }
  const dueSoon = await query<TaskRow>(TASKS.replace("%COND%", "t.due_date=$1"), [tomorrow]);
  let created = behind + prep;
  for (const t of dueSoon.rows) {
    created += (await notify({ kind: "reminder", to: t.assignees, taskId: t.id, message: `تذكير: مهمة تستحق غدًا — ${t.title}`, day: today })).created;
  }
  const overdue = await query<TaskRow>(TASKS.replace("%COND%", "t.due_date < $1"), [today]);
  for (const t of overdue.rows) {
    created += (await notify({ kind: "overdue", to: t.assignees, taskId: t.id, message: `متأخرة: ${t.title}`, day: today, refresh: true })).created;
  }
  return NextResponse.json({ created, dueSoon: dueSoon.rows.length, overdue: overdue.rows.length });
}
