"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { L } from "@/lib/fmt";
import { weekStartOf } from "@/lib/plan-week-core";
import type { Fate } from "@/lib/commitment-core";
import type { Need } from "@/lib/dash-health";
import { DOCTOR_KINDS, STATUS_AR, type DoctorKind, type Status } from "@/lib/team-board-core";
import { advice, amountAr, BAR_MAX, barPos, endAt, endNote, gapOf, headline, homeSteps, lastPlanDays, paceOf, type SalesLine, type Step } from "@/lib/home-board-core";
import { Icon } from "@/components/Icon";
import { Roll } from "@/components/Roll";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import { FailBox } from "@/components/Sheet";
import { remindPlans } from "./DashParts";
import { AssignSheet, aLateText, dayLine, reasonOf, Tick, type Assign, type Board, type Day, type Kinds, type Row } from "./team/TeamBoard";

/**
 * The home and «متابعة الفريق» in one screen (owner's request, 31 Dec 2026): the month in one sentence, the next step, then
 * the company and every rep on the same board. Choosing a rep turns the whole page to him: his figures, his day, his doctors
 * and what he needs. «متابعة الفريق» keeps the full week item by item.
 */
export type HomeBoardProps = {
  board: Board; rows: Row[]; company: SalesLine | null; house: number; salesFailed: boolean; left: number;
  kinds: Kinds | null; kindsFailed: boolean; coverage: { visited: number; total: number; a: { visited: number; total: number } | null } | null;
  needs: Need[]; unnamed: number; onPlans: () => void; onSales: () => void; onReload: () => void; run: number; onReplay: () => void;
};

const panel = "es-glass rounded-[22px] p-4 sm:p-5";
const pill = "inline-flex min-h-11 items-center justify-center rounded-[14px] px-3.5 text-[14.5px] font-semibold", SOFTBTN = "bg-[var(--chip-ok)] text-[var(--chip-ok-ink)]";
/* the board's colours come from .es-calmglass (globals.css), which has no red and its own dark values */
const BEHIND = "text-[var(--danger)]", AHEAD = "text-[var(--accent-text)]";
const SOFT = "text-[var(--ink-soft)]", PLAN_MARK = "bg-[var(--gold)]", SOLD = "color-mix(in oklab, var(--accent-strong) 82%, var(--page))", FORECAST = "color-mix(in oklab, var(--accent) 34%, transparent)";
const CHIP: Record<Status, string> = { ok: "bg-[var(--chip-ok)] text-[var(--chip-ok-ink)]", follow: "bg-[var(--chip-follow)] text-[var(--chip-follow-ink)]", act: "bg-[var(--chip-act)] text-[var(--chip-act-ink)]" };
const GRID = "grid w-full grid-cols-[minmax(76px,104px)_minmax(0,1fr)_92px] items-center gap-x-3 @4xl:grid-cols-[132px_minmax(0,1fr)_104px_196px_96px] @4xl:gap-x-4";

/** One planned visit on the board: filled when done, half height when it could not happen, outlined when missed, dim when still to come. */
const MARK: Record<Fate, React.CSSProperties> = {
  on_day: { background: SOLD }, early: { background: SOLD }, late: { background: SOLD },
  unable: { background: "color-mix(in oklab, var(--ink) 45%, transparent)", height: 9 },
  missed: { boxShadow: "inset 0 0 0 2px color-mix(in oklab, var(--danger) 75%, transparent)" },
  open: { background: "color-mix(in oklab, var(--ink) 15%, transparent)" },
};
const Mark = ({ f, wide = false, i = 0 }: { f: Fate; wide?: boolean; i?: number }) => <span aria-hidden="true" className={`block h-5 rounded-[2.5px] ${wide ? "w-2.5" : "hl-mark min-w-0 flex-1"}`} style={{ ...MARK[f], "--k": i } as React.CSSProperties} />;
const LEGEND: Array<[Fate, string]> = [["on_day", "زيارة تمت"], ["missed", "فائتة"], ["unable", "متعذرة"], ["open", "لم يحن وقتها"]];

