import { query } from "@/lib/db";

/** Active sales reps (id, name) by name: the rep pickers and every per-rep loop. With repId, only that rep when active. */
export async function activeReps(repId?: string | null) {
  return (await query<{ id: string; name: string }>(
    `SELECT id, name FROM users WHERE role='sales_rep' AND active ${repId ? "AND id=$1" : ""} ORDER BY name`, repId ? [repId] : [])).rows;
}
