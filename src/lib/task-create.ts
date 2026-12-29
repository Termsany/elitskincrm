import type { PoolClient } from "pg";

export type NewTask = {
  title: string; description?: string; assignees: string[]; createdBy: string;
  priority?: string; due?: string | null; doctorId?: string | null; repeat?: string; checklist?: string[];
  /** The coaching ride whose agreed action this task is. */
  coachingRideId?: string | null;
  /** A goal counted from the visits (lib/task-measure); needs `due`. */
  measure?: { metric: string; target: number; from: string; cls: string | null; productId: string | null } | null;
};

/** Writes one task with its assignees and checklist on the caller's transaction; audit and notifications stay with the caller. */
export async function insertTask(c: Pick<PoolClient, "query">, t: NewTask): Promise<string> {
  // tasks.assigned_to still mirrors the first assignee: the library and the calendar read it
  const r = await c.query(
    `INSERT INTO tasks(title, description, assigned_to, created_by, priority, due_date, doctor_id, repeat_interval, coaching_ride_id, metric, metric_target, metric_from, metric_class, metric_product_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [t.title, t.description ?? "", t.assignees[0], t.createdBy, t.priority ?? "medium", t.due ?? null, t.doctorId ?? null, t.repeat ?? "none", t.coachingRideId ?? null,
     t.measure?.metric ?? null, t.measure?.target ?? null, t.measure?.from ?? null, t.measure?.cls ?? null, t.measure?.productId ?? null]);
  const id = r.rows[0].id as string;
  await c.query(`INSERT INTO task_assignees(task_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [id, t.assignees]);
  if (t.checklist?.length) await c.query(`INSERT INTO task_checklist(task_id, title) SELECT $1, unnest($2::text[])`, [id, t.checklist]);
  return id;
}
