"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { L, num, short } from "@/lib/fmt";
import { useToast } from "@/components/Toast";
import Sheet, { Field, FailBox, fieldCls, btnPrimary, btnSoft } from "@/components/Sheet";
import { monthNeed, monthWork, teamLine } from "@/lib/home-core";
import { nextWorkDay } from "@/lib/doctor-priority";
import { weekStartOf } from "@/lib/plan-week-core";
import { FATE_AR, type Fate } from "@/lib/commitment-core";
import { DOCTOR_KINDS, STATUS_AR, repStatus, worstFirst, type ActionDoctor, type DoctorKind, type Status } from "@/lib/team-board-core";
import type { ProductSales, TeamSales } from "../HomeTop";
import DistributorCard from "./DistributorCard";

/**
 * «متابعة الفريق»: the company's month against its target, then every rep on one line (his week's plan item by item, the
 * visits outside it, his late class-A doctors, his sales and one state), then the doctors that need a move. A rep opens his
 * day in a sheet; every action is a task to a rep. Design approved by the owner, 30 Dec 2026.
 */
export type RepRow = { rep_id: string; name: string; state: string; startedAt: string | null; lastAt: string | null; sinceMin: number | null; openCheckins: number;
  planned: number; done: number; due: number; outside: number; missed: number; unable: number; ticks: Fate[]; days: Array<{ day: string; fates: Fate[] }>; aLate: number; planEdits: number };
export type Board = { today: string; week: { from: string; to: string }; reps: RepRow[] };
export type Kinds = Record<DoctorKind, { total: number; rows: ActionDoctor[] }>;
type DayRow = { doctor_id: string; doctor: string; fate: Fate | "outside"; label: string; result: string };
export type Day = { rows: DayRow[]; areas: string[]; products: string[]; startedAt: string | null; lastAt: string | null; openCheckins: number; redFlags: number };
/** `from`: why this rep is offered, shown under the select; an empty repId asks the manager to choose. `key`: the home's own line, marked as sent afterwards. */
export type Assign = { title: string; repId: string; doctorId?: string; note?: string; from?: string; key?: string };
export type Row = RepRow & { st: ReturnType<typeof repStatus>; sold: number | null; target: number | null; salesPct: number | null; due_amount: number | null; products: string[] };

