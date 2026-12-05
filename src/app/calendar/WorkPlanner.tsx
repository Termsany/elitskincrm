"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { riyadhDateTime, shiftCalendarEvent } from "@/lib/calendar-riyadh";
import { PLAN_STATUS } from "@/lib/plan-week-core";
import { L, riyadhToday } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import { FIELD, LABEL, TONE, Empty } from "@/components/ui";
import { KIND_META, PLAN_STATE, WEEK, addDays, buildItems, fmtDay, fmtTime, monthGridStart, weekday, weekStartOf, type Agenda, type Item, type Kind } from "./planner-utils";

type Opt = { id: string; name: string };
type Doc = { id: string; name: string; clinic_name: string | null; city: string | null; classification: string | null };
type View = "day" | "week" | "month";
type Mode = "phone" | "tablet" | "desktop";
type Collab = { id: string; requester_id: string; requester_name: string; target_user_id: string | null; target_name: string | null; title: string; body: string; starts_at: string; status: string };
type AddKind = "event" | "help";

function useMode(): Mode {
  const [m, setM] = useState<Mode>("desktop");
  useEffect(() => {
    const f = () => setM(window.innerWidth < 768 ? "phone" : window.innerWidth < 1500 ? "tablet" : "desktop");
    f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f);
  }, []);
  return m;
}

/**
 * The calendar: appointments, help requests, follow-ups and tasks, with the plan's visits shown read-only.
 * The weekly plan is built, moved and reviewed in /plans (one plan editor, one adherence).
 */