const lineOf = (r: Row, team: number | null): SalesLine | null => r.sold === null ? null : { sold: r.sold, target: r.target ?? 0, due: r.due_amount ?? 0, projected: team };

export function HomeBoard(p: HomeBoardProps & { projected: Record<string, number | null> }) {
  const { board, rows, company, left, kinds } = p;
  const toast = useToast(); const undo = useUndo();
  const [sel, setSel] = useState<string | null>(null); const [rates, setRates] = useState<Record<string, number>>({});
  const [kind, setKind] = useState<DoctorKind | "all">("all"); const [assign, setAssign] = useState<Assign | null>(null); const [sent, setSent] = useState<string[]>([]);
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState("");
  const docs = useRef<HTMLElement>(null), dayBox = useRef<HTMLElement>(null);
  useEffect(() => { void api<{ ids: string[] }>("/api/me/dash-snooze").then(r => { if (r.ok) setSnoozed(r.data.ids); }); }, [board.today]);

  const lines = useMemo(() => new Map(rows.map(r => [r.rep_id, lineOf(r, p.projected[r.rep_id] ?? null)])), [rows, p.projected]);
  const chosen = rows.find(r => r.rep_id === sel) ?? null;
  const line = chosen ? lines.get(chosen.rep_id) ?? null : company, pace = line ? paceOf(line, left) : null;

  // «what if»: each line's pace scaled from its own; the company moves with every rep, and a rep moves the company
  const factor = (id: string) => rates[id] ?? 1;
  const endOf = (id: string): number | null => { const l = lines.get(id), x = l && paceOf(l, left); return l && x ? endAt(l, x.base * factor(id), left) : l?.projected ?? null; };
  const companyEnd = (() => {
    if (!company || company.projected === null) return null;
    const c = paceOf(company, left); if (!c) return company.projected;
    if (rates.all !== undefined) return endAt(company, c.base * rates.all, left);
    return company.projected + rows.reduce((s, r) => s + ((endOf(r.rep_id) ?? 0) - (lines.get(r.rep_id)?.projected ?? 0)), 0);
  })();
  const nowRate = !pace || !line ? 0 : chosen ? pace.base * factor(chosen.rep_id) : companyEnd === null ? pace.base : (companyEnd - line.sold) / left;
  const setRate = (rate: number) => {
    if (!pace || !pace.base) return;
    const f = rate / pace.base;
    // moving the company moves every rep by the same share; moving a rep drops the company's own setting
    setRates(x => { if (!chosen) return f === 1 ? {} : Object.fromEntries([["all", f], ...rows.map(r => [r.rep_id, f])]); const { all: _a, ...rest } = x; void _a; return { ...rest, [chosen.rep_id]: f }; });
  };

  const who = chosen?.name ?? "المبيعات";
  const title = line ? headline(who, line, chosen ? ["متأخر", "سابق"] : ["متأخرة", "سابقة"]) : p.salesFailed ? "تعذر تحميل المبيعات" : "جارٍ تحميل المبيعات…";
  const sub = !line ? "" : chosen ? `${chosen.st.measured ? `${STATUS_AR[chosen.st.status]}: ${reasonOf(chosen)} ` : ""}${advice(line, left, [])}`.trim()
    : advice(line, left, rows.flatMap(r => { const l = lines.get(r.rep_id); return l ? [{ name: r.name, line: l }] : []; }));

  const saveSnooze = (ids: string[]) => { setSnoozed(ids); void api("/api/me/dash-snooze", { method: "PUT", body: { ids } }); };
  const act = rows.filter(r => r.st.status === "act").map(r => ({ rep_id: r.rep_id, name: r.name, why: reasonOf(r) }));
  const allSteps = homeSteps({ needs: p.needs, act, stopped: kinds?.stopped.total ?? 0, lateA: kinds?.a.total ?? 0, unnamed: p.unnamed }), steps = allSteps.filter(s => !snoozed.includes(s.id));
  // while a rep is chosen his own step is what the page already shows
  const queue = steps.filter(s => !(s.run === "rep" && s.arg === sel)), next = queue[0], later = allSteps.length - steps.length;
  const show = useCallback((el: HTMLElement | null) => requestAnimationFrame(() => el?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })), []);
  const choose = (id: string | null) => { setSel(id); if (id) setTimeout(() => show(dayBox.current), 60); };
  async function run(s: Step) {
    if (s.run === "rep") return choose(s.arg!);
    if (s.run === "kind") { setSel(null); setKind(s.arg as DoctorKind); show(docs.current); return; }
    if (s.run === "plans") return p.onPlans();
    setBusy(s.id); await remindPlans(toast); setBusy(""); p.onReload();
  }
  const snooze = (s: Step) => { const prev = snoozed; saveSnooze([...snoozed, s.id]); undo({ text: "أُجّل لبقية اليوم", undo: () => saveSnooze(prev) }); };
  const action = (s: Step, main = false) => s.run ? <button type="button" disabled={!!busy} onClick={() => void run(s)} className={main ? "es-cover es-btn-accent !min-h-12 !px-5 !text-[15.5px] disabled:opacity-60" : `es-cover ${pill} ${SOFTBTN} disabled:opacity-60`}>{busy === s.id ? "جارٍ الإرسال…" : s.cta}</button>
    : <Link href={s.href || "/work"} className={main ? "es-cover es-btn-accent !min-h-12 !px-5 !text-[15.5px]" : `es-cover ${pill} ${SOFTBTN}`}>{s.cta}</Link>;
  const off = (s: Step) => s.snooze && <button type="button" onClick={() => snooze(s)} aria-label={`لاحقًا: ${s.title}`} className="relative z-[1] min-h-11 rounded-[14px] px-2.5 text-[14px] font-medium text-[var(--ink-soft)] hover:bg-[var(--surface-2)]">لاحقًا</button>;

  const days = lastPlanDays(rows, board.today);
  const dayName = (d: string) => d === board.today ? "اليوم" : new Date(`${d}T12:00:00`).toLocaleDateString(L, { weekday: "long" });

  return <>
    <header className="flex flex-wrap items-center gap-x-7 gap-y-4">
      <div className="min-w-0 flex-[2_1_380px]" aria-live="polite">
        <h1 className="text-balance text-[24px] font-bold leading-[1.35] text-[var(--ink)] sm:text-[30px]">{title}</h1>
        {sub && <p className="mt-1 text-pretty text-[15px] leading-7 text-[var(--ink-soft)] sm:text-[16px]">{sub}</p>}
      </div>
      <section aria-label="الخطوة التالية" className={`${panel} ${next ? "es-glass-press" : ""} relative flex min-w-0 flex-[1_1_310px] flex-wrap items-center justify-between gap-x-4 gap-y-2.5`}>
        <div className="min-w-0 flex-[1_1_170px]"><p className="text-[13.5px] text-[var(--ink-soft)]">الخطوة التالية</p>
          <h2 className="text-[17px] font-semibold leading-7 text-[var(--ink)]">{next ? next.title : "لا شيء ينتظرك الآن"}</h2>
          {next && <p className="line-clamp-2 text-[14px] leading-6 text-[var(--ink-soft)]">{next.sub}</p>}</div>
        {next && <div className="flex shrink-0 items-center gap-1">{action(next, true)}{off(next)}</div>}
      </section>
    </header>

    <section aria-labelledby="board-h" className="es-glass @container rounded-[22px] px-2 py-4 text-[var(--ink)] sm:px-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-2.5 pb-2.5 sm:px-3">
        <h2 id="board-h" className="text-[18px] font-semibold">الشركة والفريق</h2>
        <ul className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] ${SOFT}`}>
          <li className="flex items-center gap-1.5"><i aria-hidden="true" className="h-3 w-3.5 rounded-[3px]" style={{ background: SOLD }} />مبيعات</li>
          <li className="flex items-center gap-1.5"><i aria-hidden="true" className="h-3 w-3.5 rounded-[3px]" style={{ background: FORECAST }} />متوقع آخر الشهر</li>
          {LEGEND.map(([f, t]) => <li key={f} className="flex items-center gap-1.5"><span className="flex h-5 items-end"><Mark f={f} wide /></span>{t}</li>)}
          <li><button type="button" onClick={p.onReplay} className="inline-flex min-h-11 items-center font-semibold text-[var(--accent-text)] underline underline-offset-4">إعادة الحركة</button></li>
          <li><Link href="/admin/team" className="inline-flex min-h-11 items-center font-semibold text-[var(--accent-text)] underline underline-offset-4">الأسبوع كاملًا</Link></li>
        </ul>
      </div>
      <div aria-hidden="true" className={`${GRID} px-2.5 text-[13.5px] font-semibold sm:px-3 ${SOFT}`}>
        <span /><span className="relative h-6">{company && company.target > 0 && <><span className="absolute inset-y-0 start-0 whitespace-nowrap pe-1 text-end text-[var(--warn)]" style={{ width: `${barPos(company.due, company.target)}%` }}>خطة اليوم</span>
          {company.due / company.target < .72 && <span className="absolute inset-y-0 start-0 hidden pe-1 text-end text-[var(--ink)] @md:block" style={{ width: `${100 / BAR_MAX}%` }}>الهدف</span>}</>}</span><span>ريال</span>
        <span className="hidden gap-2.5 @4xl:flex">{days.map(d => <span key={d} className="flex-1">{dayName(d)}</span>)}</span><span className="hidden @4xl:block">الحالة</span>
      </div>
      <div key={p.run} className="grid gap-2">
      <Lane i={0} name="الشركة" sub="كل الخطوط" line={company} end={companyEnd} on={!sel} pick={() => sel ? choose(null) : p.onSales()} opens={!sel} big plan={<span className="text-[14px] font-semibold text-[var(--accent-text)]">{sel ? "ارجع لكل الفريق" : "تفاصيل المبيعات"}</span>} />
      {rows.map((r, i) => <Lane key={r.rep_id} i={i + 1} name={r.name} sub={r.products.join("، ")} line={lines.get(r.rep_id) ?? null} end={endOf(r.rep_id)} on={sel === r.rep_id} pick={() => choose(sel === r.rep_id ? null : r.rep_id)} status={r.st.measured ? r.st.status : null}
        plan={!r.planned && !r.outside ? <span className={`text-[13.5px] ${SOFT}`}>لا خطة مرسلة هذا الأسبوع</span> : <>
          <span className="flex gap-2.5">{days.map(d => <span key={d} className="flex h-5 min-w-0 flex-1 items-end gap-0.5">{(r.days.find(x => x.day === d)?.fates ?? []).map((f, k) => <Mark key={k} f={f} i={k} />)}</span>)}</span>
          <span className={`mt-1 block text-[13.5px] ${SOFT}`}>{r.due ? `الأسبوع ${r.done} من ${r.due}` : "لم يحن موعد بعد"}{r.outside ? `، و${r.outside} خارج الخطة` : ""}</span></>} />)}
      </div>
      {!rows.length && <p className={`px-3 py-5 text-center text-[15px] ${SOFT}`}>لا مناديب نشطين.</p>}
      {p.house > 0 && <p className={`px-3 pt-2 text-[13.5px] ${SOFT}`}>رقم الشركة فيه {amountAr(p.house)} ريال مبيعات غير منسوبة لمندوب.</p>}
      {p.salesFailed && !company && <p className={`px-3 pt-2 text-[14px] ${BEHIND}`}>تعذر تحميل المبيعات. <button type="button" onClick={p.onReload} className="min-h-11 font-semibold underline">إعادة المحاولة</button></p>}

      {line && pace && pace.base > 0 && line.target > 0 && <div className="mx-2.5 mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-[16px] bg-[var(--surface-2)] px-4 py-3 sm:mx-3">
        <div className="min-w-0 flex-[1_1_230px]"><label htmlFor="hb-rate" className="block text-[15px] font-semibold">لو {chosen?.name ?? "الفريق"} باع {amountAr(nowRate, true)} كل يوم عمل</label>
          <output htmlFor="hb-rate" className={`block text-[14px] font-semibold ${endAt(line, nowRate, left) >= line.target - 500 ? AHEAD : BEHIND}`}>آخر الشهر {amountAr(endAt(line, nowRate, left))}، {endNote(endAt(line, nowRate, left), line.target)}</output></div>
        <input id="hb-rate" type="range" min={0} max={Math.round(Math.max(pace.base * 2, pace.need * 1.4))} step={Math.max(1, Math.round(pace.base / 100))} value={Math.round(nowRate)} aria-valuetext={`${amountAr(nowRate, true)} ريال في اليوم`} onChange={e => setRate(Number(e.target.value))} className="h-11 min-w-0 flex-[2_1_200px] cursor-pointer accent-[var(--gold)]" />
        <div className="flex flex-wrap gap-2">
          {pace.need > 0 && <button type="button" onClick={() => setRate(pace.need)} className={`${pill} bg-[var(--chip-follow)] text-[var(--chip-follow-ink)]`}>المطلوب للهدف {amountAr(pace.need, true)}</button>}
          <button type="button" onClick={() => setRate(pace.base)} className={`${pill} es-glass-in font-medium text-[var(--ink)]`}>المتوسط الآن {amountAr(pace.base, true)}</button>
        </div>
      </div>}
    </section>

    {chosen && <RepDay key={chosen.rep_id} box={dayBox} r={chosen} today={board.today} onAssign={setAssign} onBack={() => choose(null)} />}

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <Doctors box={docs} kinds={kinds} failed={p.kindsFailed} rep={chosen} rows={rows} kind={kind} setKind={setKind} coverage={p.coverage} sent={sent} onAssign={setAssign} />
      <section aria-labelledby="then-h" className={panel}>
        <h2 id="then-h" className="mb-2 text-[18px] font-semibold text-[var(--ink)]">بعدها{queue.length > 1 ? ` (${queue.length - 1})` : ""}</h2>
        {queue.length < 2 && <p className="border-t border-[var(--border)] py-3.5 text-[14.5px] text-[var(--ink-soft)]">لا شيء آخر ينتظرك.</p>}
        <ul className="grid gap-2">{queue.slice(1).map(s => <li key={s.id} className="es-glass-in es-glass-press relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[16px] p-3">
          <div className="min-w-0 flex-[1_1_150px]"><p className="text-[15px] font-semibold leading-6 text-[var(--ink)]">{s.title}</p><p className="line-clamp-2 text-[13.5px] leading-5 text-[var(--ink-soft)]">{s.sub}</p></div>
          <div className="flex shrink-0 items-center">{off(s)}{action(s)}</div></li>)}</ul>
        {later > 0 && <button type="button" onClick={() => saveSnooze([])} className="es-btn-soft mt-2 w-full">إظهار المؤجّل ({later})</button>}
      </section>
    </div>

    {assign && <AssignSheet a={assign} reps={rows} today={board.today} onClose={() => setAssign(null)} onDone={id => {
      if (assign.key) setSent(x => [...x, assign.key!]);
      // guidance sent to a rep who needed it: his step is done for today
      const step = allSteps.find(x => x.run === "rep" && x.arg === id);
      if (!assign.key && step && !snoozed.includes(step.id)) saveSnooze([...snoozed, step.id]);
      setAssign(null); toast(`أُرسلت المهمة إلى ${rows.find(r => r.rep_id === id)?.name ?? "المندوب"}`, "success"); }} />}
  </>;
}

/** One line of the board: the whole of it chooses the company or that rep. Under a wide board his plan sits on a second row. */
function Lane({ i, name, sub, line, end, on, pick, big = false, opens = false, status, plan }: { i: number; name: string; sub: string; line: SalesLine | null; end: number | null; on: boolean; pick: () => void; big?: boolean; opens?: boolean; status?: Status | null; plan?: React.ReactNode }) {
  const goal = !!line && line.target > 0, gap = line ? gapOf(line) : null, ok = goal && end !== null && end >= line!.target - 500;
  const label = [name, status && STATUS_AR[status], line ? `المبيعات ${amountAr(line.sold)}${goal ? ` من ${amountAr(line.target)}` : " بلا هدف"}` : "", gap ? `${gap < 0 ? "متأخر" : "سابق"} ${amountAr(gap)} عن خطة اليوم` : "", goal && end !== null ? `المتوقع ${amountAr(end)}` : ""].filter(Boolean).join("، ");
  return <button type="button" aria-pressed={on} aria-label={opens ? `${label}. اضغط لتفاصيل المبيعات` : label} onClick={pick} style={{ "--i": i } as React.CSSProperties} className={`${GRID} hl-lane es-glass-in es-glass-press rounded-[16px] px-2.5 text-start sm:px-3`}>
    <span className="min-w-0 py-2"><span className="block truncate text-[15.5px] font-semibold leading-6">{name}</span><span className={`block truncate text-right text-[13.5px] leading-5 ${SOFT}`} dir="auto">{sub}</span></span>
    <span className="relative block min-h-[58px] self-stretch">
      {goal ? <><span className={`absolute inset-x-0 top-1/2 -translate-y-1/2 hl-bar overflow-hidden rounded-md bg-[var(--groove)] ${big ? "h-[30px]" : "h-5"}`}>
        {end !== null && <span className="absolute inset-y-0 start-0 transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${barPos(end, line!.target)}%`, background: FORECAST }} />}
        <span className="absolute inset-y-0 start-0 overflow-hidden transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${barPos(line!.sold, line!.target)}%`, background: SOLD }}><i className="hl-pulse" /></span></span>
        {big && line!.sold > 0 && <span aria-hidden="true" className="hl-beat" style={{ insetInlineStart: `${barPos(line!.sold, line!.target)}%` }} />}
        <span className={`hl-plan absolute inset-y-0 w-[3px] ${PLAN_MARK}`} style={{ insetInlineStart: `calc(${barPos(line!.due, line!.target)}% - 3px)` }} /><span className="absolute inset-y-0 w-0.5 bg-[var(--ink)] opacity-60" style={{ insetInlineStart: `calc(${100 / BAR_MAX}% - 2px)` }} /></>
        : <span className={`flex h-full items-center text-[13.5px] ${SOFT}`}>{line ? "لا هدف مسجل" : "—"}</span>}
    </span>
    <span className="min-w-0 py-2">{line && <><span className="block whitespace-nowrap text-[15px] font-semibold leading-6"><Roll text={amountAr(line.sold)} delay={i * 90} /></span>
      {goal && <span className={`block whitespace-nowrap text-[13.5px] leading-5 ${SOFT}`}>من {amountAr(line.target)}</span>}
      {goal && end !== null && <span className={`block whitespace-nowrap text-[13.5px] leading-5 ${ok ? AHEAD : BEHIND}`}>المتوقع {amountAr(end)}</span>}</>}</span>
    {plan && <span className="col-span-2 block min-w-0 pb-2.5 @4xl:col-span-1 @4xl:pb-0">{plan}</span>}
    <span className="flex items-center justify-between gap-1.5 pb-2.5 @4xl:pb-0">
      {status === null ? <span className={`text-[13.5px] ${SOFT}`}>لم تُقس بعد</span> : status ? <span className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[13.5px] font-semibold ${CHIP[status]}`}>{STATUS_AR[status]}</span> : <span />}
      <Icon name={plan && status !== undefined && on ? "chevron" : "chevron-left"} size={18} className="shrink-0 text-[var(--ink-soft)]" />
    </span>
  </button>;
}

/** The chosen rep's day: what he did and what is left, with the ways to act on it. */
function RepDay({ r, today, onAssign, onBack, box }: { r: Row; today: string; onAssign: (a: Assign) => void; onBack: () => void; box: React.RefObject<HTMLElement | null> }) {
  const [d, setD] = useState<Day | null>(null); const [fail, setFail] = useState("");
  useEffect(() => { let live = true; void api<Day>(`/api/admin/team-board?repId=${r.rep_id}`).then(x => { if (live) { if (x.ok) setD(x.data); else setFail(x.error); } }); return () => { live = false; }; }, [r.rep_id]);
  const line = dayLine(r);
  const facts = [d?.areas.length ? `في ${d.areas.join(" و")}` : "", d?.products.length ? `عرض ${d.products.join("، ")}` : "", r.aLate ? aLateText(r.aLate) : ""].filter(Boolean).join("، ");
  const soft = `${pill} bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]`;
  return <section ref={box} aria-labelledby="day-h" className={`${panel} scroll-mt-24 scroll-mb-28`}>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pb-3">
      <div className="min-w-0 flex-[1_1_280px]"><h2 id="day-h" className="text-[18px] font-semibold text-[var(--ink)]">يوم {r.name}</h2>
        <p className="text-[14.5px] leading-6"><span className={line.bad ? "font-medium text-[var(--danger)]" : "text-[var(--ink-soft)]"}>{line.text}</span>{facts && <span className="text-[var(--ink-soft)]" dir="auto">، {facts}</span>}</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${pill} ${SOFTBTN}`} onClick={() => onAssign({ title: `توجيه: ${r.name}`, repId: r.rep_id })}>أرسل توجيهًا</button>
        <button type="button" className={soft} onClick={() => onAssign({ title: `متابعة مطلوبة من ${r.name}`, repId: r.rep_id })}>اطلب متابعة</button>
        <Link href={`/plans?repId=${r.rep_id}&start=${weekStartOf(today)}`} className={soft}>{r.planEdits ? `راجع تعديل خطته (${r.planEdits})` : "افتح خطته"}</Link>
        <button type="button" className={soft} onClick={onBack}>كل الفريق</button>
      </div>
    </div>
    {d && (d.openCheckins > 0 || d.redFlags > 0) && <p className="mb-3 rounded-2xl bg-[var(--chip-act)] px-3.5 py-2.5 text-[14.5px] font-medium text-[var(--chip-act-ink)]">{[d.openCheckins ? `${d.openCheckins} حضور مسجل بلا زيارة مكتملة` : "", d.redFlags ? `${d.redFlags} زيارة تحتاج مراجعة` : ""].filter(Boolean).join("، ")}. <Link href={`/visits?tab=visits&repId=${r.rep_id}`} className="underline">افتح زياراته</Link></p>}
    {fail ? <FailBox text={fail} /> : !d ? <div className="h-24 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : !d.rows.length ? <p className="border-t border-[var(--border)] py-4 text-[15px] text-[var(--ink-soft)]">لا زيارات مخططة ولا منفذة اليوم.</p>
      : <ul className="grid gap-x-8 md:grid-cols-2">{d.rows.map((v, i) => <li key={i} className="flex items-center gap-3 border-t border-[var(--border)] py-2.5"><span className="flex items-end"><Tick f={v.fate} /></span>
        <span className="min-w-0 flex-1"><Link href={`/doctors/${v.doctor_id}`} className="block truncate text-[15px] font-semibold text-[var(--ink)] hover:underline">{v.doctor}</Link>{v.result && <span className="block truncate text-right text-[13.5px] text-[var(--ink-soft)]" dir="auto">{v.result}</span>}</span>
        <span className="shrink-0 text-[13.5px] font-medium text-[var(--ink-soft)]">{v.label}</span></li>)}</ul>}
  </section>;
}

