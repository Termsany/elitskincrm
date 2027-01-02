"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { L } from "@/lib/fmt";
import { DEFAULT_EVERY, EVERY_OPTIONS, daysWord, doctorsWord, sinceText, type FocusDoctor, type FocusState } from "@/lib/focus-core";

const TAG: Record<FocusState, { text: string; cls: string }> = {
  late: { text: "متأخر", cls: "bg-[var(--warn)] text-white" },
  soon: { text: "قرّب موعده", cls: "border border-[var(--warn)] text-[var(--warn)]" },
  ok: { text: "في موعده", cls: "bg-[var(--surface-2)] text-[var(--ink-soft)]" },
};
const date = (d: string) => new Intl.DateTimeFormat(L, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const field = "min-h-11 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-[14px] text-[var(--ink)]";

type Found = { id: string; name: string; clinic_name: string; city: string; classification: string };

/** The owner's picker: search all doctors, tick several, add them with one interval. */
function Picker({ have, onAdd, onClose }: { have: Set<string>; onAdd: (ids: string[], every: number) => Promise<boolean>; onClose: () => void }) {
  const [q, setQ] = useState(""), [cls, setCls] = useState(""), [found, setFound] = useState<Found[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set()), [every, setEvery] = useState(DEFAULT_EVERY), [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/doctors?limit=100&q=${encodeURIComponent(q)}&classification=${cls}`).then(r => r.ok ? r.json() : Promise.reject())
        .then(j => { if (live) setFound(j.doctors); }).catch(() => { if (live) setFound([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, cls]);
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  return (
    <section className="es-card" aria-label="إضافة أطباء للقائمة">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="es-card-title me-auto">اختار الأطباء</h2>
        <button type="button" className="es-btn-soft" onClick={onClose}>إغلاق</button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <input className={`${field} min-w-0 flex-1`} value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث باسم الطبيب أو العيادة أو المدينة" aria-label="بحث عن طبيب" autoFocus />
        <select className={field} value={cls} onChange={e => setCls(e.target.value)} aria-label="تصنيف الطبيب">
          <option value="">كل التصنيفات</option><option value="A">A</option><option value="B">B</option><option value="C">C</option>
        </select>
      </div>
      <ul className="mt-3 max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
        {found === null && <li className="py-3 text-sm text-[var(--muted)]">جاري البحث…</li>}
        {found?.length === 0 && <li className="py-3 text-sm text-[var(--muted)]">لا يوجد طبيب بهذا البحث.</li>}
        {found?.map(d => (
          <li key={d.id}>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 py-1.5">
              <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={have.has(d.id) || picked.has(d.id)} disabled={have.has(d.id)} onChange={() => toggle(d.id)} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-[var(--ink)]" dir="auto">{d.name}</span>
                <span className="block truncate text-[12px] text-[var(--muted)]">{[d.clinic_name, d.city, d.classification].filter(Boolean).join("، ")}{have.has(d.id) ? "، في القائمة" : ""}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[13px] text-[var(--ink-soft)]">يتزار كل
          <select className={field} value={every} onChange={e => setEvery(Number(e.target.value))}>{EVERY_OPTIONS.map(n => <option key={n} value={n}>{daysWord(n)}</option>)}</select>
        </label>
        <button type="button" className="es-btn-accent ms-auto disabled:opacity-50" disabled={!picked.size || busy}
          onClick={async () => { setBusy(true); if (await onAdd([...picked], every)) onClose(); setBusy(false); }}>
          {picked.size ? `أضف ${doctorsWord(picked.size)}` : "أضف للقائمة"}
        </button>
      </div>
    </section>
  );
}

/** «أطباء التركيز»: a tab of the doctors page. The owner edits the list; the sales manager and the reps follow it. */
export default function FocusTab({ canEdit, isRep }: { canEdit: boolean; isRep: boolean }) {
  const [list, setList] = useState<FocusDoctor[] | null>(null), [err, setErr] = useState("");
  const [filter, setFilter] = useState<"all" | FocusState | "asks">("all"), [open, setOpen] = useState(""), [picking, setPicking] = useState(false), [confirm, setConfirm] = useState("");
  const load = useCallback(() => fetch("/api/focus", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject())
    .then(j => { setList(j.doctors); setErr(""); }).catch(() => setErr("تعذر تحميل القائمة.")), []);
  useEffect(() => { void load(); }, [load]);
  const send = async (url: string, method: string, body?: unknown) => {
    const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    if (!r?.ok) { setErr("لم يتم الحفظ. حاول مرة أخرى."); return false; }
    await load(); return true;
  };

  if (!list) return err ? <div className="es-card text-center text-sm">{err} <button type="button" className="es-btn-soft" onClick={() => void load()}>إعادة المحاولة</button></div>
    : <div className="space-y-3"><div className="es-shimmer h-20 rounded-3xl" /><div className="es-shimmer h-32 rounded-3xl" /></div>;

  const count = (s: FocusState) => list.filter(d => d.state === s).length, asked = list.filter(d => d.asks.length).length;
  const chips = [["all", "الكل", list.length], ["late", "متأخر", count("late")], ["soon", "قرّب موعده", count("soon")], ["ok", "في موعده", count("ok")], ["asks", "عندهم طلبات", asked]] as const;
  const shown = list.filter(d => filter === "all" || (filter === "asks" ? d.asks.length > 0 : d.state === filter));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="me-auto text-[20px] font-semibold text-[var(--ink)]">
          {!list.length ? "القائمة فاضية" : count("late") ? `${doctorsWord(count("late"))} متأخرين من ${list.length}` : `كل أطباء القائمة (${list.length}) في موعدهم`}
        </h2>
        {canEdit && !picking && <button type="button" className="es-btn-accent" onClick={() => setPicking(true)}>أضف أطباء</button>}
      </div>
      {err && <p className="text-sm font-medium text-[var(--warn)]" role="alert">{err}</p>}
      {picking && <Picker have={new Set(list.map(d => d.id))} onClose={() => setPicking(false)} onAdd={(doctorIds, everyDays) => send("/api/focus", "POST", { doctorIds, everyDays })} />}
      {!list.length ? <div className="es-card text-sm text-[var(--ink-soft)]">{canEdit ? "اضغط «أضف أطباء» واختار الأطباء اللي عاوز المناديب يركزوا عليهم." : "لسه ما اتحطش أطباء في القائمة."}</div> : <>
        <div className="flex flex-wrap gap-2" role="group" aria-label="تصفية القائمة">
          {chips.map(([id, label, n]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
              className={`min-h-11 rounded-full px-4 text-[13px] font-medium tabular-nums ${filter === id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink-soft)] ring-1 ring-[var(--border)]"}`}>{label} {n}</button>
          ))}
        </div>
        {!shown.length && <p className="es-card text-sm text-[var(--muted)]">لا يوجد أطباء في هذا التصنيف.</p>}
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map(d => {
            const isOpen = open === d.id;
            return (
              <li key={d.id} className="es-card">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/doctors/${d.id}`} className="es-card-title block truncate" dir="auto">{d.name}</Link>
                    <div className="es-card-sub truncate">{[d.clinic, d.city, d.cls && `تصنيف ${d.cls}`].filter(Boolean).join("، ")}</div>
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold ${TAG[d.state].cls}`}>{TAG[d.state].text}</span>
                </div>
                <p className="mt-3 text-[14px] text-[var(--ink)]">
                  <b className="font-semibold">{sinceText(d.days)}</b>{d.last ? `، ${d.lastRep}، ${date(d.last)}` : ""}
                </p>
                <p className="text-[12px] text-[var(--muted)]">المطلوب زيارة كل {daysWord(d.every)}</p>
                {d.asks.length > 0 && <p className="mt-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[13px] text-[var(--ink)]"><b className="font-semibold text-[var(--warn)]">طلبه:</b> {d.asks[0].text} ({date(d.asks[0].day)}){d.asks.length > 1 ? `، و${d.asks.length - 1} قبله` : ""}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="es-btn-soft" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? "" : d.id)}>{isOpen ? "إخفاء الزيارات" : `الزيارات (${d.visits.length})`}</button>
                  {isRep && <Link href={`/visits/new?doctorId=${d.id}`} className="es-btn-accent">سجّل زيارة</Link>}
                  {canEdit && <>
                    <select className={`${field} ms-auto`} value={d.every} aria-label={`كل كم يوم يتزار ${d.name}`} onChange={e => void send("/api/focus", "PATCH", { doctorId: d.id, everyDays: Number(e.target.value) })}>
                      {[...new Set([...EVERY_OPTIONS, d.every])].sort((a, b) => a - b).map(n => <option key={n} value={n}>كل {daysWord(n)}</option>)}
                    </select>
                    {confirm === d.id
                      ? <button type="button" className="es-btn-navy" onClick={() => { setConfirm(""); void send(`/api/focus?doctorId=${d.id}`, "DELETE"); }} onBlur={() => setConfirm("")} autoFocus>تأكيد الحذف</button>
                      : <button type="button" className="es-btn-soft" onClick={() => setConfirm(d.id)}>شيل من القائمة</button>}
                  </>}
                </div>
                {isOpen && <ul className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
                  {!d.visits.length && <li className="text-[13px] text-[var(--muted)]">لا توجد زيارات في آخر 90 يوم.</li>}
                  {d.visits.map(v => (
                    <li key={v.id} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[13px] text-[var(--ink)]">
                      <div className="font-semibold">{date(v.day)}، {v.rep}{v.outcome ? `، ${v.outcome}` : ""}</div>
                      {v.note && <div className="mt-0.5 whitespace-pre-line" dir="auto">{v.note}</div>}
                      {v.ask && <div className="mt-0.5 font-medium text-[var(--warn)]">طلب: {v.ask}</div>}
                      {v.nextDay && <div className="mt-0.5 text-[var(--muted)]">متابعة {date(v.nextDay)}{v.nextNote ? `: ${v.nextNote}` : ""}</div>}
                    </li>
                  ))}
                </ul>}
              </li>
            );
          })}
        </ul>
      </>}
    </div>
  );
}