export default function WorkPlanner({ isAdmin, currentUserId, reps, doctors, initialDate = "" }: { isAdmin: boolean; currentUserId: string; reps: Opt[]; doctors: Doc[]; initialDate?: string }) {
  const toast = useToast();
  const mode = useMode();
  const today = riyadhToday();
  const [date, setDate] = useState(initialDate || today);
  const [view, setView] = useState<View>("week");
  const [userView, setUserView] = useState(false);
  const [repId, setRepId] = useState("");
  const [layers, setLayers] = useState<Record<Kind, boolean>>({ plan: true, visit: true, event: true, followup: true, task: true });
  const [data, setData] = useState<Agenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [sel, setSel] = useState<Item | null>(null);
  const [add, setAdd] = useState<{ kind: AddKind; date: string; doctorId?: string } | null>(null);
  const [collab, setCollab] = useState<Collab[]>([]);
  const [drag, setDrag] = useState<string | null>(null); // an appointment being moved to another day
  const [over, setOver] = useState<string | null>(null);
  const [tools, setTools] = useState(false);

  // default view per device (until the user picks one)
  useEffect(() => { if (!userView) setView(mode === "phone" ? "day" : "week"); }, [mode, userView]);
  const pickView = (v: View) => { setUserView(true); setView(v); };

  const range = useMemo(() => {
    if (view === "day") return { from: date, to: date };
    if (view === "month") { const s = monthGridStart(date); return { from: s, to: addDays(s, 41) }; }
    const s = weekStartOf(date); return { from: s, to: addDays(s, 6) };
  }, [date, view]);
  const effRep = isAdmin ? repId : "";

  useEffect(() => {
    const c = new AbortController(); setLoading(true);
    const q = new URLSearchParams({ from: range.from, to: range.to }); if (effRep) q.set("repId", effRep);
    fetch(`/api/agenda?${q}`, { signal: c.signal }).then(r => r.ok ? r.json() : Promise.reject()).then(setData)
      .catch(() => { if (!c.signal.aborted) toast("تعذر تحميل المخطط", "error"); }).finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [range.from, range.to, effRep, reload, toast]);
  useEffect(() => {
    fetch("/api/collaboration-requests").then(r => r.ok ? r.json() : null).then(j => j && setCollab((j.requests || []).filter((x: Collab) => x.status === "pending"))).catch(() => {});
  }, [reload]);

  const items = useMemo(() => data ? buildItems(data, layers) : [], [data, layers]);
  const byDay = useMemo(() => { const m: Record<string, Item[]> = {}; for (const i of items) (m[i.date] ||= []).push(i); return m; }, [items]);
  const refresh = useCallback(() => setReload(n => n + 1), []);

  // ── actions
  async function moveEvent(id: string, to: string) {
    const e = data?.events.find(x => x.id === id); if (!e) return;
    const s = shiftCalendarEvent(e.starts_at, e.ends_at, to);
    const r = await fetch(`/api/calendar/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
    const j = await r.json().catch(() => ({})); toast(r.ok ? "تم نقل الموعد" : j.error || "تعذر النقل", r.ok ? "success" : "error"); refresh(); setSel(null);
  }
  function onDrop(day: string) {
    setOver(null); if (drag) void moveEvent(drag, day);
    setDrag(null);
  }
  async function reviewCollab(id: string, status: "accepted" | "rejected") {
    const r = await fetch(`/api/collaboration-requests/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
    const j = await r.json().catch(() => ({})); toast(r.ok ? "تم" : j.error || "تعذر", r.ok ? "success" : "error"); refresh();
  }
  async function setEventStatus(id: string, status: string) {
    const r = await fetch(`/api/calendar/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
    toast(r.ok ? "تم التحديث" : "تعذر التحديث", r.ok ? "success" : "error"); refresh(); setSel(null);
  }

  const step = (n: number) => setDate(d => view === "day" ? addDays(d, n) : view === "month" ? `${addDays(`${d.slice(0, 7)}-15`, 30 * n).slice(0, 7)}-01` : addDays(d, 7 * n));
  const title = view === "day" ? fmtDay(date) : view === "month" ? new Intl.DateTimeFormat(L, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date.slice(0, 7)}-15T12:00:00Z`)) : `${fmtDay(range.from, { day: "numeric", month: "short" })} – ${fmtDay(range.to, { day: "numeric", month: "short" })}`;
  const views: Array<[View, string]> = mode === "phone" ? [["day", "يوم"], ["month", "شهر"]] : [["day", "يوم"], ["week", "أسبوع"], ["month", "شهر"]];
  const pendingCount = collab.filter(c => isAdmin || c.target_user_id === currentUserId).length;

  const side = <Sidebar {...{ isAdmin, currentUserId, date, setDate: (d: string) => { setDate(d); if (mode === "phone") setTools(false); }, byDay, layers, setLayers, items, collab, reviewCollab }} />;

  return (
    <div className="mt-4 space-y-3 pb-24 lg:pb-0">
      {/* Header */}
      <div className="es-card !p-3 sm:!p-4 flex flex-wrap items-center gap-2 sm:gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-1">
          <button onClick={() => step(-1)} className="es-iconbtn text-lg" aria-label="السابق"><Icon name="chevron-right" size={18} /></button>
          <button onClick={() => setDate(today)} className="es-btn-soft !min-h-10 !rounded-xl !px-3 !text-sm">اليوم</button>
          <button onClick={() => step(1)} className="es-iconbtn text-lg" aria-label="التالي"><Icon name="chevron-left" size={18} /></button>
        </div>
        <h1 className="es-card-title min-w-0 truncate">{title}</h1>
        <div className="es-tabs mr-auto">
          {views.map(([v, l]) => <button key={v} type="button" onClick={() => pickView(v)} aria-pressed={view === v} className={`es-tabpill !h-9 !px-3.5 !text-[13px] ${view === v ? "" : "!bg-[var(--surface-2)]"}`}>{l}</button>)}
        </div>
        {isAdmin && <select value={repId} onChange={e => setRepId(e.target.value)} className={`${FIELD} !h-10 !w-auto !rounded-xl !px-2.5 max-w-[11rem]`}><option value="">كل المناديب</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
        {mode !== "desktop" && <button onClick={() => setTools(true)} className="es-btn-soft relative !min-h-10 !rounded-xl !px-3 !text-sm">الأدوات{pendingCount > 0 && <span className="absolute -top-1.5 -left-1.5 h-5 min-w-5 px-1 rounded-full bg-[var(--danger)] text-[var(--surface)] text-[10px] grid place-items-center">{pendingCount}</span>}</button>}
        <button onClick={() => setAdd({ kind: "event", date: date < today ? today : date })} className="es-btn-accent hidden sm:inline-flex !min-h-10 !rounded-xl !px-4 !text-sm">+ موعد</button>
      </div>

      <Link href="/plans" className="flex items-center gap-2 rounded-2xl bg-[var(--surface)] px-4 py-2.5 text-sm transition hover:bg-[var(--surface-2)]">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_META.plan.dot}`} />
        <span className="min-w-0 flex-1 text-[var(--muted)]">{isAdmin ? "اعتماد الخطط وطلبات التعديل في" : "تعديل الزيارات وإرسال الخطة من"}</span>
        <b className="shrink-0 font-semibold text-[var(--accent-text)]">{isAdmin ? "خطط الفريق" : "خطتي"}</b>
      </Link>

      <div className={`grid gap-3 ${mode === "desktop" ? "grid-cols-[1fr_300px]" : ""}`}>
        <div className="min-w-0">
          {view === "day" || (mode === "phone" && view !== "month") ? <DayAgenda {...{ mode, isAdmin, date, setDate, items: byDay[date] || [], loading, onSelect: setSel, today, weekDays: Array.from({ length: 7 }, (_, i) => addDays(weekStartOf(date), i)), byDay, setAdd }} />
            : view === "week" ? <WeekBoard {...{ mode, isAdmin, from: range.from, byDay, today, onSelect: setSel, setDrag, over, setOver, onDrop, setAdd, loading }} />
            : <MonthGrid {...{ from: range.from, month: date.slice(0, 7), byDay, today, onDay: (d: string) => { setDate(d); pickView("day"); }, over, setOver, onDrop }} />}
        </div>
        {mode === "desktop" && <div className="space-y-3">{side}</div>}
      </div>

      {/* tablet/phone tools drawer */}
      {tools && mode !== "desktop" && <div className="fixed inset-0 z-40 bg-[color-mix(in_oklab,var(--ink)_60%,transparent)]" onClick={() => setTools(false)}>
        <div className="absolute top-0 bottom-0 right-0 w-[min(380px,92vw)] bg-[var(--surface-2)] p-3 overflow-y-auto space-y-3" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between"><div className="es-card-title">الأدوات</div><button onClick={() => setTools(false)} aria-label="إغلاق" className="es-iconbtn !bg-[var(--surface)]"><Icon name="x" size={18} /></button></div>
          {side}
        </div>
      </div>}

      {/* phone FAB */}
      {mode === "phone" && <button onClick={() => setAdd({ kind: "event", date: date < today ? today : date })} className="fixed left-4 bottom-[7.5rem] z-30 grid h-14 w-14 place-items-center rounded-full bg-[var(--accent)] text-3xl text-[var(--accent-ink)]" aria-label="إضافة موعد">+</button>}

      {sel && <Detail {...{ item: sel, mode, isAdmin, today, onClose: () => setSel(null), onMoveEvent: moveEvent, onEventStatus: setEventStatus }} />}
      {add && <AddDialog {...{ init: add, isAdmin, reps, repId: effRep, doctors, currentUserId, onClose: () => setAdd(null), onDone: () => { setAdd(null); refresh(); } }} />}
    </div>
  );
}

// ───────────────────────── item card ─────────────────────────
function Card({ i, compact, isAdmin, onClick, draggable, onDragStart }: { i: Item; compact?: boolean; isAdmin: boolean; onClick: () => void; draggable?: boolean; onDragStart?: () => void }) {
  const m = KIND_META[i.kind];
  let title = "", sub = "", badge: React.ReactNode = null, time = "";
  if (i.kind === "plan") { title = i.row.doctor_name; sub = [i.row.product_name, i.row.clinic_name].filter(Boolean).join(" · "); const s = PLAN_STATE[i.state]; badge = compact ? <span title={s.label} className={`mt-0.5 h-4 w-4 shrink-0 rounded-full grid place-items-center text-[9px] font-semibold ${s.cls}`}>{i.state === "done" ? <Icon name="check" size={10} /> : i.state === "missed" ? <Icon name="x" size={10} /> : i.state === "today" ? "!" : ""}</span> : <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${s.cls}`}>{s.label}</span>; }
  if (i.kind === "visit") { title = i.row.doctor_name; sub = `${fmtTime(i.row.visited_at)} · خارج الخطة`; }
  if (i.kind === "event") { title = i.row.title; time = fmtTime(i.row.starts_at); sub = i.row.doctor_name || (i.row.event_type === "help" ? "طلب مساعدة" : ""); }
  if (i.kind === "followup") { title = `متابعة: ${i.row.doctor_name}`; sub = i.row.note; }
  if (i.kind === "task") { title = i.row.title; sub = "مهمة"; }
  const muted = i.kind === "plan" && i.state === "done";
  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={e => e.key === "Enter" && onClick()} draggable={draggable} onDragStart={onDragStart}
      className={`group relative rounded-xl text-right transition cursor-pointer ${m.chip} ${compact ? "px-2 py-1.5" : "px-3 py-2"} ${muted ? "opacity-70" : ""} ${draggable ? "active:cursor-grabbing" : ""}`}>
      <span className={`absolute right-0 top-2 bottom-2 w-1 rounded-l ${m.dot}`} />
      <div className="flex items-start gap-1.5 pr-1.5">
        <div className="min-w-0 flex-1">
          <div className={`font-semibold ${compact ? "text-[11px] leading-4 line-clamp-2 break-words" : "text-sm truncate"} ${muted ? "line-through decoration-[var(--accent-strong)]/50" : ""}`}>{time && <span className="ml-1 text-[var(--accent-text)]">{time}</span>}{title}</div>
          {!compact && sub && <div className="text-[11px] text-[var(--muted)] truncate">{sub}</div>}
          {!compact && isAdmin && "rep_name" in i.row && i.row.rep_name && <div className="text-[10px] text-[var(--muted)] truncate">{i.row.rep_name}</div>}
        </div>
        {badge}
        {i.kind === "plan" && i.row.change_pending && <span title="يوجد طلب تعديل بانتظار المدير" className="text-[var(--warn)]"><Icon name="clock" size={12} /></span>}
        {i.kind === "plan" && i.row.plan_status !== "approved" && <span title={PLAN_STATUS[i.row.plan_status]} className="text-[var(--muted)]"><Icon name="pen" size={12} /></span>}
      </div>
    </div>
  );
}

