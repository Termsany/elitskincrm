"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { OFFICE_KINDS } from "@/lib/office-kinds";
import { riyadhToday, addDays, L } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import { Head, FIELD, TONE } from "@/components/ui";
import EntryTabs from "@/app/visits/new/EntryTabs";

type Entry = { id: string; kind: string; minutes: number; from_time: string | null; to_time: string | null; note: string | null };
type Sum = { day: string; entries: Entry[]; minutes: number; planned: number; base: number; fieldMin: number; expected: number };
const DUR: Array<[string, number]> = [["نصف ساعة", 30], ["ساعة", 60], ["ساعتين", 120], ["3 ساعات", 180], ["نصف يوم", 240], ["يوم كامل", 480]];
const hrs = (m: number) => m % 60 === 0 ? `${m / 60} ساعة` : m < 60 ? `${m} دقيقة` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} ساعة`;

/** Log time that wasn't field work (office, meeting, training…) in three taps, so the day's expected visits shrink with it. */
export default function OfficeTimeClient() {
  const toast = useToast();
  const today = riyadhToday();
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState(""); const [min, setMin] = useState(0);
  const [range, setRange] = useState(false); const [from, setFrom] = useState("09:00"); const [to, setTo] = useState("11:00");
  const [day, setDay] = useState(today); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const [sum, setSum] = useState<Sum | null>(null); const [saved, setSaved] = useState<Sum | null>(null);
  useEffect(() => { fetch(`/api/my/office-time?day=${day}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSum(j)).catch(() => {}); }, [day]);
  const go = (n: number) => window.setTimeout(() => setStep(n), 320);
  const tMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const dur = range ? Math.max(0, tMin(to) - tMin(from)) : min;
  const base = sum?.base || 8, used = sum?.minutes || 0;
  const field = Math.max(0, 480 - Math.min(480, used + dur)), exp = Math.round(base * field / 480);

  async function save() {
    setBusy(true);
    const r = await fetch("/api/my/office-time", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(range ? { kind, from, to, day, note } : { kind, minutes: min, day, note }) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (!r.ok) { toast(j?.error || "تعذر التسجيل", "error"); return; }
    setSum(j); setSaved(j);
  }
  async function remove(id: string) {
    const r = await fetch(`/api/my/office-time?id=${id}`, { method: "DELETE" }); const j = await r.json().catch(() => null);
    if (r.ok) { setSum(j); toast("تم الحذف", "success"); } else toast(j?.error || "تعذر", "error");
  }
  const reset = () => { setSaved(null); setStep(1); setKind(""); setMin(0); setRange(false); setNote(""); };
  const K = OFFICE_KINDS[kind];
  const dayLabel = (d: string) => d === today ? "اليوم" : d === addDays(today, -1) ? "أمس" : new Intl.DateTimeFormat(L, { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

  const tabs = <EntryTabs active="office" />;
  const tile = (on: boolean) => `ot-tap flex flex-col items-center justify-center gap-1.5 rounded-[20px] text-[15px] font-medium transition ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`;
  const stepHead = (n: number, title: string) => <div className="mb-4"><p className="text-xs font-medium text-[var(--accent-text)]">الخطوة {n} من 3</p><h2 className="es-card-title mt-0.5 !text-xl">{title}</h2></div>;

  if (saved) return <div className="mx-auto max-w-xl space-y-3">
    {tabs}
    <section className="es-hero es-card-in rounded-[24px] p-6 text-center">
      <div className="ot-burst mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"><Icon name="check" size={30} /></div>
      <h2 className="es-card-title mt-4 !text-xl">تم التسجيل</h2>
      <p className="mt-2 text-sm text-[var(--ink-soft)]">{saved.day === today ? "هدفك اليوم" : `هدف ${dayLabel(saved.day)}`} أصبح <b className="text-[var(--ink)]">{saved.expected} زيارات</b> بدلًا من {saved.base}</p>
      <p className="mt-1 text-[12px] text-[var(--muted)]">إجمالي وقتك المكتبي في هذا اليوم: {hrs(saved.minutes)}</p>
      <div className="mt-5 grid grid-cols-2 gap-2"><button type="button" onClick={reset} className="es-btn-soft">+ وقت آخر</button><Link href="/" className="es-btn-accent">الرئيسية</Link></div>
    </section>
    <Style />
  </div>;

  return <div className="mx-auto max-w-xl space-y-3 pb-24">
    {tabs}
    {(kind || dur > 0) && <div className="flex flex-wrap gap-2">
      {kind && <button type="button" onClick={() => setStep(1)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium ${TONE.ok}`}><Icon name={K?.icon || "work"} size={14} />{K?.label}<Icon name="pen" size={12} /></button>}
      {step > 2 && dur > 0 && <button type="button" onClick={() => setStep(2)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium ${TONE.ok}`}><Icon name="time" size={14} />{range ? `${from}–${to}` : hrs(dur)}<Icon name="pen" size={12} /></button>}
    </div>}

    <div key={step} className="ot-in">
      {step === 1 && <section className="es-card">
        {stepHead(1, "أين كنت؟")}
        <div className="grid grid-cols-2 gap-2.5">{Object.entries(OFFICE_KINDS).map(([k, v]) => <button key={k} type="button" onClick={() => { setKind(k); go(2); }}
          className={`${tile(kind === k)} min-h-24`}><Icon name={v.icon} size={24} />{v.label}</button>)}</div>
      </section>}

      {step === 2 && <section className="es-card">
        {stepHead(2, "كم المدة؟")}
        <div className="grid grid-cols-3 gap-2.5">{DUR.map(([l, m]) => <button key={l} type="button" onClick={() => { setRange(false); setMin(m); go(3); }}
          className={`${tile(!range && min === m)} min-h-16`}>{l}</button>)}</div>
        <div className="mt-3 rounded-[20px] bg-[var(--surface-2)] p-3">
          <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-[var(--ink)]">مدة أخرى</span>
            <span className="flex items-center gap-2"><button type="button" aria-label="أقل" onClick={() => { setRange(false); setMin(m => Math.max(15, (m || 60) - 15)); }} className="es-iconbtn !bg-[var(--surface)] text-lg">−</button>
              <b className="min-w-[84px] text-center font-semibold text-[var(--ink)]">{hrs(!range && min ? min : 60)}</b>
              <button type="button" aria-label="أكثر" onClick={() => { setRange(false); setMin(m => Math.min(600, (m || 60) + 15)); }} className="es-iconbtn !bg-[var(--accent)] !text-[var(--accent-ink)] text-lg">+</button></span></div>
          <button type="button" onClick={() => setRange(r => !r)} className="mt-3 flex w-full items-center justify-center gap-1.5 text-sm font-medium text-[var(--accent-text)]"><Icon name="time" size={15} />{range ? "إخفاء من / إلى" : "حدّد من / إلى"}</button>
          {range && <div className="mt-2 grid grid-cols-2 gap-2"><label className="text-[11px] font-medium text-[var(--muted)]">من<input type="time" value={from} onChange={e => setFrom(e.target.value)} className={`${FIELD} mt-1 !h-12 !text-base`} /></label>
            <label className="text-[11px] font-medium text-[var(--muted)]">إلى<input type="time" value={to} onChange={e => setTo(e.target.value)} className={`${FIELD} mt-1 !h-12 !text-base`} /></label></div>}
          <button type="button" disabled={range && dur < 5} onClick={() => { if (!range && !min) setMin(60); setStep(3); }} className="es-btn-accent mt-3 w-full disabled:opacity-40">تأكيد</button>
        </div>
      </section>}

      {step === 3 && <section className="space-y-3">
        <div className="es-card">
          {stepHead(3, "المراجعة والتسجيل")}
          <div className="flex items-center justify-between gap-2"><b className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]"><Icon name={K?.icon || "work"} size={20} />{K?.label}</b><span className={`rounded-full px-3 py-1.5 text-sm font-medium ${TONE.ok}`}>{range ? `${from} – ${to} · ` : ""}{hrs(dur)}</span></div>
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">{[0, 1, 2].map(i => addDays(today, -i)).map(d => <button key={d} type="button" onClick={() => setDay(d)} aria-pressed={day === d} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${day === d ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink-soft)]"}`}>{dayLabel(d)}</button>)}</div>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="ملاحظة (اختياري)" className={`${FIELD} mt-3 !h-12`} />
        </div>
        <div className="es-hero rounded-[24px] p-4">
          <p className="text-[11px] font-medium text-[var(--ink-soft)]">تأثيره على يومك</p>
          <p className="mt-1 font-semibold text-[var(--ink)]">يومك 8 ساعات ← <span className="text-[var(--accent-text)]">{hrs(field) === "0 ساعة" ? "لا يوجد وقت ميداني" : `${hrs(field)} ميداني`}</span></p>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-[var(--surface)]/60"><span className="h-full bg-[var(--accent-strong)] transition-all duration-700" style={{ width: `${field / 480 * 100}%` }} /><span className="h-full bg-[var(--warn)] transition-all duration-700" style={{ width: `${100 - field / 480 * 100}%` }} /></div>
          <div className="mt-1.5 flex justify-between text-[10.5px] text-[var(--ink-soft)]"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--accent-strong)]" />ميداني</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--warn)]" />مكتبي{used ? ` (منها ${hrs(used)} مسجّلة سابقًا)` : ""}</span></div>
          <p className="mt-3 rounded-2xl bg-[var(--surface)]/60 p-3 text-sm text-[var(--ink)]">المتوقع {day === today ? "اليوم" : dayLabel(day)}: <b>{base} زيارات</b> ← <b className="text-[var(--accent-text)]">{exp} زيارات</b>{sum?.planned ? <span className="block text-[11px] text-[var(--muted)]">من خطتك المعتمدة ({sum.planned} زيارة)</span> : null}</p>
        </div>
        <button type="button" disabled={busy || dur < 5 || !kind} onClick={() => void save()} className="es-btn-accent min-h-14 w-full text-base active:scale-[.98] disabled:opacity-50"><Icon name="check" size={18} />{busy ? "جارٍ التسجيل…" : "تسجيل الوقت"}</button>
        <p className="text-center text-[11px] text-[var(--muted)]">يظهر للمدير في خطتك وتقرير الأسبوع</p>
      </section>}
    </div>

    {sum && sum.entries.length > 0 && <section className="es-card">
      <Head className="mb-3" title={`مسجّل ${dayLabel(sum.day)}`}><span className="text-xs font-medium text-[var(--muted)]">{hrs(sum.minutes)} · المتوقع {sum.expected} زيارات</span></Head>
      <ul className="space-y-1.5">{sum.entries.map(e => <li key={e.id} className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
        <Icon name={OFFICE_KINDS[e.kind]?.icon || "work"} size={16} className="text-[var(--ink-soft)]" /><span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">{OFFICE_KINDS[e.kind]?.label || e.kind}{e.note ? <span className="font-normal text-[var(--muted)]"> · {e.note}</span> : null}</span>
        <span className="shrink-0 text-xs font-medium text-[var(--ink)]">{e.from_time ? `${e.from_time}–${e.to_time}` : hrs(e.minutes)}</span>
        <button type="button" onClick={() => void remove(e.id)} aria-label="حذف" className="es-iconbtn es-iconbtn-sm !bg-transparent hover:!text-[var(--danger)]"><Icon name="x" size={15} /></button></li>)}</ul>
    </section>}
    <Style />
  </div>;
}

function Style() {
  return <style>{`
@keyframes ot-in{from{opacity:0;transform:translateX(-18px)}to{opacity:1;transform:none}}
@keyframes ot-burst{0%{transform:scale(.3);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
.ot-in{animation:ot-in .35s cubic-bezier(.2,.8,.2,1) both}.ot-burst{animation:ot-burst .5s ease-out both}
.ot-tap:active{transform:scale(.96)}
@media (prefers-reduced-motion:reduce){.ot-in,.ot-burst{animation:none}}`}</style>;
}
