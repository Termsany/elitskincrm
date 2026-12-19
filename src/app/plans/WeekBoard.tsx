"use client";
import { Icon } from "@/components/Icon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ApiResult } from "@/lib/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import type { RepWeek, WeekItem } from "@/lib/plan-week";
import { addDays } from "@/lib/plan-week-core";
import { dayName, dayShort, dm, pct, StatusPill, weekRange } from "./PlanParts";
import { ClassMark, Shimmer, TONE, Track } from "@/components/ui";

const REASONS = ["الطبيب مسافر", "العيادة مغلقة", "زرته في يوم آخر", "لا يحتاج زيارة الآن"];
const STATE: Record<string, [string, string]> = { done: ["تمت", TONE.ok], missed: ["فائتة", TONE.bad], today: ["اليوم", TONE.warn], upcoming: ["مخططة", TONE.mute] };
type Day = RepWeek["days"][number];
/** The last «اقترح خطة» on this device for a week: what it added, so «تراجع» removes exactly that. */
type Suggestion = { planId: string; itemIds: string[]; newPlan: boolean };
const SUG_KEY = (start: string) => `elite-plan-suggestion:${start}`;
const readSug = (start: string): Suggestion | null => { try { return JSON.parse(localStorage.getItem(SUG_KEY(start)) || "null"); } catch { return null; } };
const writeSug = (start: string, s: Suggestion | null) => { try { if (s) localStorage.setItem(SUG_KEY(start), JSON.stringify(s)); else localStorage.removeItem(SUG_KEY(start)); } catch { /* private mode */ } };

/** The plan's status for the week: the one that needs the rep's (or the manager's) attention first. */
export const weekStatus = (plans: Array<{ status: string }>) => !plans.length ? "none" : ["needs_revision", "draft", "pending", "approved"].find(s => plans.some(p => p.status === s)) || "approved";

