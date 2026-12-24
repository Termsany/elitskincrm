import { query } from "@/lib/db";
import { monthDays } from "@/lib/rep-metrics";
import { estimate, excluded, EXCLUDED_AR, listOpps, loadProbs, probStage, type Actor, type Probs } from "@/lib/opportunities";
import { accuracy, gaps, summary, type ClinicF } from "@/lib/forecast-core";

/**
 * «التوقعات وسيناريوهات الإقفال» for a month.
 *   running estimate — the sales made so far (Daftra, before VAT) + each counted opportunity's open value × the chance
 *     of its stage, in three scenarios. It moves with the opportunities.
 *   approved forecast — the estimate the owner froze (forecast_versions). It never moves; the screen compares the
 *     actual sales with it, clinic by clinic.
 * A rep gets the running estimate of his own sales and opportunities; the approved forecast is the company's.
 */
export * from "@/lib/forecast-core";
export class ForecastError extends Error { constructor(message: string, public status = 400) { super(message); } }
const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
const lastDay = (m: string) => `${m}-${String(monthDays(m)).padStart(2, "0")}`;

/** Actual sales of the month before VAT per clinic (clinic_id '-' = invoices of a customer not linked to a clinic). */
async function actualByClinic(month: string, repId: string | null) {
  return (await query<{ clinic_id: string | null; clinic: string; v: number }>(`
    SELECT s.clinic_id::text clinic_id, COALESCE(max(c.name), 'عملاء غير مربوطين بعيادة') clinic, sum(s.value)::float8 v
    FROM daftra_sales_v s LEFT JOIN clinics c ON c.id = s.clinic_id
    WHERE s.invoice_date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR s.rep_id = $3) GROUP BY s.clinic_id`, [`${month}-01`, lastDay(month), repId])).rows;
}

type Version = { id: string; low: number; base: number; high: number; actual_at_freeze: number; clinics: ClinicF[]; probs: Probs; note: string; frozen_at: string; by: string | null };
async function versions(month: string): Promise<Version[]> {
  return (await query<Version>(`SELECT v.id::text id, v.low::float8 low, v.base::float8 base, v.high::float8 high, v.actual_at_freeze::float8 actual_at_freeze, v.clinics, v.probs, v.note, v.frozen_at, u.name by
    FROM forecast_versions v LEFT JOIN users u ON u.id = v.frozen_by WHERE v.month = $1::date ORDER BY v.frozen_at DESC, v.id DESC LIMIT 20`, [`${month}-01`])).rows;
}

