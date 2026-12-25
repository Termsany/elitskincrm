import type { PoolClient } from "pg";
import { isDone, visitDay } from "@/lib/rep-metrics";
import { isDoneStatus } from "@/lib/visit-workflow";
import { SAME_DAY_ERROR } from "@/lib/visit-same-day-rule";

/**
 * A rep records one visit per doctor per Riyadh day. A cancelled entry is not a visit, so it never blocks the real one;
 * a postponed entry is closed by the visit that took place later that day, but not by a second postponed one.
 * Two reps may still see the same doctor on the same day, each with his own product.
 * Runs inside the caller's transaction and locks (rep, doctor, day), so two requests at once cannot both pass.
 */
export async function sameDayVisitError(client: PoolClient, v: { repId: string; doctorId: string; at: Date; status: string; exceptId?: string }): Promise<string | null> {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(v.at);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`visit-day:${v.repId}:${v.doctorId}:${day}`]);
  const blocking = isDoneStatus(v.status) ? isDone("v") : "v.status::text<>'cancelled'";
  const r = await client.query(`SELECT 1 FROM visits v WHERE v.sales_rep_id=$1 AND v.doctor_id=$2 AND ${visitDay("v")}=$3::date AND ${blocking} AND ($4::uuid IS NULL OR v.id<>$4) LIMIT 1`,
    [v.repId, v.doctorId, day, v.exceptId ?? null]);
  return r.rowCount ? SAME_DAY_ERROR : null;
}
