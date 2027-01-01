"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { weekStartOf } from "@/lib/plan-week-core";
import type { Need } from "@/lib/dash-health";
import { DOCTOR_KINDS, type DoctorKind } from "@/lib/team-board-core";
import { homeSteps, type Step } from "@/lib/home-board-core";
import type { TreeData } from "@/lib/home-tree-core";
import type { Order } from "@/lib/orders-core";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import { FailBox } from "@/components/Sheet";
import { remindPlans } from "./DashParts";
import { HomeTree, START, type View } from "./HomeTree";
import { AssignSheet, aLateText, dayLine, reasonOf, Tick, type Assign, type Board, type Day, type Kinds, type Row } from "./team/TeamBoard";

/**
 * The home and «متابعة الفريق» in one screen: the month as a tree (./HomeTree, owner's request of 1 Jan 2027), what needs the
 * manager today, then the doctors and the orders. Choosing a rep in the tree turns the page to him: his day, his doctors and the
 * ways to act. «متابعة الفريق» keeps the full week item by item.
 */
export type HomeBoardProps = {
  board: Board; rows: Row[]; tree: TreeData | null; treeFailed: boolean; orders: Order[]; night: boolean; onNight: () => void; head: string;
  kinds: Kinds | null; kindsFailed: boolean; coverage: { visited: number; total: number; a: { visited: number; total: number } | null } | null;
  needs: Need[]; unnamed: number; onPlans: () => void; onSales: () => void; onReload: () => void; children?: React.ReactNode;
};

const panel = "es-glass rounded-[22px] p-4 sm:p-5";
const pill = "inline-flex min-h-11 items-center justify-center rounded-[14px] px-3.5 text-[14.5px] font-semibold", SOFTBTN = "bg-[var(--chip-ok)] text-[var(--chip-ok-ink)]";
const NEEDS = 4;

export function HomeBoard(p: HomeBoardProps) {
  const { board, rows, kinds } = p;
  const toast = useToast(); const undo = useUndo();
  const [view, setView] = useState<View>(START); const [all, setAll] = useState(false);
  const [kind, setKind] = useState<DoctorKind | "all">("all"); const [assign, setAssign] = useState<Assign | null>(null); const [sent, setSent] = useState<string[]>([]);
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState("");
  const docs = useRef<HTMLElement>(null), dayBox = useRef<HTMLElement>(null), top = useRef<HTMLDivElement>(null);
  useEffect(() => { void api<{ ids: string[] }>("/api/me/dash-snooze").then(r => { if (r.ok) setSnoozed(r.data.ids); }); }, [board.today]);

  // the rep chosen in the tree (in «الفريق» or «الزيارات»), on his own card or on anything under it
  const chosen = view.t === "team" || view.t === "visits" ? rows.find(r => r.rep_id === view.s.split("/")[0]) ?? null : null;

  const saveSnooze = (ids: string[]) => { setSnoozed(ids); void api("/api/me/dash-snooze", { method: "PUT", body: { ids } }); };
  const act = rows.filter(r => r.st.status === "act").map(r => ({ rep_id: r.rep_id, name: r.name, why: reasonOf(r) }));
  const allSteps = homeSteps({ needs: p.needs, act, stopped: kinds?.stopped.total ?? 0, lateA: kinds?.a.total ?? 0, unnamed: p.unnamed }), steps = allSteps.filter(s => !snoozed.includes(s.id));
  const later = allSteps.length - steps.length, listed = all ? steps : steps.slice(0, NEEDS);
  const show = useCallback((el: HTMLElement | null, block: ScrollLogicalPosition = "nearest") => requestAnimationFrame(() => el?.scrollIntoView({ block, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })), []);
  async function run(s: Step) {
    if (s.run === "rep") { setView(v => ({ ...v, t: "team", s: s.arg!, o: s.arg!, m: null, f: false })); show(top.current, "start"); return; }
    if (s.run === "kind") { setView(v => ({ ...v, s: "r" })); setKind(s.arg as DoctorKind); show(docs.current, "start"); return; }
    if (s.run === "plans") return p.onPlans();
    setBusy(s.id); await remindPlans(toast); setBusy(""); p.onReload();
  }
  const snooze = (s: Step) => { const prev = snoozed; saveSnooze([...snoozed, s.id]); undo({ text: "أُجّل لبقية اليوم", undo: () => saveSnooze(prev) }); };

  return <>
    <div ref={top} className="scroll-mt-4">{p.tree ? <HomeTree data={p.tree} orders={p.orders} view={view} onView={setView} night={p.night} onNight={p.onNight} head={p.head} onSales={p.onSales}
      onGuide={id => setAssign({ title: `توجيه: ${rows.find(r => r.rep_id === id)?.name ?? ""}`, repId: id })} onDay={() => show(dayBox.current, "start")} />
      : p.treeFailed ? <div className={`${panel} text-center`}><FailBox text="تعذر تحميل شجرة الشهر" /><button type="button" onClick={p.onReload} className="es-btn-accent mt-3">إعادة المحاولة</button></div>
      : <div className="h-[640px] animate-pulse rounded-[22px] es-glass" aria-busy="true" />}</div>

    <section aria-labelledby="need-h" className="mt-2">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2"><h2 id="need-h" className="text-[19px] font-semibold text-[var(--ink)]">مطلوب منك اليوم{steps.length ? ` (${steps.length})` : ""}</h2>
        {later > 0 && <button type="button" onClick={() => saveSnooze([])} className="es-btn-soft">إظهار المؤجّل ({later})</button>}</div>
      {!steps.length ? <p className={`${panel} text-[15px] text-[var(--ink-soft)]`}>لا شيء ينتظرك الآن.</p> : <div className="ht-need">{listed.map(s => <div key={s.id} className="ht-do ht-gl"><b>{s.title}</b><p className="line-clamp-2">{s.sub}</p>
        <div>{s.run ? <button type="button" disabled={!!busy} onClick={() => void run(s)} className="es-cover cta">{busy === s.id ? "جارٍ الإرسال…" : s.run === "rep" ? "أرني في الشجرة" : s.cta}</button> : <Link href={s.href || "/work"} className="es-cover cta">{s.cta}</Link>}
          {s.snooze && <button type="button" onClick={() => snooze(s)} aria-label={`لاحقًا: ${s.title}`} className="later">لاحقًا</button>}</div></div>)}</div>}
      {steps.length > NEEDS && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="es-btn-soft mt-3 w-full">{all ? "اعرض أقل" : `اعرض الباقي (${steps.length - NEEDS})`}</button>}
    </section>

    {chosen && <RepDay key={chosen.rep_id} box={dayBox} r={chosen} today={board.today} onAssign={setAssign} onBack={() => setView(v => ({ ...v, s: "r" }))} />}

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <Doctors box={docs} kinds={kinds} failed={p.kindsFailed} rep={chosen} rows={rows} kind={kind} setKind={setKind} coverage={p.coverage} sent={sent} onAssign={setAssign} />
      {p.children}
    </div>

    {assign && <AssignSheet a={assign} reps={rows} today={board.today} onClose={() => setAssign(null)} onDone={id => {
      if (assign.key) setSent(x => [...x, assign.key!]);
      // guidance sent to a rep who needed it: his step is done for today
      const step = allSteps.find(x => x.run === "rep" && x.arg === id);
      if (!assign.key && step && !snoozed.includes(step.id)) saveSnooze([...snoozed, step.id]);
      setAssign(null); toast(`أُرسلت المهمة إلى ${rows.find(r => r.rep_id === id)?.name ?? "المندوب"}`, "success"); }} />}
  </>;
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
