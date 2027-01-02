import { query } from "@/lib/db";
import { commitmentFor } from "@/lib/commitment";
import { addDays } from "@/lib/fmt";
import { salesSnapshot } from "@/lib/sync-runs";
import { productsView, teamView } from "@/lib/targets";
import { workDays } from "@/lib/targets-core";
import { enrichedVisits, oneVisitPerDoctorDay } from "@/lib/visit-intel";
import { OUTCOME_AR, type OutcomeId } from "@/lib/visit-outcome";
import { isDoneStatus, visitStatusLabel } from "@/lib/visit-workflow";
import { dayName, type DayCount, type Money, type StatusData, type StatusDay, type StatusVisit } from "@/lib/status-core";

const DONE_FATES = new Set(["on_day", "early", "late"]);
const PAST_DAYS = 4;
/** What a doctor asked for in a visit: a quote, samples, or an order the rep recorded with it. */
const ASK: OutcomeId[] = ["quote", "samples"];
const NONE: Money = { target: 0, due: 0, sales: 0 };
const money = (x: { target: { amount: number | null }; target_to_date: { amount: number | null }; sales: { amount: number | null } } | undefined): Money =>
  x ? { target: x.target.amount ?? 0, due: x.target_to_date.amount ?? 0, sales: x.sales.amount ?? 0 } : NONE;

/**
 * «Status»: the team's sales against target (the figures of /sales: lib/targets), and the planned visits of today and the four
 * working days before it (the rules of «الالتزام بالخطة»: lib/commitment), with what the rep wrote in each visit.
 */
