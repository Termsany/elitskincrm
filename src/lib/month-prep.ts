import { query, transaction } from "@/lib/db";
import { addDays } from "@/lib/fmt";
import { notify } from "@/lib/notifications/notify";
import { listOpps } from "@/lib/opportunities";
import { activeReps } from "@/lib/reps";
import { riyadhToday } from "@/lib/riyadh-day";
import { addMonths, convert, monthEnd, ownersByMonth, productList, salesRows, yearPlans, type Basis, type Both } from "@/lib/targets";
import {
  NOTE_MAX, checkLines, firstWeek, isMonth, missing, missingText, outlookOpen, prepMonth, prepSeason, remindDay, sumMoney, type PlanStep,
} from "@/lib/month-prep-core";

export class PrepError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** The state of each rep's plan for a week (Sunday to Thursday): the furthest one when he has several. */
export async function weekPlanSteps(reps: string[], sunday: string): Promise<Map<string, PlanStep>> {
  const r = await query<{ user_id: string; status: PlanStep }>(`SELECT DISTINCT ON (user_id) user_id::text user_id, status::text status FROM plans
    WHERE user_id = ANY($1::uuid[]) AND status::text <> 'rejected' AND period_start <= $3::date AND period_end >= $2::date
    ORDER BY user_id, array_position(ARRAY['approved','pending','needs_revision','draft'], status::text)`, [reps, sunday, addDays(sunday, 4)]);
  return new Map(r.rows.map(x => [x.user_id, x.status]));
}

export type PrepLine = { id: string; name: string; color: string; price: number | null; basis: Basis; value: number | null; outlook: Both | null; target: Both | null; actual: Both | null;
  /** the average of the three full months before today's */
  avg: Both; /** open opportunities expected in the month (the rep's own page only) */ opps: number };
export type PrepRep = { id: string; name: string; lines: PrepLine[]; note: string; sent_at: string | null; plan: PlanStep; missing: Array<"outlook" | "plan">;
  totals: { outlook: ReturnType<typeof sumMoney> | null; target: ReturnType<typeof sumMoney>; actual: number | null } };
export type PrepView = { month: string; today: string; open: boolean; season: boolean; latest: string; week: string; started: boolean; reps: PrepRep[] };

/** One month's preparation: every active rep, or one of them. `month` defaults to the one being prepared and is never later than it. */
export async function prepView(monthIn: string | null, repId: string | null, today = riyadhToday()): Promise<PrepView> {
  const latest = addMonths(today.slice(0, 7), 1), month = isMonth(monthIn) && monthIn <= latest ? monthIn : prepMonth(today);
  const team = await activeReps(repId), ids = team.map(r => r.id), week = firstWeek(month), started = `${month}-01` <= today;
  const back = addMonths(today.slice(0, 7), -3), lastFull = monthEnd(addMonths(today.slice(0, 7), -1)), end = monthEnd(month) < today ? monthEnd(month) : today;
  const products = await productList();
  const [ownerOf, plans, steps, heads, saved, past, sold, opps] = await Promise.all([
    ownersByMonth(products), yearPlans(Number(month.slice(0, 4)), products), weekPlanSteps(ids, week),
    query<{ rep_id: string; note: string; at: string }>("SELECT rep_id::text rep_id, note, to_char(updated_at AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD HH24:MI') at FROM month_outlooks WHERE month=$1::date AND rep_id = ANY($2::uuid[])", [`${month}-01`, ids]),
    query<{ rep_id: string; product_id: string; basis: Basis; value: number }>("SELECT rep_id::text rep_id, product_id::text product_id, basis, value::float8 value FROM month_outlook_lines WHERE month=$1::date AND rep_id = ANY($2::uuid[])", [`${month}-01`, ids]),
    salesRows(`${back}-01`, lastFull, ids), started ? salesRows(`${month}-01`, end, ids) : Promise.resolve([]),
    repId ? listOpps({ id: repId, role: "sales_rep", product_ids: [] }, today) : Promise.resolve([]),
  ]);
  const sum = (rows: typeof past, rep: string, p: string, by = 1): Both => {
    const mine = rows.filter(x => x.rep_id === rep && x.product_id === p), r2 = (n: number) => Math.round(n * 100) / 100;
    return { amount: r2(mine.reduce((s, x) => s + x.amount, 0) / by), units: r2(mine.reduce((s, x) => s + x.units, 0) / by) };
  };
  const reps = team.map((r): PrepRep => {
    const head = heads.rows.find(h => h.rep_id === r.id), typed = new Map(saved.rows.filter(s => s.rep_id === r.id).map(s => [s.product_id, s]));
    // his products in that month, and any he wrote an outlook for before the product moved to another rep
    const lines = products.filter(p => ownerOf(p, month) === r.id || typed.has(p.id)).map((p): PrepLine => {
      const cell = plans.get(p.id)!.months.find(c => c.month === month), t = typed.get(p.id);
      const target = cell && ((cell.amount ?? 0) > 0 || (cell.units ?? 0) > 0) ? { amount: cell.amount, units: cell.units } : null;
      return { id: p.id, name: p.name, color: p.color, price: p.price, basis: t?.basis ?? cell?.typed?.basis ?? plans.get(p.id)!.annual?.basis ?? (p.price ? "units" : "amount"), value: t ? t.value : null,
        outlook: t ? convert(t, p.price) : null, target, actual: started ? sum(sold, r.id, p.id) : null, avg: sum(past, r.id, p.id, 3),
        opps: Math.round(opps.filter(o => o.product_id === p.id && o.open_value > 0 && o.stage !== "lost" && o.expected_date.slice(0, 7) === month).reduce((s, o) => s + o.open_value, 0)) };
    });
    const plan = steps.get(r.id) ?? "none", outlook = !!head && lines.every(l => l.value !== null);
    return { ...r, lines, note: head?.note ?? "", sent_at: head?.at ?? null, plan, missing: missing({ products: lines.length, outlook, plan }),
      totals: { outlook: head ? sumMoney(lines.map(l => l.outlook)) : null, target: sumMoney(lines.map(l => l.target)), actual: started ? sumMoney(lines.map(l => l.actual)).amount : null } };
  });
  return { month, today, open: outlookOpen(month, today), season: prepSeason(today), latest, week, started, reps };
}