// ───────────────────────── week ─────────────────────────
function WeekBoard({ mode, isAdmin, from, byDay, today, onSelect, setDrag, over, setOver, onDrop, setAdd, loading }: {
  mode: Mode; isAdmin: boolean; from: string; byDay: Record<string, Item[]>; today: string; onSelect: (i: Item) => void;
  setDrag: (id: string | null) => void; over: string | null; setOver: (d: string | null) => void; onDrop: (d: string) => void; setAdd: (a: { kind: AddKind; date: string }) => void; loading: boolean;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  return (
    <div className={`grid gap-2 ${mode === "tablet" ? "grid-cols-7 overflow-x-auto" : "grid-cols-7"}`} style={{ gridTemplateColumns: "repeat(7, minmax(118px, 1fr))" }}>
      {days.map(d => {
        const list = byDay[d] || []; const isToday = d === today; const plan = list.filter(i => i.kind === "plan"); const done = plan.filter(i => i.kind === "plan" && i.state === "done").length;
        return (
          <div key={d} onDragOver={e => { e.preventDefault(); setOver(d); }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); onDrop(d); }}
            className={`rounded-2xl min-h-[420px] flex flex-col transition ${over === d ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : isToday ? "bg-[var(--surface)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)]"} ${d < today ? "opacity-80" : ""}`}>
            <div className={`p-2 flex items-center justify-between ${isToday ? "bg-[var(--accent)] text-[var(--accent-ink)] rounded-t-2xl" : ""}`}>
              <div><div className={`text-[11px] ${isToday ? "opacity-80" : "text-[var(--muted)]"}`}>{WEEK[weekday(d)]}</div><div className="font-semibold">{Number(d.slice(8))}</div></div>
              {plan.length > 0 && <div className={`text-[11px] font-semibold ${isToday ? "" : "text-[var(--muted)]"}`}>{done}/{plan.length}</div>}
            </div>
            {plan.length > 0 && <div className="h-1 bg-[var(--surface-2)]"><div className="h-full bg-[var(--accent-strong)]" style={{ width: `${(done / plan.length) * 100}%` }} /></div>}
            <div className="p-1.5 space-y-1.5 flex-1">
              {loading && !list.length && <div className="es-shimmer h-10 rounded-xl" />}
              {list.map(i => <Card key={i.key} i={i} compact isAdmin={isAdmin} onClick={() => onSelect(i)}
                draggable={i.kind === "event" && i.row.status === "scheduled"}
                onDragStart={() => setDrag(i.row.id)} />)}
            </div>
            {d >= today && <button onClick={() => setAdd({ kind: "event", date: d })} className="m-1.5 rounded-xl py-1.5 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]">+ موعد</button>}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── month ─────────────────────────
function MonthGrid({ from, month, byDay, today, onDay, over, setOver, onDrop }: { from: string; month: string; byDay: Record<string, Item[]>; today: string; onDay: (d: string) => void; over: string | null; setOver: (d: string | null) => void; onDrop: (d: string) => void }) {
  return (
    <div className="rounded-2xl bg-[var(--surface)] p-2">
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[var(--muted)] mb-1">{WEEK.map(w => <div key={w}>{w}</div>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 42 }, (_, k) => addDays(from, k)).map(d => {
          const list = byDay[d] || []; const plan = list.filter(i => i.kind === "plan") as Extract<Item, { kind: "plan" }>[];
          const done = plan.filter(p => p.state === "done").length, missed = plan.filter(p => p.state === "missed").length;
          const other = list.filter(i => i.kind !== "plan");
          return (
            <button key={d} onClick={() => onDay(d)} onDragOver={e => { e.preventDefault(); setOver(d); }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); onDrop(d); }}
              className={`min-h-[92px] rounded-xl p-1.5 text-right align-top transition hover:bg-[var(--surface-3)] ${d.slice(0, 7) !== month ? "opacity-40" : ""} ${over === d ? "bg-[var(--accent-soft)]" : "bg-[var(--surface-2)]"} ${d === today ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
              <div className="text-xs font-semibold">{Number(d.slice(8))}</div>
              {plan.length > 0 && <div className="mt-1"><div className="text-[10px] font-semibold text-[var(--ink)]">{done}/{plan.length}{missed ? <span className="text-[var(--danger)]"> · {missed} فائتة</span> : null}</div><div className="h-1 rounded bg-[var(--surface-3)] mt-0.5"><div className="h-full rounded bg-[var(--accent-strong)]" style={{ width: `${(done / plan.length) * 100}%` }} /></div></div>}
              <div className="flex flex-wrap gap-0.5 mt-1">{other.slice(0, 6).map(i => <span key={i.key} className={`h-1.5 w-1.5 rounded-full ${KIND_META[i.kind].dot}`} />)}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── day / phone agenda ─────────────────────────
function DayAgenda({ mode, isAdmin, date, setDate, items, loading, onSelect, today, weekDays, byDay, setAdd }: {
  mode: Mode; isAdmin: boolean; date: string; setDate: (d: string) => void; items: Item[]; loading: boolean; onSelect: (i: Item) => void;
  today: string; weekDays: string[]; byDay: Record<string, Item[]>; setAdd: (a: { kind: AddKind; date: string }) => void;
}) {
  const groups: Array<[Kind, Item[]]> = (["event", "plan", "followup", "visit", "task"] as Kind[]).map(k => [k, items.filter(i => i.kind === k)] as [Kind, Item[]]).filter(([, l]) => l.length);
  return (
    <div className="space-y-3 pb-16 sm:pb-0">
      {/* day strip */}
      <div className="grid grid-cols-7 gap-1 rounded-[20px] bg-[var(--surface)] p-1.5">
        {weekDays.map(d => { const n = (byDay[d] || []).filter(i => i.kind === "plan").length; return (
          <button key={d} onClick={() => setDate(d)} className={`rounded-xl py-1.5 text-center ${d === date ? "bg-[var(--accent)] text-[var(--accent-ink)]" : d === today ? "bg-[var(--accent-soft)]" : ""}`}>
            <div className={`text-[10px] ${d === date ? "opacity-80" : "text-[var(--muted)]"}`}>{WEEK[weekday(d)]}</div><div className="font-semibold">{Number(d.slice(8))}</div>
            <div className="h-1.5 flex justify-center mt-0.5">{n > 0 && <span className={`h-1.5 w-1.5 rounded-full ${d === date ? "bg-[var(--surface)]" : "bg-[var(--accent)]"}`} />}</div>
          </button>); })}
      </div>
      {loading && <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-20 rounded-2xl" />)}</div>}
      {!loading && !items.length && <div className="es-card"><Empty title="لا توجد عناصر في هذا اليوم">{date >= today ? <button onClick={() => setAdd({ kind: "event", date })} className="es-btn-accent !min-h-10 !px-4 !text-sm">+ أضف موعدًا</button> : null}</Empty></div>}
      {groups.map(([k, list]) => (
        <div key={k}>
          <div className="flex items-center gap-2 mb-1.5 px-1"><span className={`h-2.5 w-2.5 rounded-full ${KIND_META[k].dot}`} /><span className="font-semibold text-sm text-[var(--ink)]">{KIND_META[k].label}</span><span className="text-xs text-[var(--muted)]">{list.length}</span></div>
          <div className={`grid gap-2 ${mode === "phone" ? "" : "sm:grid-cols-2"}`}>
            {list.map(i => i.kind === "plan" && mode === "phone" ? <PlanTile key={i.key} i={i} isAdmin={isAdmin} today={today} onOpen={() => onSelect(i)} /> : <Card key={i.key} i={i} isAdmin={isAdmin} onClick={() => onSelect(i)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Phone card for a planned visit — the big buttons a rep needs at the clinic door. */
function PlanTile({ i, isAdmin, today, onOpen }: { i: Extract<Item, { kind: "plan" }>; isAdmin: boolean; today: string; onOpen: () => void }) {
  const r = i.row; const s = PLAN_STATE[i.state]; const phone = (r.phone || "").replace(/\s/g, "");
  const canAct = !r.visit_id && !isAdmin && i.date >= today;
  return (
    <div className="rounded-2xl bg-[var(--surface)] overflow-hidden">
      <button onClick={onOpen} className="w-full text-right p-3 flex items-start gap-3">
        <div className="h-11 w-11 rounded-xl bg-[var(--accent-soft)] text-[var(--ink)] grid place-items-center font-semibold shrink-0">{r.classification || "—"}</div>
        <div className="min-w-0 flex-1"><div className="font-semibold truncate">{r.doctor_name}</div><div className="text-xs text-[var(--muted)] truncate">{[r.clinic_name, r.city].filter(Boolean).join(" · ")}</div>{r.product_name && <div className="mt-0.5 flex items-center gap-1 text-xs text-[var(--ink-soft)]"><Icon name="products" size={12} />{r.product_name}</div>}</div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${s.cls}`}>{s.label}</span>
      </button>
      {canAct && <div className="grid grid-cols-2 gap-2 px-3 pb-3">
        <Link href={`/visits/new?doctorId=${r.doctor_id}${r.product_id ? `&productId=${r.product_id}` : ""}`} className="es-btn-accent !min-h-11 !rounded-xl !text-sm">ابدأ</Link>
        {phone ? <a href={`tel:${phone}`} className="es-btn-soft !min-h-11 !rounded-xl !text-sm"><Icon name="phone" size={16} />اتصال</a> : <span className="es-btn-soft !min-h-11 !rounded-xl !text-sm opacity-50"><Icon name="phone" size={16} />—</span>}
      </div>}
      {r.change_pending && <div className="flex items-center gap-1 px-3 pb-2 text-[11px] text-[var(--warn)]"><Icon name="clock" size={12} />يوجد طلب تعديل بانتظار المدير</div>}
    </div>
  );
}

// ───────────────────────── sidebar ─────────────────────────
function Sidebar({ isAdmin, currentUserId, date, setDate, byDay, layers, setLayers, items, collab, reviewCollab }: {
  isAdmin: boolean; currentUserId: string; date: string; setDate: (d: string) => void; byDay: Record<string, Item[]>; layers: Record<Kind, boolean>; setLayers: (f: (l: Record<Kind, boolean>) => Record<Kind, boolean>) => void;
  items: Item[]; collab: Collab[]; reviewCollab: (id: string, s: "accepted" | "rejected") => void;
}) {
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const i of items) c[i.kind] = (c[i.kind] || 0) + 1; return c; }, [items]);
  const mine = collab.filter(c => isAdmin || c.target_user_id === currentUserId || c.requester_id === currentUserId);
  return <>
    <MiniMonth date={date} setDate={setDate} byDay={byDay} />
    <div className="rounded-2xl bg-[var(--surface)] p-3">
      <div className="text-xs font-semibold text-[var(--muted)] mb-2">ما يظهر في المخطط</div>
      <div className="space-y-1">{(Object.keys(KIND_META) as Kind[]).map(k => <label key={k} className="flex items-center gap-2 text-sm cursor-pointer rounded-lg px-1 py-1 hover:bg-[var(--surface-2)]">
        <input type="checkbox" checked={layers[k]} onChange={() => setLayers(l => ({ ...l, [k]: !l[k] }))} className="accent-[var(--accent-strong)]" /><span className={`h-2.5 w-2.5 rounded-full ${KIND_META[k].dot}`} /><span className="flex-1">{KIND_META[k].label}</span><span className="text-xs text-[var(--muted)]">{counts[k] || 0}</span></label>)}</div>
    </div>
    {mine.length > 0 && <div className={`rounded-2xl p-3 space-y-2 ${TONE.warn}`}>
      <div className="font-semibold text-sm">طلبات المساعدة المعلقة</div>
      {mine.map(c => <div key={c.id} className="rounded-xl bg-[var(--surface)] p-2 text-sm">
        <div className="font-semibold text-[var(--ink)]">{c.title}</div><div className="text-[11px] text-[var(--muted)]">من {c.requester_name} · {fmtDay(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(c.starts_at)), { day: "numeric", month: "short" })} {fmtTime(c.starts_at)}</div>
        {(isAdmin || c.target_user_id === currentUserId) && c.requester_id !== currentUserId ? <div className="flex gap-1.5 mt-1.5"><button onClick={() => reviewCollab(c.id, "accepted")} className="flex-1 rounded-lg bg-[var(--accent-strong)] text-[var(--surface)] py-1 text-xs font-semibold">قبول وتثبيت</button><button onClick={() => reviewCollab(c.id, "rejected")} className="flex-1 rounded-lg text-[var(--danger)] py-1 text-xs font-semibold">رفض</button></div>
          : <div className="mt-1 flex items-center gap-1 text-[11px] text-[var(--warn)]"><Icon name="clock" size={12} />بانتظار الرد</div>}
      </div>)}
    </div>}
    <div className="flex gap-2 text-xs"><Link href="/plans" className="es-btn-soft flex-1 !min-h-10 !rounded-xl !text-sm">{isAdmin ? "خطط الفريق" : "خطتي"}</Link></div>
  </>;
}