/** The day chips (Sun–Sat). Closed Fri/Sat show dimmed; the rep can open them. Doctors can be dropped on a day on desktop. */
export function DayStrip({ days, today, day, onPick, onDrop }: { days: Day[]; today: string; day: string; onPick: (d: string) => void; onDrop?: (d: string, doctorId: string) => void }) {
  const [over, setOver] = useState("");
  return <div className="grid grid-cols-7 gap-1.5">{days.map(d => {
    const on = d.date === day, p = pct(d.done, d.count), canDrop = !!onDrop && !d.closed && d.date >= today;
    return <button key={d.date} type="button" onClick={() => onPick(d.date)} aria-pressed={on}
      onDragOver={canDrop ? e => { e.preventDefault(); setOver(d.date); } : undefined} onDragLeave={() => setOver("")}
      onDrop={canDrop ? e => { e.preventDefault(); setOver(""); const id = e.dataTransfer.getData("text/doctor"); if (id) onDrop!(d.date, id); } : undefined}
      className={`flex min-w-0 flex-col items-center gap-1 rounded-2xl px-0.5 py-2.5 transition ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : d.closed ? "bg-[var(--surface-2)] text-[var(--muted)] opacity-60" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"} ${over === d.date ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
      <span className="text-[10.5px] font-medium opacity-80">{dayShort(d.date)}</span>
      <b className="text-[19px] font-light leading-none tabular-nums">{Number(d.date.slice(8, 10))}</b>
      <span className="text-[10px] font-medium tabular-nums">{d.closed ? "عطلة" : d.count ? `${d.done}/${d.count}` : d.date === today ? "اليوم" : "—"}</span>
      {!d.closed && <span className={`h-1 w-7 overflow-hidden rounded-full ${on ? "bg-[color-mix(in_oklab,var(--accent-ink)_18%,transparent)]" : "bg-[var(--surface-3)]"}`}><span className="block h-full rounded-full" style={{ width: `${p ?? 0}%`, background: on ? "var(--accent-ink)" : "var(--accent-strong)" }} /></span>}
    </button>;
  })}</div>;
}

/** One planned visit; `actions` is the rep's row of buttons (the admin sees the row read-only). */
export function VisitRow({ it, actions, suggested }: { it: WeekItem; actions?: React.ReactNode; suggested?: boolean }) {
  const [label, tone] = it.excused ? ["وقت مكتبي", TONE.warn] : STATE[it.state];
  return <li className="rounded-2xl bg-[var(--surface-2)] p-3">
    <div className="flex items-start gap-2.5">
      <ClassMark cls={it.cls} size="sm" fallback="C" />
      <div className="min-w-0 flex-1">
        <Link href={`/doctors/${it.doctor_id}`} className="block truncate text-sm font-medium text-[var(--ink)] hover:underline" dir="auto">{it.doctor}</Link>
        <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[it.clinic, it.city].filter(Boolean).join(" · ")}</div>
        {it.state !== "done" && it.reason && <div className="mt-1 truncate text-[11.5px] text-[var(--ink-soft)]">{it.reason}</div>}
        {it.pending_change && <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE.warn}`}>بانتظار موافقة المدير</span>}
      </div>
      {suggested && <span className="shrink-0 rounded-full bg-[var(--gold-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--warn)]">مقترح</span>}
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{it.state === "done" && it.done_at ? `${label} ${it.done_at}` : label}</span>
    </div>
    {actions}
  </li>;
}

/** Rep: «خطتي» — the week day by day, the doctors still due this month, and the one-tap way to build and send the week. */
export default function WeekBoard({ initialStart = "" }: { initialStart?: string }) {
  const toast = useToast();
  const router = useRouter();
  const [start, setStart] = useState(initialStart);
  const [w, setW] = useState<RepWeek | null>(null);
  const [day, setDay] = useState("");
  const [open, setOpen] = useState<{ id: string; kind: "move" | "remove" | "add" } | null>(null);
  const [busy, setBusy] = useState("");
  const [q, setQ] = useState("");
  const [cls, setCls] = useState("");
  const [more, setMore] = useState(false);
  const [sug, setSug] = useState<Suggestion | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    fetch(`/api/plans/week${start ? `?start=${start}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: RepWeek | null) => {
      if (!j) { toast("تعذر تحميل الخطة", "error"); return; }
      setW(j);
      // keep the suggestion only while its plan is still a draft
      const g = readSug(j.start), p = g && j.plans.find(x => x.id === g.planId && x.status === "draft");
      const left = p ? g!.itemIds.filter(id => j.items.some(i => i.id === id)) : [];
      if (!left.length) writeSug(j.start, null);
      setSug(left.length ? { ...g!, itemIds: left } : null);
      setDay(d => d && j.days.some(x => x.date === d) ? d : (j.days.find(x => x.date === j.today && !x.closed)?.date || j.days.find(x => x.count)?.date || j.days.find(x => !x.closed && x.date >= j.today)?.date || j.days[0].date));
    }).catch(() => toast("تعذر تحميل الخطة", "error"));
  }, [start, toast]);
  useEffect(() => { load(); }, [load]);
  const go = (s: string) => { setStart(s); setDay(""); setOpen(null); router.replace(`/plans?start=${s}`, { scroll: false }); };

  const after = (r: ApiResult<{ requested?: boolean }>, ok: string) => {
    if (r.status === 202 || r.data?.requested) toast("الخطة معتمدة — أُرسل التعديل إلى المدير للموافقة", "info");
    else if (r.ok) toast(ok, "success"); else { toast(r.error, "error"); return; }
    setOpen(null); load();
  };
  const send = async (url: string, method: string, body: unknown, ok: string, key: string) => {
    setBusy(key);
    const r = await api<{ requested?: boolean }>(url, { method, body }); setBusy("");
    after(r, ok);
  };
  const add = (doctorId: string, date: string) => send("/api/agenda/plan-items", "POST", { date, doctorId }, `أُضيف إلى ${dayName(date)}`, doctorId);
  const move = (it: WeekItem, date: string) => send(`/api/agenda/plan-items/${it.id}`, "PATCH", { date }, `نُقلت إلى ${dayName(date)}`, it.id);
  const remove = (it: WeekItem, reason: string) => send(`/api/agenda/plan-items/${it.id}`, "DELETE", { reason }, "حُذفت من الخطة", it.id);
  const openDay = (date: string, on: boolean) => send("/api/plans/days", on ? "POST" : "DELETE", { date }, on ? `فُتح يوم ${dayName(date)} — أضف إليه زيارات` : `أُغلق يوم ${dayName(date)}`, date);
  const submit = (id: string) => send(`/api/plans/${id}`, "PATCH", { submit: true }, "أُرسلت الخطة للاعتماد", id);
  const cancelReq = (id: string) => send(`/api/agenda/requests/${id}`, "DELETE", {}, "سُحب الطلب", id);
  async function build() {
    if (!w) return;
    setBusy("build");
    const r = await fetch("/api/plans/auto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ start: w.start }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) as { created?: Array<{ visits: number; plan_id: string; item_ids: string[]; new_plan: boolean }>; skipped?: Array<{ why: string }>; error?: string } | null : null; setBusy("");
    if (!r?.ok) { toast(j?.error || "تعذر اقتراح الخطة", "error"); return; }
    const c = j?.created?.[0];
    if (c) {
      const prev = readSug(w.start);
      const next: Suggestion = prev && prev.planId === c.plan_id ? { ...prev, itemIds: [...prev.itemIds, ...c.item_ids] } : { planId: c.plan_id, itemIds: c.item_ids, newPlan: c.new_plan };
      writeSug(w.start, next);
      toast(`أُضيفت ${c.visits} زيارة مقترحة`, "success");
    } else toast(j?.skipped?.[0]?.why || "لا يوجد ما يُضاف", "info");
    load();
  }
  async function undo() {
    if (!w || !sug) return;
    setBusy("undo");
    const r = await api<{ removed: number; planRemoved: boolean }>("/api/plans/auto", { method: "DELETE", body: sug }); setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    writeSug(w.start, null); setSug(null);
    toast(r.data?.planRemoved ? "تم التراجع — الأسبوع فارغ بانتظار خطتك" : `تم التراجع — أُزيلت ${r.data?.removed ?? 0} زيارة مقترحة`, "success");
    load();
  }
  const startOwn = () => { searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 350); };

  const due = useMemo(() => {
    if (!w) return [];
    const s = q.trim().toLowerCase();
    return w.due.filter(d => (!cls || (d.cls || "C") === cls) && (!s || `${d.name} ${d.clinic} ${d.city}`.toLowerCase().includes(s)));
  }, [w, q, cls]);

  if (!w) return <Shimmer h="h-28" />;
  const status = weekStatus(w.plans), k = w.kpi;
  const draft = w.plans.find(p => p.status === "draft" || p.status === "needs_revision");
  const revision = w.plans.find(p => p.status === "needs_revision");
  const openDays = w.days.filter(d => !d.closed && d.date >= w.today).map(d => d.date);
  const live = w.end >= w.today, started = w.start <= w.today; // a week that has not started has nothing to record or count yet
  const sel = w.days.find(d => d.date === day) || w.days[0];
  const dayItems = w.items.filter(i => i.date === sel.date);
  const weekPct = pct(k.done, k.planned);
  const shown = more || q || cls ? due : due.slice(0, 12);

  const picker = (dates: string[], pick: (d: string) => void, key: string) => <div className="es-pop mt-2 flex flex-wrap gap-1.5 rounded-2xl bg-[var(--surface)] p-2">
    {dates.length ? dates.map(d => <button key={d} type="button" disabled={busy === key} onClick={() => pick(d)} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]">
      {d === w.today ? "اليوم" : d === addDays(w.today, 1) ? "غدًا" : dayName(d)} <span className="text-[var(--muted)]">{dm(d)}</span></button>)
      : <span className="px-1 py-1 text-xs text-[var(--muted)]">لا توجد أيام متاحة في هذا الأسبوع</span>}
  </div>;

  const row = (it: WeekItem) => {
    const isOpen = open?.id === it.id;
    const targets = openDays.filter(d => d !== it.date);
    const actions = it.state !== "done" && live && <>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {started && (it.state === "today" || it.state === "upcoming") && <Link href={`/visits/new?doctorId=${it.doctor_id}`} className="es-btn-accent !min-h-9 !rounded-xl !px-3 !text-xs">تسجيل زيارة</Link>}
        {it.state === "missed" && openDays.includes(w.today) && <button type="button" disabled={busy === it.id} onClick={() => void move(it, w.today)} className="es-btn-soft !min-h-9 !rounded-xl !bg-[var(--surface)] !px-3 !text-xs">نقلها إلى اليوم</button>}
        {targets.length > 0 && <button type="button" aria-expanded={isOpen && open?.kind === "move"} onClick={() => setOpen(isOpen && open?.kind === "move" ? null : { id: it.id, kind: "move" })} className="es-btn-soft !min-h-9 !rounded-xl !bg-[var(--surface)] !px-3 !text-xs">نقل</button>}
        {it.date >= w.today && <button type="button" aria-expanded={isOpen && open?.kind === "remove"} onClick={() => setOpen(isOpen && open?.kind === "remove" ? null : { id: it.id, kind: "remove" })} className="min-h-9 rounded-xl px-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--danger)]">حذف</button>}
      </div>
      {isOpen && open?.kind === "move" && picker(targets, d => void move(it, d), it.id)}
      {isOpen && open?.kind === "remove" && <div className="es-pop mt-2 flex flex-wrap gap-1.5 rounded-2xl bg-[var(--surface)] p-2">{REASONS.map(r => <button key={r} type="button" disabled={busy === it.id} onClick={() => void remove(it, r)} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-3)]">{r}</button>)}</div>}
    </>;
    return <VisitRow key={it.id} it={it} actions={actions || undefined} suggested={!!sug?.itemIds.includes(it.id)} />;
  };

  /* ── after «اقترح خطة»: what was added, and «تراجع» ── */
  const banner = sug && draft?.id === sug.planId && <div role="status" className="es-card-in flex flex-wrap items-center gap-3 rounded-[20px] bg-[var(--gold-soft)] px-4 py-3.5">
    <div className="min-w-0 flex-1 text-[13.5px] leading-6 text-[var(--ink-soft)]"><b className="block text-[15px] font-semibold text-[var(--ink)]">أُضيفت {sug.itemIds.length} زيارة مقترحة</b>راجعها بالنقل أو الحذف أو الإضافة، ثم أرسل الخطة للاعتماد.</div>
    <button type="button" disabled={busy === "undo"} onClick={() => void undo()} className="min-h-11 shrink-0 rounded-2xl bg-[var(--surface)] px-4 text-[14px] font-semibold text-[var(--ink)] hover:bg-[var(--field)] disabled:opacity-60">{busy === "undo" ? "جارٍ التراجع…" : "تراجع عن الاقتراح"}</button>
  </div>;

  /* ── header + primary action ── */
  const hero = <section className="es-card es-card-in">
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1">
        <h1 className="es-card-title">خطة أسبوع {weekRange(w.start, w.end)}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2"><StatusPill status={status} />{w.requests.length > 0 && <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${TONE.warn}`}>{w.requests.length} طلب تعديل بانتظار المدير</span>}</div>
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="الأسبوع السابق" onClick={() => go(addDays(w.start, -7))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
        <button type="button" aria-label="الأسبوع التالي" onClick={() => go(addDays(w.start, 7))} className="es-iconbtn"><Icon name="chevron-left" size={18} /></button>
      </div>
    </div>
    {status === "none" && live && <p className="mt-3 text-[14px] leading-7 text-[var(--ink-soft)]">خطة هذا الأسبوع بانتظارك. اختر الأطباء لكل يوم من قائمة «أطباء مستحقون»، ثم أرسلها للاعتماد.</p>}
    {revision?.admin_note && <div className={`mt-4 rounded-2xl px-3.5 py-3 text-sm ${TONE.bad}`}><b className="font-semibold">ملاحظة المدير:</b> <span dir="auto">{revision.admin_note}</span></div>}
    <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
      {started ? <div><div className="text-[12px] text-[var(--muted)]">نُفّذ هذا الأسبوع</div><div className="flex items-baseline"><span className="es-num es-num-md">{k.done}</span><span className="es-unit">من {k.planned} زيارة{weekPct !== null ? ` · ${weekPct}%` : ""}</span></div></div>
        : <div><div className="text-[12px] text-[var(--muted)]">زيارات مخططة · يبدأ الأسبوع {dayName(w.start)} {dm(w.start)}</div><div className="flex items-baseline"><span className="es-num es-num-md">{k.planned}</span><span className="es-unit">زيارة</span></div></div>}
      {k.missed > 0 && <div><div className="text-[12px] text-[var(--muted)]">فائتة</div><div className="flex items-baseline"><span className="es-num es-num-md text-[var(--danger)]">{k.missed}</span></div></div>}
    </div>
    {live && <div className="mt-5 flex flex-wrap gap-2">
      {status === "none" && <button type="button" onClick={startOwn} className="es-btn-accent min-h-12 flex-1 sm:flex-none">ابدأ بإضافة الأطباء</button>}
      {status === "none" && <button type="button" disabled={busy === "build"} onClick={() => void build()} className="es-btn-soft min-h-12 flex-1 sm:flex-none"><Icon name="sparkle" size={16} />{busy === "build" ? "جارٍ الاقتراح…" : "اقترح خطة"}</button>}
      {draft && <button type="button" disabled={busy === draft.id} onClick={() => void submit(draft.id)} className="es-btn-accent min-h-12 flex-1 sm:flex-none">{draft.status === "needs_revision" ? "إعادة الإرسال للاعتماد" : "إرسال للاعتماد"}</button>}
      {draft && <button type="button" disabled={busy === "build"} onClick={() => void build()} className="es-btn-soft min-h-12"><Icon name="sparkle" size={16} />{busy === "build" ? "جارٍ الاقتراح…" : "إكمال بالاقتراح"}</button>}
    </div>}
    {w.requests.length > 0 && <ul className="mt-4 space-y-1.5">{w.requests.map(r => <li key={r.id} className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px]">
      <span className="min-w-0 flex-1 truncate" dir="auto">{r.what}</span>
      <button type="button" disabled={busy === r.id} onClick={() => void cancelReq(r.id)} className="shrink-0 text-xs font-medium text-[var(--muted)] hover:text-[var(--danger)]">سحب الطلب</button></li>)}</ul>}
  </section>;

  /* ── the selected day ── */
  const dayCard = <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
    <DayStrip days={w.days} today={w.today} day={sel.date} onPick={d => { setDay(d); setOpen(null); }} onDrop={live ? (d, id) => void add(id, d) : undefined} />
    <div className="mb-3 mt-5 flex items-center gap-2">
      <h2 className="es-card-title flex-1">{dayName(sel.date)} {dm(sel.date)}</h2>
      {sel.count > 0 && <span className="text-[12px] text-[var(--muted)]">{sel.done} من {sel.count}{sel.cities.length ? ` · ${sel.cities.join("، ")}` : ""}</span>}
      {sel.opened && sel.date >= w.today && !sel.count && <button type="button" disabled={busy === sel.date} onClick={() => void openDay(sel.date, false)} className="text-xs font-medium text-[var(--muted)] hover:text-[var(--danger)]">إغلاق اليوم</button>}
    </div>
    {sel.closed ? <div className="rounded-2xl bg-[var(--surface-2)] p-4 text-center">
      <p className="text-sm text-[var(--ink-soft)]">يوم عطلة</p>
      {sel.date >= w.today && <button type="button" disabled={busy === sel.date} onClick={() => void openDay(sel.date, true)} className="es-btn-soft mt-3 !bg-[var(--surface)]">فتح اليوم</button>}
    </div> : dayItems.length ? <ul className="space-y-2">{dayItems.map(row)}</ul>
      : <p className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--muted)]">لا توجد زيارات في هذا اليوم</p>}
  </section>;

  /* ── month progress per class ── */
  const month = <section className="es-card es-card-in" style={{ animationDelay: "90ms" }}>
    <h2 className="es-card-title mb-3">زياراتي هذا الشهر</h2>
    <div className="space-y-3">{w.classes.map(c => <div key={c.cls}>
      <div className="mb-1.5 flex items-baseline justify-between text-[12.5px]"><span className="text-[var(--ink-soft)]">فئة {c.cls} <span className="text-[var(--muted)]">· {c.doctors} طبيب</span></span><b className="font-medium tabular-nums text-[var(--ink)]">{c.done}/{c.required}</b></div>
      <Track value={c.done} max={c.required} /></div>)}</div>
  </section>;

  /* ── doctors still due this month ── */
  const dueCard = <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
    <div className="mb-3 flex items-center gap-2"><h2 className="es-card-title flex-1">أطباء مستحقون</h2><span className="text-[12px] tabular-nums text-[var(--muted)]">{w.due.length}</span></div>
    <input ref={searchRef} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو العيادة أو المدينة" aria-label="بحث في الأطباء المستحقين"
      className="h-11 w-full rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" />
    <div className="es-tabs mt-2.5">{["", "A", "B", "C"].map(c => <button key={c} type="button" aria-pressed={cls === c} onClick={() => setCls(c)} className="es-tabpill !h-9 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">{c ? `فئة ${c}` : "الكل"}</button>)}</div>
    <ul className="mt-3 space-y-1.5">{shown.map(d => {
      const isOpen = open?.kind === "add" && open.id === d.doctor_id;
      return <li key={d.doctor_id} draggable={live} onDragStart={e => e.dataTransfer.setData("text/doctor", d.doctor_id)} className="rounded-2xl bg-[var(--surface-2)] p-2.5">
        <div className="flex items-center gap-2.5">
          <ClassMark cls={d.cls} size="sm" fallback="C" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{d.name}</div>
            <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[d.clinic, d.city].filter(Boolean).join(" · ")}</div>
            <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11.5px]"><span className="tabular-nums text-[var(--ink-soft)]">{d.done}/{d.required} هذا الشهر</span>{d.reason && <span className="truncate text-[var(--muted)]">{d.reason}</span>}</div>
          </div>
          {d.planned ? <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE.ok}`}>{dayName(d.planned)}</span>
            : live && <button type="button" aria-expanded={isOpen} aria-label={`أضف ${d.name} إلى يوم`} onClick={() => setOpen(isOpen ? null : { id: d.doctor_id, kind: "add" })} className="es-iconbtn es-iconbtn-sm !bg-[var(--surface)] text-lg">＋</button>}
        </div>
        {isOpen && picker(openDays, date => void add(d.doctor_id, date), d.doctor_id)}
      </li>;
    })}</ul>
    {!shown.length && <p className="py-4 text-center text-sm text-[var(--muted)]">{w.due.length ? "لا توجد نتائج" : "أكملت زيارات هذا الشهر"}</p>}
    {!more && !q && !cls && due.length > shown.length && <button type="button" onClick={() => setMore(true)} className="mt-2 w-full pt-2 text-center text-xs font-medium text-[var(--accent-text)]">عرض الكل ({due.length})</button>}
  </section>;

  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
    <div className="min-w-0 space-y-4">{banner}{hero}{dayCard}</div>
    <div className="min-w-0 space-y-4">{month}{dueCard}</div>
  </div>;
}