/** The rep sends (or changes) his outlook of an open month: all his products at once. */
export async function saveOutlook(repId: string, b: { month?: unknown; lines?: unknown; note?: unknown }, today = riyadhToday()) {
  if (!isMonth(b.month)) throw new PrepError("الشهر غير صحيح");
  const month = b.month;
  if (!outlookOpen(month, today)) throw new PrepError(month < today.slice(0, 7) || month === today.slice(0, 7) ? "أُغلق توقع هذا الشهر" : "لم يُفتح توقع هذا الشهر بعد", 409);
  const products = await productList(), ownerOf = await ownersByMonth(products), own = products.filter(p => ownerOf(p, month) === repId).map(p => p.id);
  if (!own.length) throw new PrepError("لا توجد منتجات باسمك");
  const lines = checkLines(b.lines, own);
  if (typeof lines === "string") throw new PrepError(lines);
  const note = String(b.note ?? "").trim();
  if (note.length > NOTE_MAX) throw new PrepError(`الملاحظة أطول من ${NOTE_MAX} حرف`);
  await transaction(async c => {
    await c.query("INSERT INTO month_outlooks(month, rep_id, note) VALUES($1::date,$2,$3) ON CONFLICT (month, rep_id) DO UPDATE SET note=EXCLUDED.note, updated_at=now()", [`${month}-01`, repId, note]);
    for (const l of lines) await c.query(`INSERT INTO month_outlook_lines(month, rep_id, product_id, basis, value) VALUES($1::date,$2,$3,$4,$5)
      ON CONFLICT (month, rep_id, product_id) DO UPDATE SET basis=EXCLUDED.basis, value=EXCLUDED.value`, [`${month}-01`, repId, l.product_id, l.basis, l.value]);
    // every version stays in the log, so an outlook lowered at the last moment can be seen
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'outlook','month_outlook',$2,$3)", [repId, repId, JSON.stringify({ month, lines, note })]);
  });
}

/** Reminds every active rep who still owes something for the month being prepared; one unread reminder at a time. Returns their names. */
export async function remindPrep(today = riyadhToday()): Promise<{ sent: string[]; missing: string[] }> {
  const v = await prepView(null, null, today), late = v.reps.filter(r => r.missing.length), sent: string[] = [];
  const name = new Intl.DateTimeFormat("ar-EG", { month: "long", timeZone: "UTC" }).format(new Date(`${v.month}-15T12:00:00Z`));
  for (const r of late) if ((await notify({ kind: "month_prep", to: r.id, once: true, day: today, message: `تجهيز ${name}: بقي ${missingText(r.missing)}` })).created) sent.push(r.name);
  return { sent, missing: late.map(r => r.name) };
}
/** The daily job's part: nothing outside the reminder days. */
export const remindPrepOnDay = async (today = riyadhToday()) => remindDay(today) ? (await remindPrep(today)).sent.length : 0;

/** The rep's home: true while his outlook of the month being prepared is missing (no figures leave this function). */
export async function outlookMissing(repId: string, today = riyadhToday()): Promise<string | null> {
  if (!prepSeason(today)) return null;
  const month = prepMonth(today);
  const products = await productList(), ownerOf = await ownersByMonth(products), own = products.filter(p => ownerOf(p, month) === repId).map(p => p.id);
  if (!own.length) return null;
  const r = await query<{ n: number }>("SELECT count(*)::int n FROM month_outlook_lines WHERE rep_id=$1 AND month=$2::date AND product_id = ANY($3::uuid[])", [repId, `${month}-01`, own]);
  return r.rows[0].n < own.length ? month : null;
}