function MiniMonth({ date, setDate, byDay }: { date: string; setDate: (d: string) => void; byDay: Record<string, Item[]> }) {
  const [m, setM] = useState(date.slice(0, 7));
  useEffect(() => setM(date.slice(0, 7)), [date]);
  const start = monthGridStart(`${m}-01`); const today = riyadhToday();
  return (
    <div className="rounded-2xl bg-[var(--surface)] p-3">
      <div className="flex items-center justify-between mb-2">
        <button onClick={() => setM(addDays(`${m}-01`, -1).slice(0, 7))} className="h-7 w-7 rounded-lg hover:bg-[var(--surface-2)]"><Icon name="chevron-right" size={16} /></button>
        <div className="text-sm font-semibold">{new Intl.DateTimeFormat(L, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`))}</div>
        <button onClick={() => setM(addDays(`${m}-28`, 7).slice(0, 7))} className="h-7 w-7 rounded-lg hover:bg-[var(--surface-2)]"><Icon name="chevron-left" size={16} /></button>
      </div>
      <div className="grid grid-cols-7 text-center text-[10px] text-[var(--muted)]">{WEEK.map(w => <div key={w}>{w.slice(0, 1)}</div>)}</div>
      <div className="grid grid-cols-7 gap-0.5 mt-1">{Array.from({ length: 42 }, (_, k) => addDays(start, k)).map(d => {
        const has = (byDay[d] || []).length > 0;
        return <button key={d} onClick={() => setDate(d)} className={`relative h-8 rounded-lg text-xs ${d === date ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold" : d === today ? "ring-1 ring-[var(--accent-strong)] font-semibold" : "hover:bg-[var(--surface-2)]"} ${d.slice(0, 7) !== m ? "opacity-30" : ""}`}>{Number(d.slice(8))}{has && <span className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${d === date ? "bg-[var(--surface)]" : "bg-[var(--accent)]"}`} />}</button>;
      })}</div>
    </div>
  );
}

