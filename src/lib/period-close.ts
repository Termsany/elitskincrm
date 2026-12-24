/**
 * Closing a month (SRS FR-28.4, FR-24.3). The owner closes a month after it ends. The close keeps the month's sales by rep
 * and product, its targets and the executive report as they were that day, under a version number; the month's targets
 * then stop moving (lib/targets refuses to change them, and an annual change no longer shifts them).
 * Reopening needs a reason. Closing again is a new version; the earlier one stays readable as it was.
 * The sales screens still read Daftra live: `drift` says how far the live month has moved since it was closed.
 */
import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { riyadhToday } from "@/lib/fmt";

type Actor = { id: string; role: string; manager?: boolean };
export class CloseError extends Error { constructor(message: string, public status = 400) { super(message); } }
const isOwner = (a: Actor) => a.role === "admin" && !a.manager;
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const r2 = (x: number) => Math.round(x * 100) / 100;
export const REOPEN_REASON_MIN = 5;

export type CloseFigures = {
  total: number; unassigned: number; company_target: number;
  reps: Array<{ rep_id: string; name: string; sales: number; target: number }>;
  products: Array<{ product_id: string | null; name: string; sales: number; units: number }>;
};
export type Snapshot = { figures: CloseFigures; report: unknown | null };

type Q = { query: PoolClient["query"] } | null;
const run = <T extends object>(c: Q, text: string, values: unknown[] = []) => c ? (c.query as unknown as (t: string, v: unknown[]) => Promise<{ rows: T[] }>)(text, values) : query<T>(text, values);

/** The months that are closed now (YYYY-MM). An empty set if the table is not there yet. */
export async function closedMonths(c: Q = null): Promise<Set<string>> {
  const r = await run<{ m: string }>(c, "SELECT to_char(month,'YYYY-MM') m FROM period_closes WHERE reopened_at IS NULL");
  return new Set(r.rows.map(x => x.m));
}
/** The closed version of a month in force, or null when the month is open. */
export async function closeOf(month: string): Promise<{ version: number; closed_at: string; cutoff: string; snapshot: Snapshot } | null> {
  if (!MONTH.test(month)) return null;
  const r = await query<{ version: number; closed_at: string; cutoff: string; snapshot: Snapshot }>(
    "SELECT version, to_char(closed_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') closed_at, cutoff::text cutoff, snapshot FROM period_closes WHERE month=$1::date AND reopened_at IS NULL", [`${month}-01`]).catch(() => ({ rows: [] }));
  return r.rows[0] ?? null;
}