const card = "rounded-[24px] bg-[var(--surface)]";
const hm12 = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`; };
const k = (n: number | null) => n === null ? "—" : short(n).replace("K", " ألف").replace("M", " مليون");

/** One planned visit (or one visit outside the plan) as a mark: its colour and its shape both say what became of it. */
const TICK: Record<Fate | "outside", React.CSSProperties> = {
  on_day: { background: "var(--accent-strong)" },
  early: { background: "var(--color-brand-300)" },
  late: { background: "var(--gold)" },
  unable: { background: "var(--navy)", height: 12 },
  missed: { border: "3px solid var(--danger)", background: "var(--color-danger-50)" },
  open: { border: "2px dashed var(--muted)" },
  outside: { border: "3px solid var(--navy)", borderRadius: "50%", height: 14, width: 14, marginBottom: 5 },
};
const LEGEND: Array<[Fate | "outside", string]> = [["on_day", "في موعدها"], ["early", "مبكرة"], ["late", "معوّضة بعد موعدها"], ["unable", "متعذرة بسبب موثق"], ["missed", "فائتة"], ["open", "لم يحن موعدها"], ["outside", "زيارة خارج الخطة"]];
export const Tick = ({ f }: { f: Fate | "outside" }) => <span aria-hidden="true" className="inline-block shrink-0 rounded-[5px]" style={{ boxSizing: "border-box", width: 16, height: 24, ...TICK[f] }} />;

function Ticks({ r }: { r: RepRow }) {
  if (!r.planned && !r.outside) return <span className="text-[14px] text-[var(--muted)]">لا خطة مرسلة لهذا الأسبوع</span>;
  const count = (f: Fate) => r.ticks.filter(x => x === f).length;
  const label = [...(["on_day", "early", "late", "unable", "missed", "open"] as Fate[]).filter(count).map(f => `${count(f)} ${FATE_AR[f]}`), r.outside ? `${r.outside} خارج الخطة` : ""].filter(Boolean).join("، ");
  return <div role="img" aria-label={label} title={label} className="flex flex-wrap items-end gap-x-1 gap-y-1.5">
    {r.ticks.map((f, i) => <Tick key={i} f={f} />)}
    {r.outside > 0 && <span className="w-1.5" />}
    {Array.from({ length: Math.min(r.outside, 12) }, (_, i) => <Tick key={`o${i}`} f="outside" />)}
  </div>;
}

const STATUS_CLS: Record<Status, string> = { ok: "bg-[var(--accent-soft)] text-[var(--accent-ink)]", follow: "bg-[var(--gold-soft)] text-[#5c4618]", act: "bg-[var(--danger)] text-white font-semibold" };
const Chip = ({ s }: { s: Status }) => <span className={`inline-flex items-center whitespace-nowrap rounded-full px-3 py-1.5 text-[14px] font-medium ${STATUS_CLS[s]}`}>{STATUS_AR[s]}</span>;

function Bar({ pct, mark, color, thick = false }: { pct: number | null; mark?: number | null; color: string; thick?: boolean }) {
  return <div className={`relative rounded-full bg-[var(--surface-3)] ${thick ? "h-3" : "h-2"}`}>
    <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: color }} />
    {mark !== null && mark !== undefined && <span aria-hidden="true" className="absolute -top-1 h-5 w-[3px] bg-[var(--navy)]" style={{ right: `${Math.min(100, mark)}%` }} />}
  </div>;
}
const paceColor = (sold: number | null, due: number | null) => sold === null || !due ? "var(--muted)" : sold / due >= .8 ? "var(--accent-strong)" : sold / due >= .5 ? "var(--gold)" : "var(--danger)";

export function dayLine(r: RepRow) {
  if (!r.startedAt) return { text: r.state === "off" ? "خارج الدوام اليوم" : "لم يبدأ يومه بعد", bad: r.state === "idle" };
  const idle = r.state === "paused" && r.sinceMin !== null;
  return { text: `بدأ ${hm12(r.startedAt)}، ${idle ? `بلا نشاط منذ ${Math.round(r.sinceMin! / 60)} ساعات` : `آخر نشاط ${hm12(r.lastAt)}`}`, bad: idle };
}

/** Every rep with his sales and his state, the worst first: the rows of this page and of the home. */
export function boardRows(b: Board, team: TeamSales | null): Row[] {
  return b.reps.map(r => {
    const s = team?.reps.find(x => x.rep_id === r.rep_id), sold = s?.sales.amount ?? null, due = s?.target_to_date.amount ?? null, target = s?.target.amount ?? null;
    const st = repStatus({ done: r.done, due: r.due, sales: s ? sold ?? 0 : null, salesDue: due, dayOfMonth: Number(b.today.slice(8, 10)) });
    return { ...r, st, sold, target, salesPct: sold !== null && target ? Math.round(sold / target * 100) : null, due_amount: due, products: s?.products ?? [] };
  }).sort((x, y) => worstFirst(x.st.status, y.st.status) || x.name.localeCompare(y.name, "ar"));
}

export default function TeamBoard() {
  const toast = useToast();
  const [b, setB] = useState<Board | null>(null); const [err, setErr] = useState(false);
  const [team, setTeam] = useState<TeamSales | null>(null); const [prods, setProds] = useState<ProductSales | null>(null); const [salesErr, setSalesErr] = useState(false);
  const [kinds, setKinds] = useState<Kinds | null>(null); const [kindsErr, setKindsErr] = useState(false); const [kind, setKind] = useState<DoctorKind | null>(null); const [moreBusy, setMoreBusy] = useState(false);
  const [open, setOpen] = useState<Row | null>(null); const [assign, setAssign] = useState<Assign | null>(null);
  // «عرض الكل» keeps its choice through the two-minute refresh
  const allRef = useRef(false);
  const load = useCallback(async () => {
    void api<{ kinds: Kinds }>(`/api/admin/team-board?part=doctors${allRef.current ? "&all=1" : ""}`).then(r => { if (r.ok) setKinds(r.data.kinds); setKindsErr(!r.ok); setMoreBusy(false); });
    const a = await api<Board>("/api/admin/team-board");
    if (a.ok) setB(a.data); setErr(!a.ok);
    if (!a.ok) return;
    const month = a.data.today.slice(0, 7);
    const [t, p] = await Promise.all([api<TeamSales>(`/api/sales?view=team&month=${month}`), api<ProductSales>(`/api/sales?view=products&month=${month}`)]);
    if (t.ok) setTeam(t.data); if (p.ok) setProds(p.data); setSalesErr(!t.ok);
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120000); return () => clearInterval(t); }, [load]);

  const rows = useMemo<Row[]>(() => !b ? [] : boardRows(b, team), [b, team]);

  if (err && !b) return <div className={`${card} mt-4 p-8 text-center`}><div className="font-semibold">تعذر تحميل متابعة الفريق</div><button type="button" onClick={() => void load()} className="es-btn-accent mt-3">إعادة المحاولة</button></div>;
  if (!b) return <div className="mt-4 space-y-4" aria-busy="true"><div className="h-48 animate-pulse rounded-[24px] bg-[var(--surface)]" /><div className="h-72 animate-pulse rounded-[24px] bg-[var(--surface)]" /></div>;

  const month = b.today.slice(0, 7), work = monthWork(month, b.today), line = team ? teamLine(team.total, team.reps) : null;
  const need = line ? monthNeed(line, work.left) : null, dueAmt = team?.total.due.amount ?? null;
  const act = rows.filter(r => r.st.status === "act"), follow = rows.filter(r => r.st.status === "follow"), first = act[0] ?? follow[0];
  const dateLabel = new Date(`${b.today}T12:00:00`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long" });
  const shown = kind ?? DOCTOR_KINDS.find(x => kinds?.[x.key].total)?.key ?? "a", list = kinds?.[shown];
  const kindOf = DOCTOR_KINDS.find(x => x.key === shown)!;
  const repName = (id: string | null) => rows.find(r => r.rep_id === id)?.name ?? null;

  return <div className="flex flex-col gap-4 pb-24 lg:pb-6">
    <p className="text-[14px] text-[var(--ink-soft)] sm:text-[15px]">{dateLabel}. الخطة محسوبة من بداية الأسبوع حتى اليوم، والمبيعات من فواتير دفترة لمنتجات كل مندوب.</p>
    {err && <p role="status" className="text-[13px] text-[var(--warn)]">تعذر التحديث، والمعروض آخر ما حُمّل.</p>}

    <section aria-labelledby="co-h" className={`${card} flex flex-col gap-4 p-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="co-h" className="font-[family-name:var(--font-display)] text-[19px] font-semibold">الشركة كلها هذا الشهر</h2>
        <Link href="/sales" className="text-[14px] font-medium text-[var(--accent-text)] underline-offset-4 hover:underline">تفاصيل المبيعات</Link>
      </div>
      {salesErr && !line ? <FailBox text="تعذر تحميل المبيعات" /> : !line ? <div className="h-28 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : !line.target ? <p className="text-[15px] text-[var(--ink-soft)]">لا هدف مسجل لهذا الشهر. المبيعات حتى الآن {num(line.sold)} ريال. <Link href="/sales" className="font-medium text-[var(--accent-text)] underline">سجّل الأهداف</Link></p> : <>
        <div>
          <p className="mb-2.5 font-[family-name:var(--font-display)] text-[30px] font-semibold leading-tight sm:text-[34px]">{k(line.sold)} <span className="font-[family-name:var(--font-plex)] text-[15px] font-normal text-[var(--ink-soft)] sm:text-[17px]">من هدف {k(line.target)} ريال، أي {line.pct}%</span></p>
          <div role="img" aria-label={`المبيعات ${line.pct}% من الهدف، والمتوقع حتى اليوم ${line.due}%`}><Bar thick pct={line.pct} mark={line.due} color={paceColor(line.sold, dueAmt)} /></div>
          {dueAmt !== null && line.due !== null && <p className="mt-2 text-[14px] text-[var(--ink-soft)]">الخط الكحلي هو المفروض نكون عنده اليوم ({line.due}%). {line.sold >= dueAmt ? `الشركة سابقة موعدها بـ ${k(line.sold - dueAmt)} ريال.` : `الشركة متأخرة ${k(dueAmt - line.sold)} ريال عن موعدها.`}</p>}
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[var(--border)] pt-4 lg:grid-cols-4">
          <Fact label="المتوقع حتى اليوم" value={k(dueAmt)} note={line.due !== null ? `${line.due}% من الهدف` : ""} />
          <Fact label="نهاية الشهر بالوتيرة الحالية" value={k(line.projected)} note={line.projectedPct !== null ? `${line.projectedPct}% من الهدف` : ""} />
          <Fact label="الباقي على الهدف" value={k(need!.remaining)} note={work.left === 0 ? "انتهت أيام العمل" : work.left === 1 ? "يوم عمل واحد باقٍ" : work.left === 2 ? "يوما عمل باقيان" : `${work.left} ${work.left <= 10 ? "أيام عمل باقية" : "يوم عمل باقٍ"}`} />
          <Fact label="المطلوب كل يوم عمل" value={k(need!.perDay)} note={work.passed ? `المتوسط الحالي ${k(Math.round(line.sold / work.passed))}` : ""} />
        </dl>
        {!!prods?.products.length && <div className="border-t border-[var(--border)] pt-4">
          <h3 className="mb-2.5 text-[16px] font-semibold">حسب المنتج</h3>
          <div className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {prods.products.filter(p => (p.target.amount ?? 0) > 0 || (p.sales.amount ?? 0) > 0).map(p => { const t = p.target.amount ?? 0, s = p.sales.amount ?? 0, pc = t ? Math.round(s / t * 100) : null;
              return <div key={p.id}><div className="flex justify-between gap-2 text-[14px]"><span className="font-medium" dir="auto">{p.name}</span><span className="text-[var(--ink-soft)]">{t ? `${k(s)} من ${k(t)}` : `${k(s)} بلا هدف`}</span></div>
                <div role="img" aria-label={pc === null ? "بلا هدف" : `${pc}%`} className="mt-1.5"><Bar pct={pc} color={paceColor(s, p.target_to_date.amount)} /></div></div>; })}
          </div>
        </div>}
      </>}
    </section>

    {rows.length > 0 && <section className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-[var(--navy)] px-5 py-4 text-white">
      <div className="min-w-0 flex-[1_1_320px]">
        <h2 className="text-[17px] font-semibold leading-7 sm:text-[19px]">{headline(act.length, follow.length)}</h2>
        {first && <p className="text-[14px] leading-6 text-white/85 sm:text-[15px]">{first.name}: {reasonOf(first)}</p>}
      </div>
      {first && <button type="button" onClick={() => setOpen(first)} className="es-btn-accent !rounded-full">افتح {first.name}</button>}
    </section>}

    <section aria-labelledby="reps-h" className={`${card} p-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="reps-h" className="font-[family-name:var(--font-display)] text-[19px] font-semibold">المناديب</h2>
        <p className="text-[14px] text-[var(--ink-soft)]">الحالة تجمع الالتزام بالخطة والمبيعات. اضغط على المندوب لفتح يومه.</p>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 py-3 text-[13.5px] text-[var(--ink-soft)]">{LEGEND.map(([f, t]) => <li key={f} className="inline-flex items-end gap-1.5"><Tick f={f} /><span>{t}</span></li>)}</ul>
      {!rows.length ? <p className="py-6 text-center text-[15px] text-[var(--ink-soft)]">لا مناديب نشطين.</p> : <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[940px] border-separate border-spacing-0 text-[15px]">
            <thead><tr className="text-[13.5px] text-[var(--ink-soft)]">
              {[["المندوب", "text-right w-[18%]"], ["خطة الأسبوع بندًا بندًا", "text-right w-[30%]"], ["المخطط", "text-center"], ["المنفذ", "text-center"], ["خارج الخطة", "text-center"], ["أطباء A متأخرون", "text-center"], ["مبيعات الشهر من الهدف", "text-right w-[16%]"], ["الحالة", "text-right"]]
                .map(([h, c]) => <th key={h} scope="col" className={`border-b border-[var(--border)] px-2 py-2.5 font-medium ${c}`}>{h}</th>)}
            </tr></thead>
            <tbody>{rows.map(r => { const d = dayLine(r), red = r.st.status === "act", td = `border-b border-[var(--border)] px-2 py-4 ${red ? "bg-[var(--color-danger-50)]" : ""}`, n = `${td} text-center text-[18px] font-medium`;
              return <tr key={r.rep_id}>
                <th scope="row" className={`${td} text-right font-normal`}><button type="button" onClick={() => setOpen(r)} className="group block w-full text-right"><span className="block text-[17px] font-semibold group-hover:underline">{r.name}</span><span className={`block text-[13.5px] ${d.bad ? "text-[var(--danger)]" : "text-[var(--ink-soft)]"}`}>{d.text}</span></button></th>
                <td className={td}><Ticks r={r} /></td>
                <td className={n}>{r.planned}</td>
                <td className={`${n} !font-semibold ${red && r.st.because !== "sales" ? "text-[var(--danger)]" : ""}`}>{r.done}</td>
                <td className={n}>{r.outside}</td>
                <td className={n}>{r.aLate}</td>
                <td className={td}><Sales r={r} /></td>
                <td className={td}><Chip s={r.st.status} /></td>
              </tr>; })}</tbody>
          </table>
        </div>
        <ul className="flex flex-col gap-3 md:hidden">{rows.map(r => { const d = dayLine(r);
          return <li key={r.rep_id}><button type="button" onClick={() => setOpen(r)} className={`flex w-full flex-col gap-2.5 rounded-[20px] p-4 text-right ${r.st.status === "act" ? "bg-[var(--color-danger-50)] ring-1 ring-[var(--color-danger-300)]" : "bg-[var(--surface-2)]"}`}>
            <span className="flex items-center justify-between gap-2"><span className="text-[17px] font-semibold">{r.name}</span><Chip s={r.st.status} /></span>
            <span className={`text-[13.5px] ${d.bad ? "text-[var(--danger)]" : "text-[var(--ink-soft)]"}`}>{d.text}</span>
            <Ticks r={r} />
            <span className="text-[13.5px] text-[var(--ink-soft)]">{r.planned} مخططة، {r.done} منفذة، {r.outside} خارج الخطة{r.aLate ? `، ${aLateText(r.aLate)}` : ""}</span>
            <Sales r={r} />
          </button></li>; })}</ul>
      </>}
    </section>

    <DistributorCard onChange={() => void load()} />

    <section aria-labelledby="docs-h" className={`${card} p-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="docs-h" className="font-[family-name:var(--font-display)] text-[19px] font-semibold">أطباء يحتاجون تحركًا</h2>
        {kinds && <p className="text-[14px] text-[var(--ink-soft)]">{DOCTOR_KINDS.reduce((s, x) => s + kinds[x.key].total, 0)} حالة. اختر نوع الحالة.</p>}
      </div>
      {kindsErr && !kinds ? <div className="mt-3"><FailBox text="تعذر تحميل الأطباء" /></div> : !kinds ? <div className="mt-3 h-32 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : <>
        <div className="flex flex-wrap gap-2 py-3.5">{DOCTOR_KINDS.map(x => { const on = x.key === shown, ink = x.tone === "red" ? "text-[var(--danger)]" : x.tone === "teal" ? "text-[var(--accent-text)]" : "text-[#5c4618]";
          return <button key={x.key} type="button" aria-pressed={on} onClick={() => setKind(x.key)} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-[14.5px] font-medium ${on ? "border-[var(--navy)] bg-[var(--navy)] text-white" : `border-[var(--border-strong)] bg-[var(--field)] ${ink}`}`}>{x.label}<b className="font-semibold">{kinds[x.key].total}</b></button>; })}</div>
        {!list?.rows.length ? <p className="border-t border-[var(--border)] py-6 text-center text-[15px] text-[var(--ink-soft)]">لا حالات من هذا النوع الآن.</p> : <ul>{list.rows.map(d =>
          <li key={`${d.id}${d.product ?? ""}`} className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-[var(--border)] py-4">
            <div className="min-w-0 flex-[2_1_240px]"><Link href={`/doctors/${d.id}`} className="text-[17px] font-semibold hover:underline">{d.name}</Link><p className="text-[14px] text-[var(--ink-soft)]">{d.where}</p></div>
            <div className="min-w-0 flex-[2_1_240px]"><p className={`text-[15px] font-medium ${kindOf.tone === "teal" ? "text-[var(--accent-text)]" : "text-[var(--danger)]"}`}>{d.why}</p><p className="text-[14px] text-[var(--ink-soft)]" dir="auto">{d.last}</p></div>
            <div className="min-w-0 flex-[1_1_180px]"><p className="text-[13.5px] text-[var(--ink-soft)]">الخطوة القادمة</p><p className="text-[15px] font-medium">{d.next}</p></div>
            <button type="button" onClick={() => setAssign({ title: `${kindOf.task}: ${d.name}`, repId: repName(d.rep_id) ? d.rep_id! : "", from: repName(d.rep_id) ? "مقترح لأنه المرتبط بهذا الطبيب أو آخر من زاره." : "لا مندوب مرتبط بهذا الطبيب. اختر من يتولاه.", doctorId: d.id, note: `${d.why}. ${d.next}.` })}
              className="min-h-11 rounded-full border border-[var(--navy)] bg-[var(--field)] px-4 text-[14.5px] font-semibold text-[var(--navy)]">{kindOf.act}</button>
          </li>)}
          {list.total > list.rows.length && <li className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-3 text-[14px] text-[var(--ink-soft)]"><span>المعروض {list.rows.length} من {list.total} حالة.</span>
            <button type="button" disabled={moreBusy} onClick={() => { allRef.current = true; setMoreBusy(true); void load(); }} className="min-h-11 rounded-full border border-[var(--border-strong)] bg-[var(--field)] px-4 text-[14.5px] font-semibold text-[var(--ink)] disabled:opacity-60">{moreBusy ? "جارٍ التحميل…" : `اعرض الكل (${list.total})`}</button></li>}
        </ul>}
      </>}
    </section>

    {open && <RepSheet r={open} today={b.today} onClose={() => setOpen(null)} onAssign={a => { setOpen(null); setAssign(a); }} />}
    {assign && <AssignSheet a={assign} reps={rows} today={b.today} onClose={() => setAssign(null)} onDone={() => { setAssign(null); toast("أُرسلت المهمة للمندوب", "success"); }} />}
  </div>;
}

const Fact = ({ label, value, note }: { label: string; value: string; note: string }) => <div><dt className="text-[13.5px] text-[var(--ink-soft)]">{label}</dt><dd className="text-[19px] font-semibold">{value}</dd>{note && <dd className="text-[13px] text-[var(--ink-soft)]">{note}</dd>}</div>;

function Sales({ r }: { r: Row }) {
  if (r.sold === null) return <span className="text-[14px] text-[var(--muted)]">—</span>;
  if (!r.target) return <span className="text-[14px] text-[var(--ink-soft)]">{k(r.sold)} بلا هدف</span>;
  const weak = r.st.salesPct !== null && r.st.salesPct < 80;
  return <span className="block">
    <span className="block text-[16px] font-semibold">{r.salesPct}% <span className="text-[13px] font-normal text-[var(--ink-soft)]">{k(r.sold)} من {k(r.target)}</span></span>
    <span role="img" aria-label={`${r.salesPct}% من الهدف`} className="mt-1.5 block"><Bar pct={r.salesPct} color={weak ? (r.st.salesPct! < 50 ? "var(--danger)" : "var(--gold)") : "var(--accent-strong)"} /></span>
    {r.st.busyButWeak && <span className="mt-1 block text-[13px] font-medium text-[var(--danger)]">زيارات كثيرة ومبيعات ضعيفة</span>}
  </span>;
}

const plural = (n: number, one: string, two: string, few: string) => n === 1 ? one : n === 2 ? two : `${n} ${few}`;
export const aLateText = (n: number) => n === 1 ? "طبيب A واحد متأخر" : n === 2 ? "طبيبان A متأخران" : n <= 10 ? `${n} أطباء A متأخرون` : `${n} طبيبًا A متأخرًا`;
function headline(act: number, follow: number) {
  if (!act && !follow) return "كل المناديب منتظمون اليوم";
  const a = act ? `${plural(act, "مندوب واحد يحتاج", "مندوبان يحتاجان", "مناديب يحتاجون")} تدخلك الآن` : "";
  const f = follow ? `${plural(follow, "مندوب واحد يحتاج", "اثنان يحتاجان", "يحتاجون")} متابعة` : "";
  return a && f ? `${a}، و${f.replace("مندوب واحد", "آخر")}` : a || f;
}
export function reasonOf(r: Row) {
  const parts = [r.due ? `نفّذ ${r.done} من ${r.due} مستحقة في خطته` : "", r.outside ? `${r.outside} خارج الخطة` : "", r.aLate ? aLateText(r.aLate) : "", r.st.salesPct !== null && r.st.salesPct < 80 ? `مبيعاته ${r.st.salesPct}% من المفروض حتى اليوم` : ""].filter(Boolean);
  return parts.length ? `${parts.join("، ")}.` : STATUS_AR[r.st.status];
}

function RepSheet({ r, today, onClose, onAssign }: { r: Row; today: string; onClose: () => void; onAssign: (a: Assign) => void }) {
  const [d, setD] = useState<Day | null>(null); const [fail, setFail] = useState("");
  useEffect(() => { void api<Day>(`/api/admin/team-board?repId=${r.rep_id}`).then(x => x.ok ? setD(x.data) : setFail(x.error)); }, [r.rep_id]);
  const box = "rounded-2xl bg-[var(--field)] px-3.5 py-3";
  const line = dayLine(r);
  return <Sheet wide title={`${r.name}، ${STATUS_AR[r.st.status]}`} onClose={onClose} footer={<>
    <button type="button" className={`${btnPrimary} flex-1`} onClick={() => onAssign({ title: `توجيه: ${r.name}`, repId: r.rep_id })}>أرسل توجيهًا</button>
    <button type="button" className={`${btnSoft} flex-1`} onClick={() => onAssign({ title: `متابعة مطلوبة من ${r.name}`, repId: r.rep_id })}>اطلب متابعة</button>
    <Link href={`/plans?repId=${r.rep_id}&start=${weekStartOf(today)}`} className={`${btnSoft} flex-1 text-center`}>{r.planEdits ? `راجع تعديل خطته (${r.planEdits})` : "افتح خطته"}</Link>
  </>}>
    <div className="flex flex-col gap-3.5">
      {r.products.length > 0 && <p className="text-[14.5px] text-[var(--ink-soft)]" dir="auto">{r.products.join("، ")}</p>}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={box}><p className="text-[13.5px] text-[var(--ink-soft)]">يومه</p><p className={`text-[15.5px] font-semibold ${line.bad ? "text-[var(--danger)]" : ""}`}>{line.text}</p></div>
        <div className={box}><p className="text-[13.5px] text-[var(--ink-soft)]">مبيعات الشهر من الهدف</p><p className="text-[15.5px] font-semibold">{r.target ? `${k(r.sold)} من ${k(r.target)} (${r.salesPct}%)` : r.sold !== null ? `${k(r.sold)} بلا هدف` : "—"}</p></div>
        <div className={box}><p className="text-[13.5px] text-[var(--ink-soft)]">مناطق اليوم</p><p className="text-[15.5px] font-semibold">{d ? d.areas.join("، ") || "لا زيارات بعد" : "…"}</p></div>
        <div className={box}><p className="text-[13.5px] text-[var(--ink-soft)]">المنتجات المعروضة اليوم</p><p className="text-[15.5px] font-semibold" dir="auto">{d ? d.products.join("، ") || "لم يعرض منتجًا" : "…"}</p></div>
      </div>
      {d && (d.openCheckins > 0 || d.redFlags > 0) && <p className="rounded-2xl bg-[var(--color-danger-100)] px-3.5 py-3 text-[14.5px] font-medium text-[var(--color-danger-800)]">
        {[d.openCheckins ? `${d.openCheckins} حضور مسجل بلا زيارة مكتملة` : "", d.redFlags ? `${d.redFlags} زيارة تحتاج مراجعة` : ""].filter(Boolean).join("، ")}. <Link href={`/visits?tab=visits&repId=${r.rep_id}`} className="underline">افتح زياراته</Link></p>}
      <div>
        <h3 className="mb-1 text-[16px] font-semibold">زيارات اليوم: المخطط والمنفذ</h3>
        {fail ? <FailBox text={fail} /> : !d ? <div className="h-24 animate-pulse rounded-2xl bg-[var(--surface-2)]" /> : !d.rows.length ? <p className="py-3 text-[15px] text-[var(--ink-soft)]">لا زيارات مخططة ولا منفذة اليوم ({today.slice(8)}/{today.slice(5, 7)}).</p> :
          <ul>{d.rows.map((v, i) => <li key={i} className="flex items-center gap-3 border-t border-[var(--border)] py-3">
            <span className="flex items-end"><Tick f={v.fate} /></span>
            <span className="min-w-0 flex-1"><Link href={`/doctors/${v.doctor_id}`} className="block text-[15.5px] font-medium hover:underline">{v.doctor}</Link>{v.result && <span className="block text-[13.5px] text-[var(--ink-soft)]" dir="auto">{v.result}</span>}</span>
            <span className="shrink-0 text-[13.5px] font-medium">{v.label}</span>
          </li>)}</ul>}
      </div>
    </div>
  </Sheet>;
}

const dayAr = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** Every action of the page is one task to one rep (POST /api/tasks): he gets it in his tasks and as a notice. */
export function AssignSheet({ a, reps, today, onClose, onDone }: { a: Assign; reps: Row[]; today: string; onClose: () => void; onDone: (repId: string) => void }) {
  const [title, setTitle] = useState(a.title); const [rep, setRep] = useState(a.repId); const [note, setNote] = useState(a.note ?? ""); const [due, setDue] = useState(nextWorkDay(today));
  const [busy, setBusy] = useState(false); const [fail, setFail] = useState("");
  async function send() {
    setBusy(true); setFail("");
    const r = await api("/api/tasks", { body: { title: title.trim(), description: note.trim(), assigned_ids: [rep], due_date: due, doctor_id: a.doctorId ?? "", priority: "high" } });
    setBusy(false);
    if (r.ok) onDone(rep); else setFail(r.error);
  }
  return <Sheet title="مهمة للمندوب" onClose={onClose} footer={<><button type="button" className={`${btnPrimary} flex-1`} disabled={busy || title.trim().length < 3 || !rep} onClick={() => void send()}>{busy ? "جارٍ الإرسال…" : "أرسل المهمة"}</button><button type="button" className={btnSoft} onClick={onClose}>إلغاء</button></>}>
    <div className="flex flex-col gap-3.5">
      {fail && <FailBox text={fail} />}
      <Field label="المطلوب"><input className={fieldCls} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} /></Field>
      <Field label="المندوب"><select className={fieldCls} value={rep} aria-invalid={!rep} onChange={e => setRep(e.target.value)}><option value="" disabled>اختر المندوب</option>{reps.map(x => <option key={x.rep_id} value={x.rep_id}>{x.name}</option>)}</select>
        {a.from && rep === a.repId && <p className="mt-1.5 text-[13.5px] text-[var(--ink-soft)]">{a.from}</p>}</Field>
      <Field label="الموعد"><input type="date" className={fieldCls} value={due} min={today} onChange={e => setDue(e.target.value)} /></Field>
      <Field label="ملاحظة للمندوب"><textarea className={`${fieldCls} min-h-24`} value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></Field>
      <p role="status" className="rounded-2xl bg-[var(--field)] px-3.5 py-3 text-[14.5px] font-medium">{rep ? `تُرسل إلى ${reps.find(x => x.rep_id === rep)?.name ?? ""}، وموعدها ${dayAr(due)}.` : "اختر المندوب أولًا لتُرسل المهمة."}</p>
    </div>
  </Sheet>;
}