// ───────────────────────── detail panel ─────────────────────────
function Detail({ item: i, mode, isAdmin, today, onClose, onMoveEvent, onEventStatus }: { item: Item; mode: Mode; isAdmin: boolean; today: string; onClose: () => void; onMoveEvent: (id: string, d: string) => void; onEventStatus: (id: string, s: string) => void }) {
  const [to, setTo] = useState(i.date < today ? today : i.date);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const m = KIND_META[i.kind];
  const sheet = mode === "phone";
  const body = (() => {
    if (i.kind === "plan") {
      const r = i.row; const s = PLAN_STATE[i.state]; const phone = (r.phone || "").replace(/\s/g, "");
      return <>
        <div className="flex items-start gap-3">
          <div className="h-12 w-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--ink)] grid place-items-center text-lg font-semibold">{r.classification || "—"}</div>
          <div className="min-w-0 flex-1"><div className="es-card-title !text-lg">{r.doctor_name}</div><div className="text-sm text-[var(--muted)]">{[r.clinic_name, r.city].filter(Boolean).join(" · ")}</div></div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.cls}`}>{s.label}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <Info l="اليوم" v={fmtDay(r.date, { weekday: "short", day: "numeric", month: "short" })} /><Info l="المنتج" v={r.product_name || "—"} />
          <Info l="الأولوية" v={r.priority === "high" ? "عالية" : r.priority === "low" ? "منخفضة" : "متوسطة"} /><Info l="الخطة" v={`${PLAN_STATUS[r.plan_status] || r.plan_status}`} />
          {isAdmin && <Info l="المندوب" v={r.rep_name} />}{phone && <Info l="الهاتف" v={<a href={`tel:${phone}`} className="text-[var(--ink)] font-semibold" dir="ltr">{r.phone}</a>} />}
        </div>
        {r.note && <div className="rounded-xl bg-[var(--surface-2)] p-3 text-sm">{r.note}</div>}
        {r.change_pending && <div className={`rounded-xl p-3 text-sm ${TONE.warn}`}>يوجد طلب تعديل على هذه الزيارة بانتظار المدير</div>}
        <div className="grid gap-2">
          {!r.visit_id && !isAdmin && r.date >= today && <Link href={`/visits/new?doctorId=${r.doctor_id}${r.product_id ? `&productId=${r.product_id}` : ""}`} className="es-btn-accent">ابدأ الزيارة</Link>}
          {r.visit_id && <Link href={isAdmin ? `/visits?repId=${r.rep_id}&day=${r.date}` : "/visits"} className="es-btn-soft"><Icon name="check" size={16} />تمت، عرض الزيارة</Link>}
          <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
            <Link href={`/doctors/${r.doctor_id}`} className="es-btn-soft !min-h-10 !rounded-xl !text-sm">ملف الطبيب</Link>
            <Link href={`/plans?planId=${r.plan_id}`} className="es-btn-soft !min-h-10 !rounded-xl !text-sm">{isAdmin ? "فتح الخطة" : "تعديل في الخطة"}</Link>
          </div>
        </div>
      </>;
    }
    if (i.kind === "event") {
      const r = i.row;
      return <>
        <div><div className="text-lg font-semibold text-[var(--ink)]">{r.title}</div><div className="text-sm text-[var(--muted)]">{fmtDay(r.date)} · {fmtTime(r.starts_at)} – {fmtTime(r.ends_at)}</div></div>
        {r.description && <div className="rounded-xl bg-[var(--surface-2)] p-3 text-sm">{r.description}</div>}
        <div className="grid grid-cols-2 gap-2 text-sm"><Info l="النوع" v={r.event_type === "help" ? "مساعدة" : r.event_type === "visit" ? "زيارة" : r.event_type === "meeting" ? "اجتماع" : "مهمة"} /><Info l="الحالة" v={r.status === "completed" ? "تم" : r.status === "cancelled" ? "ملغي" : "مجدول"} />{isAdmin && <Info l="المسؤول" v={r.rep_name} />}{r.doctor_name && <Info l="الطبيب" v={<Link href={`/doctors/${r.doctor_id}`} className="text-[var(--ink)] font-semibold">{r.doctor_name}</Link>} />}</div>
        {r.status === "scheduled" && <>
          <div className="grid grid-cols-2 gap-2"><button onClick={() => onEventStatus(r.id, "completed")} className="es-btn-accent"><Icon name="check" size={16} />تم</button><button onClick={() => onEventStatus(r.id, "cancelled")} className="es-btn-soft !text-[var(--danger)]">إلغاء الموعد</button></div>
          <div className="rounded-xl bg-[var(--surface-2)] p-2.5"><div className="text-xs font-medium text-[var(--muted)] mb-1.5">نقل إلى الساعة نفسها في يوم آخر</div>
            <div className="flex gap-2"><input type="date" value={to} onChange={e => setTo(e.target.value)} className={`${FIELD} !h-10 !rounded-xl flex-1`} /><button onClick={() => onMoveEvent(r.id, to)} disabled={to === r.date} className="es-btn-accent !min-h-10 !rounded-xl !px-4 !text-sm disabled:opacity-40">نقل</button></div></div>
        </>}
        {r.task_id && <Link href={`/tasks?view=full&task=${r.task_id}`} className="es-btn-soft !min-h-10 w-full !rounded-xl !text-sm">فتح المهمة المرتبطة</Link>}
      </>;
    }
    if (i.kind === "followup") { const r = i.row; return <>
      <div><div className="text-lg font-semibold text-[var(--ink)]">متابعة: {r.doctor_name}</div><div className="text-sm text-[var(--muted)]">{fmtDay(r.date)}{r.clinic_name ? ` · ${r.clinic_name}` : ""}</div></div>
      {r.note && <div className="rounded-xl bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] p-3 text-sm">{r.note}</div>}
      {r.date < today && <div className="flex items-center gap-1.5 text-sm text-[var(--danger)] font-medium"><Icon name="warn" size={16} />المتابعة متأخرة</div>}
      {!isAdmin && <Link href={`/visits/new?doctorId=${r.doctor_id}`} className="es-btn-accent w-full">ابدأ زيارة المتابعة</Link>}
      <Link href={`/doctors/${r.doctor_id}`} className="es-btn-soft !min-h-10 w-full !rounded-xl !text-sm">ملف الطبيب</Link>
    </>; }
    if (i.kind === "visit") { const r = i.row; return <>
      <div><div className="text-lg font-semibold text-[var(--ink)]">{r.doctor_name}</div><div className="text-sm text-[var(--muted)]">{fmtDay(r.date)} · {fmtTime(r.visited_at)} · زيارة خارج الخطة</div></div>
      <Link href={isAdmin ? `/visits?repId=${r.rep_id}&day=${r.date}` : "/visits"} className="es-btn-accent w-full">عرض تفاصيل الزيارة</Link>
    </>; }
    const r = i.row; return <>
      <div className="text-lg font-semibold text-[var(--ink)]">{r.title}</div><div className="text-sm text-[var(--muted)]">مستحقة {fmtDay(r.date)}</div>
      <Link href={`/tasks?view=full&task=${r.id}`} className="es-btn-accent w-full">فتح المهمة</Link>
    </>;
  })();
  return (
    <div className="fixed inset-0 z-50 bg-[color-mix(in_oklab,var(--ink)_60%,transparent)]" onClick={onClose}>
      <div dir="rtl" onClick={e => e.stopPropagation()} className={sheet ? "absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-4 space-y-3 animate-[up_.2s_ease-out]" : "absolute top-0 bottom-0 right-0 w-[min(420px,95vw)] overflow-y-auto bg-[var(--surface)] p-5 space-y-4 animate-[side_.2s_ease-out]"}>
        {sheet && <div className="mx-auto h-1.5 w-12 rounded-full bg-[var(--surface-3)]" />}
        <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-xs font-semibold text-[var(--muted)]"><span className={`h-2.5 w-2.5 rounded-full ${m.dot}`} />{m.label}</div><button onClick={onClose} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button></div>
        {body}
      </div>
      <style>{`@keyframes up{from{transform:translateY(40px);opacity:.5}to{transform:none;opacity:1}}@keyframes side{from{transform:translateX(40px);opacity:.5}to{transform:none;opacity:1}}`}</style>
    </div>
  );
}
const Info = ({ l, v }: { l: string; v: React.ReactNode }) => <div className="rounded-xl bg-[var(--surface-2)] px-3 py-2"><div className="text-[11px] text-[var(--muted)]">{l}</div><div className="font-medium text-[var(--ink)] truncate">{v}</div></div>;

// ───────────────────────── add dialog ─────────────────────────
function AddDialog({ init, isAdmin, reps, repId, doctors, currentUserId, onClose, onDone }: {
  init: { kind: AddKind; date: string }; isAdmin: boolean; reps: Opt[]; repId: string; doctors: Doc[]; currentUserId: string;
  onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<AddKind>(init.kind);
  const [d, setD] = useState(init.date);
  const [rep, setRep] = useState(repId || (isAdmin ? "" : currentUserId));
  const [doc, setDoc] = useState(""); const [dq, setDq] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState(""); const [start, setStart] = useState("09:00"); const [end, setEnd] = useState("10:00"); const [etype, setEtype] = useState("meeting");
  const [target, setTarget] = useState(""); const [manager, setManager] = useState(false);
  const [busy, setBusy] = useState(false);
  const docs = useMemo(() => { const t = dq.trim().toLowerCase(); return (t ? doctors.filter(x => `${x.name} ${x.clinic_name || ""} ${x.city || ""}`.toLowerCase().includes(t)) : doctors).slice(0, 40); }, [dq, doctors]);
  const chosen = doctors.find(x => x.id === doc);
  async function submit() {
    setBusy(true);
    try {
      if (kind === "event") {
        const r = await fetch("/api/calendar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, description: note, event_type: etype, owner_id: isAdmin ? rep || currentUserId : currentUserId, doctor_id: doc || null, starts_at: riyadhDateTime(d, start), ends_at: riyadhDateTime(d, end) }) });
        const j = await r.json().catch(() => ({})); if (!r.ok) { toast(j.error || "تعذر الإضافة", "error"); return; } toast("تمت إضافة الموعد، وسيصلك تنبيه قبله", "success"); onDone(); return;
      }
      const r = await fetch("/api/collaboration-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, body: note, target_user_id: target || null, manager_requested: manager || !target, starts_at: riyadhDateTime(d, start), ends_at: riyadhDateTime(d, end) }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) { toast(j.error || "تعذر الإرسال", "error"); return; } toast("تم إرسال طلب المساعدة", "success"); onDone();
    } finally { setBusy(false); }
  }
  const f = FIELD;
  return (
    <div className="fixed inset-0 z-50 bg-[color-mix(in_oklab,var(--ink)_60%,transparent)] grid place-items-end sm:place-items-center" onClick={onClose}>
      <div dir="rtl" onClick={e => e.stopPropagation()} className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[var(--surface)] p-5 space-y-3">
        <div className="flex items-center justify-between"><div className="es-card-title">موعد أو طلب مساعدة</div><button onClick={onClose} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button></div>
        <div className="es-tabs grid grid-cols-2">{([["event", "موعد", "clock"], ["help", "طلب مساعدة", "reps"]] as Array<[AddKind, string, string]>).map(([k, l, ic]) => <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k} className={`es-tabpill !h-10 !text-[13px] ${kind === k ? "" : "!bg-[var(--surface-2)]"}`}><Icon name={ic} size={15} className="ml-1 inline" />{l}</button>)}</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className={LABEL}>اليوم</span><input type="date" value={d} onChange={e => setD(e.target.value)} className={f} /></label>
          {isAdmin && kind !== "help" ? <label className="block"><span className={LABEL}>المندوب</span><select value={rep} onChange={e => setRep(e.target.value)} className={f}><option value="">اختر…</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label> : <div className="grid grid-cols-2 gap-1"><label><span className={LABEL}>من</span><input type="time" value={start} onChange={e => setStart(e.target.value)} className={f} /></label><label><span className={LABEL}>إلى</span><input type="time" value={end} onChange={e => setEnd(e.target.value)} className={f} /></label></div>}
        </div>
        {isAdmin && kind === "event" && <div className="grid grid-cols-2 gap-1"><label><span className={LABEL}>من</span><input type="time" value={start} onChange={e => setStart(e.target.value)} className={f} /></label><label><span className={LABEL}>إلى</span><input type="time" value={end} onChange={e => setEnd(e.target.value)} className={f} /></label></div>}
        <label className="block"><span className={LABEL}>العنوان</span><input value={title} onChange={e => setTitle(e.target.value)} placeholder={kind === "help" ? "مثال: دعم في زيارة طبيب" : "مثال: اجتماع الفريق"} className={f} /></label>
        {kind === "event" && <label className="block"><span className={LABEL}>النوع</span><select value={etype} onChange={e => setEtype(e.target.value)} className={f}><option value="meeting">اجتماع</option><option value="visit">موعد زيارة</option><option value="task">مهمة</option></select></label>}
        {kind === "help" && <div className="space-y-2"><label className="block"><span className={LABEL}>المساعدة من</span><select value={target} onChange={e => setTarget(e.target.value)} className={f}><option value="">المدير</option>{reps.filter(r => r.id !== currentUserId).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          {target && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={manager} onChange={e => setManager(e.target.checked)} className="accent-[var(--accent-strong)]" /> إشراك المدير أيضًا</label>}
          {isAdmin && <div className="grid grid-cols-2 gap-1"><label><span className={LABEL}>من</span><input type="time" value={start} onChange={e => setStart(e.target.value)} className={f} /></label><label><span className={LABEL}>إلى</span><input type="time" value={end} onChange={e => setEnd(e.target.value)} className={f} /></label></div>}</div>}
        {kind === "event" && <div><span className={LABEL}>الطبيب (اختياري)</span>
          {chosen ? <div className="mt-1 flex items-center justify-between rounded-xl bg-[var(--accent-soft)] px-3 py-2"><div><div className="font-semibold text-[var(--ink)]">{chosen.name}</div><div className="text-xs text-[var(--muted)]">{[chosen.classification, chosen.clinic_name, chosen.city].filter(Boolean).join(" · ")}</div></div><button onClick={() => setDoc("")} aria-label="إزالة" className="text-[var(--muted)]"><Icon name="x" size={16} /></button></div>
            : <><input value={dq} onChange={e => setDq(e.target.value)} placeholder="ابحث بالاسم أو العيادة" className={f} /><div className="mt-1 max-h-44 overflow-y-auto rounded-xl bg-[var(--surface-2)] divide-y divide-[var(--border)]">{docs.map(x => <button key={x.id} onClick={() => setDoc(x.id)} className="block w-full text-right px-3 py-2 hover:bg-[var(--surface-3)]"><span className="font-semibold text-sm text-[var(--ink)]">{x.name}</span> <span className="text-xs text-[var(--muted)]">{[x.classification, x.clinic_name].filter(Boolean).join(" · ")}</span></button>)}</div></>}
        </div>}
        <label className="block"><span className={LABEL}>ملاحظة</span><input value={note} onChange={e => setNote(e.target.value)} className={f} /></label>
        <button onClick={submit} disabled={busy} className="es-btn-accent w-full disabled:opacity-50">{busy ? "…" : kind === "event" ? "حفظ الموعد" : "إرسال الطلب"}</button>
      </div>
    </div>
  );
}
