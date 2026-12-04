import { query } from "@/lib/db";
/** Admin, the task's creator, or one of its assignees. */
export async function canAccessTask(id: string, user: { id: string; role: string }) {
  const r = await query(`SELECT 1 FROM tasks t WHERE t.id=$1 AND ($3::boolean OR t.created_by=$2 OR EXISTS(SELECT 1 FROM task_assignees a WHERE a.task_id=t.id AND a.user_id=$2))`, [id, user.id, user.role === "admin"]);
  return Boolean(r.rowCount);
}
/** Admin or the plan's owner. */
export async function canAccessPlan(id: string, user: { id: string; role: string }) {
  const r = await query(`SELECT 1 FROM plans p WHERE p.id=$1 AND ($3::boolean OR p.user_id=$2)`, [id, user.id, user.role === "admin"]);
  return Boolean(r.rowCount);
}