export async function statusData(today: string): Promise<StatusData> {
  const month = today.slice(0, 7), year = Number(today.slice(0, 4));
  const recent = workDays(addDays(today, -14), today);
  // a visit recorded on a Friday or Saturday still shows as today
  const extra = recent.includes(today) || !(await query("SELECT 1 FROM visits WHERE (visited_at AT TIME ZONE 'Asia/Riyadh')::date=$1::date LIMIT 1", [today])).rows.length ? [] : [today];
  const days = [...recent, ...extra].slice(-(PAST_DAYS + 1)).reverse(), from = days[days.length - 1];

  const [tm, ty, pm, py, users, snap, pulseRows] = await Promise.all([
    teamView({ kind: "month", month }, today), teamView({ kind: "year", year }, today),
    productsView({ kind: "month", month }, today), productsView({ kind: "year", year }, today),
    query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep' AND active AND NOT house ORDER BY name"),
    salesSnapshot(),
    query<{ d: string; v: number }>("SELECT invoice_date::text d, sum(value)::float8 v FROM daftra_sales_v WHERE rep_id IS NOT NULL AND invoice_date > $1::date - 30 AND invoice_date <= $1::date GROUP BY 1", [today]),
  ]);
  const ids = users.rows.map(u => u.id);
  const [cm, all] = await Promise.all([commitmentFor(from, days[0], { repIds: ids, today, detail: true }), enrichedVisits({ from, to: days[0] })]);
  const visits = oneVisitPerDoctorDay(all.filter(v => ids.includes(v.rep_id)));
  const items = cm.items ?? [], outside = new Set((cm.outside ?? []).map(v => v.id));

  const vids = visits.map(v => v.id), docs = [...new Set(items.map(i => i.doctor_id))];
  const [more, orders, planned] = await Promise.all([
    query<{ id: string; outcome: OutcomeId | null; followed: boolean }>("SELECT id::text id, outcome, follow_up_done_at IS NOT NULL followed FROM visits WHERE id = ANY($1::uuid[])", [vids]),
    query<{ visit_id: string; name: string; quantity: number }>("SELECT vi.visit_id::text visit_id, p.name, vi.quantity FROM visit_items vi JOIN products p ON p.id=vi.product_id WHERE vi.visit_id = ANY($1::uuid[]) AND vi.kind='order' ORDER BY p.name", [vids]),
    query<{ id: string; clinic: string; city: string }>(`SELECT d.id::text id, COALESCE(d.clinic_name,'') clinic, COALESCE(d.city,'') city FROM doctors d WHERE d.id = ANY($1::uuid[])`, [docs]),
  ]);
  const info = new Map(more.rows.map(x => [x.id, x])), place = new Map(planned.rows.map(x => [x.id, x]));
  const ordered = new Map<string, string[]>();
  for (const o of orders.rows) ordered.set(o.visit_id, [...(ordered.get(o.visit_id) ?? []), `${o.name} ×${o.quantity}`]);

  const outDays: StatusDay[] = days.map(d => {
    const mine = items.filter(i => i.day === d), made = visits.filter(v => v.day === d);
    const list: StatusVisit[] = made.map((v): StatusVisit => {
      const done = isDoneStatus(v.status), extraInfo = info.get(v.id), o = extraInfo?.outcome ?? null, order = ordered.get(v.id);
      const state = !done ? "stopped" : outside.has(v.id) ? "outside" : mine.some(i => i.rep_id === v.rep_id && i.doctor_id === v.doctor_id && i.visit_day === d) ? "plan" : "other";
      return { key: v.id, id: v.id, rep: v.rep_id, doctorId: v.doctor_id, doctor: v.doctor_name, clinic: v.clinic_name, city: v.city, at: v.hm, state,
        stateText: state === "plan" ? "تمت" : state === "outside" ? "خارج الخطة" : state === "other" ? "من خطة يوم آخر" : visitStatusLabel(v.status),
        note: v.notes.trim(), outcome: o ? OUTCOME_AR[o] : "", nextDay: v.follow_up_at ?? "", nextNote: v.follow_up_note ?? "", followed: !!extraInfo?.followed,
        ask: [o && ASK.includes(o) ? OUTCOME_AR[o] : "", order ? `أوردر: ${order.join("، ")}` : ""].filter(Boolean).join("، "), madeDay: d };
    }).sort((a, b) => a.at.localeCompare(b.at));
    // what this day's plan asked for and no visit of this day answers
    for (const i of mine) {
      if (i.visit_day === d) continue;
      const where = place.get(i.doctor_id), done = DONE_FATES.has(i.fate);
      const state = done ? "made" : i.fate === "unable" ? "unable" : i.fate === "missed" ? "missed" : "open";
      list.push({ key: `p${i.id}`, id: null, rep: i.rep_id, doctorId: i.doctor_id, doctor: i.doctor, clinic: where?.clinic ?? "", city: where?.city ?? "", at: "", state,
        stateText: state === "made" ? `تمت ${dayName(i.visit_day!, { weekday: "long" })}` : state === "unable" ? "متعذرة" : state === "missed" ? "فائتة" : "لم تتم بعد",
        note: "", outcome: "", nextDay: "", nextNote: "", followed: false, ask: "", madeDay: i.visit_day ?? "" });
    }
    const reps: Record<string, DayCount> = Object.fromEntries(ids.map(id => {
      const own = mine.filter(i => i.rep_id === id), v = list.filter(x => x.rep === id);
      return [id, { planned: own.length, done: own.filter(i => DONE_FATES.has(i.fate)).length, outside: v.filter(x => x.state === "outside").length,
        last: v.filter(x => x.id && x.state !== "stopped").map(x => x.at).sort().pop() ?? "" }];
    }));
    return { d, reps, visits: list };
  });

  const pulse = new Map(pulseRows.rows.map(x => [x.d, Number(x.v)]));
  const total = (t: typeof tm) => money({ target: t.total.target, target_to_date: t.total.due, sales: t.total.sales });
  const month_ = workDays(`${month}-01`, addDays(`${month}-01`, 31)).filter(d => d.startsWith(month));
  return {
    today, daftraAt: snap.at,
    workday: { no: month_.filter(d => d <= today).length, all: month_.length, left: month_.filter(d => d >= today).length, monthsLeft: 13 - Number(month.slice(5)) },
    total: { m: total(tm), y: total(ty) },
    reps: users.rows.map(u => ({ id: u.id, name: u.name, m: money(tm.reps.find(r => r.rep_id === u.id)), y: money(ty.reps.find(r => r.rep_id === u.id)),
      products: tm.reps.find(r => r.rep_id === u.id)?.products ?? [] })),
    products: py.products.map(p => ({ id: p.id, name: p.name, rep: p.rep_name ?? "", m: money(pm.products.find(x => x.id === p.id)), y: money(p) }))
      .filter(p => p.y.target > 0 || p.y.sales > 0),
    pulse: Array.from({ length: 30 }, (_, i) => pulse.get(addDays(today, i - 29)) ?? 0),
    days: outDays,
  };
}
