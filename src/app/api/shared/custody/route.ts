import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { custodyOverview } from "@/lib/custody";
import { sharedKeyOk } from "@/lib/shared-key";

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * The reps' sample custody for «المالية», which no longer records handovers itself:
 * - balances: each rep's product lines in the current period (since the last settle), as on the custody page, with
 *   the day of the period's first issue (`since`) so the finance app can take out samples given outside visits since then.
 *   `since` is the earliest move_date of the period's issues, but never before the day of the last settlement: a
 *   back-dated handover does not reopen a settled period. `used_from` is the instant `used` counts visit samples from
 *   (when that first issue was recorded, lib/custody «تاريخ السريان»), and `unplaced` the samples no period counts;
 * - moves: every product issue and return from `from` (YYYY-MM-DD), for the monthly sample budgets;
 * - owners: each product's one responsible rep (products.rep_id).
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const from = new URL(req.url).searchParams.get("from") || "";
  if (!DAY.test(from)) return NextResponse.json({ error: "from required (YYYY-MM-DD)" }, { status: 400 });
  const [overview, since, moves, owners] = await Promise.all([
    custodyOverview(),
    query<{ rep_id: string; product_id: string; since: string; used_from: Date }>(
      `SELECT m.rep_id::text, m.product_id::text, GREATEST(min(m.move_date), (max(st.at) AT TIME ZONE 'Asia/Riyadh')::date)::text since, min(m.created_at) used_from
       FROM custody_moves m LEFT JOIN LATERAL (SELECT max(s.created_at) at FROM custody_moves s
         WHERE s.rep_id=m.rep_id AND s.kind='product' AND s.direction='settle') st ON true
       WHERE m.kind='product' AND m.direction='issue' AND m.created_at > COALESCE(st.at, '-infinity') GROUP BY 1, 2`),
    query<{ id: string; date: string; rep_name: string; product_id: string; product_name: string; direction: "issue" | "return"; qty: number }>(
      `SELECT m.id::text, m.move_date::text date, u.name rep_name, p.id::text product_id, p.name product_name, m.direction, m.qty
       FROM custody_moves m JOIN users u ON u.id=m.rep_id JOIN products p ON p.id=m.product_id
       WHERE m.kind='product' AND m.direction IN ('issue','return') AND m.move_date >= $1 ORDER BY m.move_date`, [from]),
    query<{ product_id: string; product_name: string; rep_name: string }>(
      "SELECT p.id::text product_id, p.name product_name, u.name rep_name FROM products p JOIN users u ON u.id=p.rep_id WHERE p.active"),
  ]);
  const first = new Map(since.rows.map(s => [`${s.rep_id}|${s.product_id}`, s]));
  const balances = overview.flatMap(r => r.products.map(p => ({
    rep_name: r.name, product_id: p.product_id, product_name: p.product_name,
    issued: p.issued, returned: p.returned, adjusted: p.adjusted, used: p.used, balance: p.balance, since: first.get(`${r.id}|${p.product_id}`)?.since ?? null,
    used_from: ((d?: Date) => d ? new Date(d).toISOString() : null)(first.get(`${r.id}|${p.product_id}`)?.used_from), unplaced: p.unplaced ?? 0,
  })));
  return NextResponse.json({ balances, moves: moves.rows, owners: owners.rows });
}