export async function forecast(actor: Actor, monthIn: string, today: string) {
  const month = MONTH.test(monthIn) ? monthIn : today.slice(0, 7);
  const isAdmin = actor.role === "admin", repId = isAdmin ? null : actor.id;
  const [actualRows, opps, probs, vers] = await Promise.all([actualByClinic(month, repId), listOpps(actor, today), loadProbs(), isAdmin ? versions(month) : Promise.resolve([] as Version[])]);
  const actual = actualRows.reduce((s, r) => s + r.v, 0);
  const est = estimate(actual, opps, probs, month, today);
  const inMonth = opps.filter(o => o.expected_date.slice(0, 7) === month || (o.overdue && o.expected_date.slice(0, 7) <= month));
  const counted = inMonth.filter(o => !excluded(o, month, today) && probStage(o.stage));
  const left = inMonth.filter(o => excluded(o, month, today) && o.stage !== "done").map(o => ({ id: o.id, clinic: o.clinic, product: o.product, rep: o.rep, open_value: o.open_value, expected_date: o.expected_date, why: EXCLUDED_AR[excluded(o, month, today)!] }));
  // the base estimate per clinic, as it would be frozen now
  const perClinic = new Map<string, ClinicF>();
  for (const r of actualRows) perClinic.set(r.clinic_id ?? "-", { clinic_id: r.clinic_id, clinic: r.clinic, forecast: r.v });
  for (const o of counted) {
    const k = o.clinic_id, cur = perClinic.get(k) ?? { clinic_id: k, clinic: o.clinic, forecast: 0 };
    cur.forecast += o.open_value * probs[probStage(o.stage)!].base / 100; perClinic.set(k, cur);
  }
  const now = [...perClinic.values()].map(c => ({ ...c, forecast: Math.round(c.forecast) }));
  const approved = vers[0] ?? null;
  let against = null as null | (ReturnType<typeof summary> & { rows: ReturnType<typeof gaps>["rows"]; unforecast: number; accuracy: ReturnType<typeof accuracy> });
  if (approved) {
    const g = gaps(approved.clinics, new Map(actualRows.map(r => [r.clinic_id ?? "-", r.v])));
    against = { ...summary(approved.base, actual, g.rows), rows: g.rows.slice(0, 40), unforecast: g.unforecast, accuracy: month < today.slice(0, 7) ? accuracy(g.rows) : null };
  }
  return {
    month, today, running: month >= today.slice(0, 7), admin: isAdmin, owner: isAdmin && !actor.manager, estimate: est, probs,
    counted: counted.map(o => ({ id: o.id, clinic: o.clinic, product: o.product, rep: o.rep, stage: o.stage, open_value: o.open_value, expected_date: o.expected_date })),
    excluded: left, clinics_now: now.length,
    approved: approved ? { id: approved.id, low: approved.low, base: approved.base, high: approved.high, actual_at_freeze: approved.actual_at_freeze, frozen_at: approved.frozen_at, by: approved.by, note: approved.note, probs: approved.probs } : null,
    versions: vers.map(v => ({ id: v.id, base: v.base, frozen_at: v.frozen_at, by: v.by, note: v.note })), against,
  };
}

/** The owner approves the running estimate of this month or a later one as the month's forecast. A new version each time. */
export async function freezeForecast(actor: Actor, monthIn: string, today: string, noteIn: unknown) {
  if (actor.role !== "admin" || actor.manager) throw new ForecastError("غير مسموح", 403);
  if (!MONTH.test(monthIn)) throw new ForecastError("طلب غير صحيح");
  if (monthIn < today.slice(0, 7)) throw new ForecastError("لا يُعتمد توقع لشهر انتهى");
  const note = String(noteIn ?? "").trim().slice(0, 300);
  const [actualRows, opps, probs, had] = await Promise.all([actualByClinic(monthIn, null), listOpps(actor, today), loadProbs(), versions(monthIn)]);
  if (had.length && note.length < 3) throw new ForecastError("يوجد توقع معتمد لهذا الشهر؛ اكتب سبب اعتماد نسخة جديدة");
  const actual = actualRows.reduce((s, r) => s + r.v, 0), est = estimate(actual, opps, probs, monthIn, today);
  if (!est.counted && !(actual > 0)) throw new ForecastError("لا توجد فرص مؤهلة ولا مبيعات في هذا الشهر لاعتماد توقع");
  const per = new Map<string, ClinicF>();
  for (const r of actualRows) per.set(r.clinic_id ?? "-", { clinic_id: r.clinic_id, clinic: r.clinic, forecast: r.v });
  for (const o of opps) {
    const ps = probStage(o.stage);
    if (excluded(o, monthIn, today) || !ps) continue;
    const cur = per.get(o.clinic_id) ?? { clinic_id: o.clinic_id, clinic: o.clinic, forecast: 0 };
    cur.forecast += o.open_value * probs[ps].base / 100; per.set(o.clinic_id, cur);
  }
  const clinics = [...per.values()].map(c => ({ ...c, forecast: Math.round(c.forecast * 100) / 100 }));
  const id = (await query<{ id: string }>(`INSERT INTO forecast_versions(month, low, base, high, actual_at_freeze, clinics, probs, note, frozen_by) VALUES($1::date,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text id`,
    [`${monthIn}-01`, est.low, est.base, est.high, Math.round(actual * 100) / 100, JSON.stringify(clinics), JSON.stringify(probs), note, actor.id])).rows[0].id;
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'approve','forecast',$2,$3)", [actor.id, id, JSON.stringify({ month: monthIn, base: est.base, note })]);
  return { id, base: est.base };
}