/** The month's figures as the sales screens compute them today: net Daftra sales by the rep and product they are credited to. */
export async function monthFigures(month: string, c: Q = null): Promise<CloseFigures> {
  const from = `${month}-01`;
  const [byRep, byProduct, targets, company] = await Promise.all([
    run<{ rep_id: string | null; name: string | null; v: number }>(c, `SELECT s.rep_id::text rep_id, max(u.name) AS name, sum(s.value)::float8 v FROM daftra_sales_v s LEFT JOIN users u ON u.id = s.rep_id
      WHERE s.month = $1::date GROUP BY s.rep_id`, [from]),
    run<{ product_id: string | null; name: string | null; v: number; q: number }>(c, `SELECT s.product_id::text product_id, max(p.name) AS name, sum(s.value)::float8 v, sum(s.quantity)::float8 q FROM daftra_sales_v s LEFT JOIN products p ON p.id = s.product_id
      WHERE s.month = $1::date GROUP BY s.product_id`, [from]),
    import("@/lib/targets").then(async T => {
      const reps = (await run<{ id: string }>(c, "SELECT id::text id FROM users WHERE role='sales_rep'")).rows.map(x => x.id);
      return reps.length ? (await T.repTargets(reps, [month])).get(month)! : new Map<string, { amount: number | null }>();
    }),
    import("@/lib/targets").then(T => T.companyMonthTarget(month)),
  ]);
  const names = new Map(byRep.rows.filter(x => x.rep_id).map(x => [x.rep_id!, x.name ?? "—"]));
  const missing = [...targets.keys()].filter(id => !names.has(id) && (targets.get(id)?.amount ?? 0) > 0);
  if (missing.length) for (const x of (await run<{ id: string; name: string }>(c, "SELECT id::text id, name FROM users WHERE id = ANY($1::uuid[])", [missing])).rows) names.set(x.id, x.name);
  const sales = new Map(byRep.rows.filter(x => x.rep_id).map(x => [x.rep_id!, Number(x.v)]));
  const reps = [...names].map(([rep_id, name]) => ({ rep_id, name, sales: r2(sales.get(rep_id) ?? 0), target: r2(targets.get(rep_id)?.amount ?? 0) })).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
  const unassigned = r2(byRep.rows.filter(x => !x.rep_id).reduce((s, x) => s + Number(x.v), 0));
  return {
    total: r2(byRep.rows.reduce((s, x) => s + Number(x.v), 0)), unassigned, company_target: r2(company), reps,
    products: byProduct.rows.map(x => ({ product_id: x.product_id, name: x.name ?? "غير منسوب لمنتج", sales: r2(Number(x.v)), units: r2(Number(x.q)) })).sort((a, b) => b.sales - a.sales),
  };
}

/** Closes a month that has ended. `report` is the executive report built for it, kept with the figures. Owner only. */
export async function closeMonth(actor: Actor, month: string, opts: { today?: string; report?: unknown } = {}) {
  if (!isOwner(actor)) throw new CloseError("إقفال الشهر للمالك فقط", 403);
  if (!MONTH.test(month)) throw new CloseError("شهر غير صحيح");
  const today = opts.today ?? riyadhToday();
  if (month >= today.slice(0, 7)) throw new CloseError("لا يُقفل الشهر قبل انتهائه", 409);
  return transaction(async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('period_close'), hashtext($1))", [month]);
    const last = (await c.query<{ version: number; open: boolean }>("SELECT version, reopened_at IS NOT NULL AS open FROM period_closes WHERE month=$1::date ORDER BY version DESC LIMIT 1", [`${month}-01`])).rows[0];
    if (last && !last.open) throw new CloseError(`الشهر مقفل بالفعل (الإصدار ${last.version})`, 409);
    const figures = await monthFigures(month, c), version = (last?.version ?? 0) + 1;
    await c.query("INSERT INTO period_closes(month, version, closed_by, cutoff, snapshot) VALUES($1::date,$2,$3,$4::date,$5)", [`${month}-01`, version, actor.id, today, JSON.stringify({ figures, report: opts.report ?? null } satisfies Snapshot)]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'close_period','period',$2,$3)", [actor.id, month, JSON.stringify({ version, total: figures.total, company_target: figures.company_target })]);
    return { month, version, figures };
  });
}

/** Reopens a closed month; the closed version stays as it was. Owner only, with a reason. */
export async function reopenMonth(actor: Actor, month: string, reason: unknown) {
  if (!isOwner(actor)) throw new CloseError("إعادة فتح الشهر للمالك فقط", 403);
  if (!MONTH.test(month)) throw new CloseError("شهر غير صحيح");
  const why = String(reason ?? "").trim().slice(0, 500);
  if (why.length < REOPEN_REASON_MIN) throw new CloseError("اكتب سبب إعادة فتح الشهر (5 أحرف على الأقل)");
  return transaction(async c => {
    const r = await c.query<{ version: number }>("UPDATE period_closes SET reopened_at=now(), reopened_by=$2, reopen_reason=$3 WHERE month=$1::date AND reopened_at IS NULL RETURNING version", [`${month}-01`, actor.id, why]);
    if (!r.rows[0]) throw new CloseError("الشهر غير مقفل", 409);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'reopen_period','period',$2,$3)", [actor.id, month, JSON.stringify({ version: r.rows[0].version, reason: why })]);
    return { month, version: r.rows[0].version };
  });
}