const TONE = { red: "text-[var(--danger)]", gold: "text-[var(--warn)]", teal: "text-[var(--accent-text)]" } as const;
const FIRST = 5, MORE = 20;
/** The doctors that need a move, of the whole team or of the chosen rep; each line sends one task. */
function Doctors({ kinds, failed, rep, rows, kind, setKind, coverage, sent, onAssign, box }: { kinds: Kinds | null; failed: boolean; rep: Row | null; rows: Row[]; kind: DoctorKind | "all"; setKind: (k: DoctorKind | "all") => void;
  coverage: HomeBoardProps["coverage"]; sent: string[]; onAssign: (a: Assign) => void; box: React.RefObject<HTMLElement | null> }) {
  const [n, setN] = useState(FIRST);
  useEffect(() => setN(FIRST), [kind, rep?.rep_id]);
  const groups = kinds ? DOCTOR_KINDS.map(k => ({ k, list: kinds[k.key].rows.filter(d => !rep || d.rep_id === rep.rep_id) })).filter(g => g.list.length > 0 || g.k.key === kind) : [];
  const total = groups.reduce((s, g) => s + g.list.length, 0), list = groups.filter(g => kind === "all" || g.k.key === kind).flatMap(g => g.list.map(d => ({ d, k: g.k, key: `${g.k.key}|${d.id}|${d.product ?? ""}` })));
  return <section ref={box} aria-labelledby="docs-h" className={`${panel} scroll-mt-24 scroll-mb-28`}>
    <h2 id="docs-h" className="text-[18px] font-semibold text-[var(--ink)]">{rep ? `أطباء ${rep.name} الذين يحتاجون تحركًا` : "أطباء يحتاجون تحركًا"}{kinds ? ` (${total})` : ""}</h2>
    {coverage && coverage.total > 0 && !rep && <p className="text-[14px] leading-6 text-[var(--ink-soft)]">زرنا هذا الشهر {coverage.visited} من {coverage.total} في القائمة{coverage.a ? `، ومن فئة A\u200F ${coverage.a.visited} من ${coverage.a.total}` : ""}.</p>}
    {failed && !kinds ? <FailBox text="تعذر تحميل الأطباء" /> : !kinds ? <div className="mt-3 h-40 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : <>
      {groups.length > 0 && <div role="group" aria-label="نوع الحالة" className="flex flex-wrap gap-2 py-3">{[{ key: "all" as const, label: "الكل", n: total }, ...groups.map(g => ({ key: g.k.key, label: g.k.label, n: g.list.length }))].map(x =>
        <button key={x.key} type="button" aria-pressed={kind === x.key} onClick={() => setKind(x.key)} className={`${pill} !text-[14px] ${kind === x.key ? "bg-[var(--chip-ok)] text-[var(--chip-ok-ink)] shadow-[inset_0_0_0_1.5px_var(--accent-strong)]" : "es-glass-in text-[var(--ink)] hover:bg-[var(--gl-hi)]"}`}>{x.label}&nbsp;{x.n}</button>)}</div>}
      {!list.length ? <p className="border-t border-[var(--border)] py-5 text-[15px] text-[var(--ink-soft)]">لا حالات من هذا النوع الآن.</p> : <ul className="grid gap-2">{list.slice(0, n).map(({ d, k, key }) => { const known = rows.some(r => r.rep_id === d.rep_id), done = sent.includes(key);
        return <li key={key} className="es-glass-in es-glass-press relative flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[16px] p-3">
          <div className="min-w-0 flex-[1_1_170px]"><Link href={`/doctors/${d.id}`} className="es-cover block text-right text-[15.5px] font-semibold text-[var(--ink)]" dir="auto">{d.name}</Link><p className="text-[13.5px] leading-5 text-[var(--ink-soft)]">{[d.where, rep ? "" : d.rep].filter(Boolean).join("، ")}</p></div>
          <div className="min-w-0 flex-[1.3_1_200px]"><p className={`text-[14.5px] font-medium leading-6 ${done ? "text-[var(--ink-soft)]" : TONE[k.tone]}`}>{d.why}</p><p className="text-[13.5px] leading-5 text-[var(--ink-soft)]">{done ? "أُرسلت المهمة" : `الخطوة: ${d.next}`}</p></div>
          {done ? <Link href="/tasks?view=full" className={`${pill} relative z-[1] min-w-[112px] bg-[var(--surface-2)] text-[var(--ink)]`}>افتح المهام</Link>
            : <button type="button" aria-label={`${k.act}: ${d.name}`} onClick={() => onAssign({ key, title: `${k.task}: ${d.name}`, repId: known ? d.rep_id! : "", from: known ? "مقترح لأنه المرتبط بهذا الطبيب أو آخر من زاره." : "لا مندوب مرتبط بهذا الطبيب. اختر من يتولاه.", doctorId: d.id, note: `${d.why}. ${d.next}.` })} className={`${pill} relative z-[1] min-w-[112px] ${SOFTBTN}`}>{k.act}</button>}
        </li>; })}</ul>}
      {list.length > FIRST && <button type="button" onClick={() => setN(x => x >= list.length ? FIRST : x + MORE)} className="es-btn-soft mt-2 w-full">{n >= list.length ? "اعرض أقل" : `اعرض المزيد (${list.length - n})`}</button>}
    </>}
  </section>;
}