export type CloseRow = {
  month: string; state: "open" | "closed"; version: number | null; closed_at: string | null; closed_by: string | null; cutoff: string | null;
  /** the closed figures, and the live month now; `drift` = live − closed (a late invoice, credit note or re-attribution) */
  closed_total: number | null; live_total: number; drift: number | null; company_target: number | null;
  history: Array<{ version: number; closed_at: string; closed_by: string | null; total: number; reopened_at: string | null; reopened_by: string | null; reopen_reason: string | null }>;
};
/** The last `n` ended months, newest first, each with its close state and versions. */
export async function closeList(today = riyadhToday(), n = 12): Promise<CloseRow[]> {
  const [y, m] = today.slice(0, 7).split("-").map(Number), months: string[] = [];
  for (let i = 1; i <= n; i++) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  const [rows, live] = await Promise.all([
    query<{ month: string; version: number; closed_at: string; closed_by: string | null; cutoff: string; total: number; target: number; reopened_at: string | null; reopened_by: string | null; reopen_reason: string | null }>(`
      SELECT to_char(p.month,'YYYY-MM') AS month, p.version, to_char(p.closed_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') closed_at, cu.name closed_by, p.cutoff::text cutoff,
        (p.snapshot->'figures'->>'total')::float8 total, (p.snapshot->'figures'->>'company_target')::float8 target,
        to_char(p.reopened_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') reopened_at, ru.name reopened_by, p.reopen_reason
      FROM period_closes p LEFT JOIN users cu ON cu.id = p.closed_by LEFT JOIN users ru ON ru.id = p.reopened_by
      WHERE to_char(p.month,'YYYY-MM') = ANY($1::text[]) ORDER BY p.month DESC, p.version DESC`, [months]),
    query<{ month: string; v: number }>("SELECT to_char(month,'YYYY-MM') AS month, sum(value)::float8 v FROM daftra_sales_v WHERE to_char(month,'YYYY-MM') = ANY($1::text[]) GROUP BY 1", [months]),
  ]);
  const liveBy = new Map(live.rows.map(x => [x.month, r2(Number(x.v))]));
  return months.map(month => {
    const hist = rows.rows.filter(x => x.month === month), cur = hist.find(x => !x.reopened_at) ?? null, liveTotal = liveBy.get(month) ?? 0;
    return {
      month, state: cur ? "closed" as const : "open" as const, version: cur?.version ?? null, closed_at: cur?.closed_at ?? null, closed_by: cur?.closed_by ?? null, cutoff: cur?.cutoff ?? null,
      closed_total: cur ? r2(cur.total) : null, live_total: liveTotal, drift: cur ? r2(liveTotal - cur.total) : null, company_target: cur ? r2(cur.target) : null,
      history: hist.map(x => ({ version: x.version, closed_at: x.closed_at, closed_by: x.closed_by, total: r2(x.total), reopened_at: x.reopened_at, reopened_by: x.reopened_by, reopen_reason: x.reopen_reason })),
    };
  });
}

/** One closed version of a month, whether or not it is still in force (the report of an earlier version stays readable). */
export async function closeVersion(month: string, version: number): Promise<{ version: number; closed_at: string; cutoff: string; snapshot: Snapshot; in_force: boolean } | null> {
  if (!MONTH.test(month) || !Number.isInteger(version)) return null;
  const r = await query<{ version: number; closed_at: string; cutoff: string; snapshot: Snapshot; in_force: boolean }>(
    "SELECT version, to_char(closed_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') closed_at, cutoff::text cutoff, snapshot, reopened_at IS NULL AS in_force FROM period_closes WHERE month=$1::date AND version=$2", [`${month}-01`, version]);
  return r.rows[0] ?? null;
}
