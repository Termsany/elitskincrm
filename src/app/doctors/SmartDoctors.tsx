"use client";
import { clinicLines, LINE_TEXT, LINE_TONE } from "@/lib/clinic-line";
import { addDays, DAY_AR, nextWeekStart, planDays, weekday } from "@/lib/plan-week-core";
import { riyadhToday } from "@/lib/fmt";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { HubDoctor } from "@/lib/doctors-hub";
import type { ClinicBalance } from "@/lib/clinic-balances";
import { PRIO_ICON, PRIO_TEXT, type Prio, type Tag } from "@/lib/doctor-priority";
import { Icon } from "@/components/Icon";
import { TONE as T } from "@/components/ui";

const short = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const RX: Record<string, string> = { interested: T.ok, neutral: T.mute, not_interested: T.bad };

/** Last 6 calendar months, oldest first, as YYYY-MM. */
export function last6(today: string) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  return Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(y, m - 6 + i, 1)).toISOString().slice(0, 7));
}

type TileDef = { tag: Tag; label: string; sub: string; icon: string; tone: string; on: string };
const TILES: TileDef[] = [
  { tag: "a_late", label: "A المتأخرون", sub: "تجاوزوا موعدهم", icon: "warn", tone: "text-[var(--danger)]", on: "bg-[var(--danger)] text-[var(--surface)]" },
  { tag: "followup", label: "متابعات مستحقة", sub: "اليوم أو فات موعدها", icon: "repeat", tone: "text-[var(--warn)]", on: "bg-[var(--warn)] text-[var(--surface)]" },
  { tag: "hot", label: "مهتمون لم يشتروا", sub: "عُرض عليهم دون طلب", icon: "sparkle", tone: "text-[var(--accent-text)]", on: "bg-[var(--accent)] text-[var(--accent-ink)]" },
  { tag: "reorder", label: "عيادات حان موعد طلبها", sub: "حسب عادتها في دفترة", icon: "products", tone: "text-[var(--warn)]", on: "bg-[var(--warn)] text-[var(--surface)]" },
  { tag: "never", label: "لم تتم زيارتهم إطلاقًا", sub: "فرص جديدة", icon: "flag", tone: "text-[var(--muted)]", on: "bg-[var(--ink)] text-[var(--surface)]" },
];

export function SmartTiles({ counts, active, onPick, loading, compact }: { counts: Record<string, number>; active: string; onPick: (t: Tag | "") => void; loading: boolean; compact?: boolean }) {
  // iPad: one row of chips, so the doctors list starts higher on the screen
  if (compact) return <section aria-label="اليوم" className="flex flex-wrap items-center gap-1.5">
    {TILES.map(t => { const on = active === t.tag; const n = counts[t.tag] ?? 0; return <button key={t.tag} type="button" onClick={() => onPick(on ? "" : t.tag)} aria-pressed={on} title={t.sub}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-3 text-[13px] font-medium transition ${on ? t.on : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]"} ${!n && !on ? "opacity-60" : ""}`}>
      <Icon name={t.icon} size={15} className={on ? "" : t.tone} />{t.label}<b className={`es-num text-[15px] ${on ? "" : t.tone}`}>{loading ? "…" : n}</b></button>; })}
  </section>;
  return (
    <section aria-label="اليوم" className="-mx-1">
      <div className="mb-2 flex items-baseline gap-2 px-1"><h2 className="es-card-title">اليوم</h2>
        {active && <button type="button" onClick={() => onPick("")} className="mr-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--ink)] underline-offset-2 hover:underline">مسح الفلتر<Icon name="x" size={12} /></button>}</div>
      <div className="flex snap-x gap-2 overflow-x-auto px-1 pb-1 md:grid md:grid-cols-3 md:overflow-visible lg:grid-cols-5">
        {TILES.map((t, i) => { const on = active === t.tag; const n = counts[t.tag] ?? 0; return (
          <button key={t.tag} type="button" onClick={() => onPick(on ? "" : t.tag)} aria-pressed={on} style={{ animationDelay: `${i * 45}ms` }}
            className={`es-card-in min-w-[168px] md:min-w-0 snap-start rounded-[20px] p-3.5 text-right transition ${on ? t.on : "bg-[var(--surface)] hover:bg-[var(--surface-2)]"} ${!n && !on ? "opacity-60" : ""}`}>
            <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-sm font-semibold"><Icon name={t.icon} size={16} className={on ? "" : t.tone} />{t.label}</span><b className={`es-num text-2xl leading-none ${on ? "" : t.tone}`}>{loading ? "…" : n}</b></div>
            <div className={`mt-1 text-[10.5px] ${on ? "opacity-90" : "text-[var(--muted)]"}`}>{t.sub}</div>
          </button>); })}
      </div>
    </section>
  );
}

export function SmartCard({ d, p, b, months, today, fav, toggleFav, onOpen, selected, isAdmin, checked, onCheck, onTomorrow, added, onPause, onEdit, monthName, compact }: {
  d: HubDoctor; p: Prio; b: ClinicBalance | null | undefined; months: string[]; today: string; fav: boolean; toggleFav: () => void; onOpen: () => void; selected: boolean; isAdmin: boolean;
  checked: boolean; onCheck: () => void; onTomorrow?: (date?: string) => void; added: boolean; onPause?: (v: boolean) => void; onEdit: () => void; monthName: string; compact?: boolean;
}) {
  const [more, setMore] = useState(false); const [pick, setPick] = useState(false);
  const phone = (d.phone || "").replace(/\s/g, "");
  const seen = new Set(d.months6 || []);
  const line = !b ? null : clinicLines({ due: b.due, days_since: b.last_order ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${b.last_order}T12:00:00Z`)) / 864e5)) : null })[0] || null;
  // the priority line already says "reorder due" — don't say it twice
  const orderLine = line && !(line.tone === "warn" && p.tags.includes("reorder")) ? [LINE_TEXT[line.tone], line.text] : null;
  return (
    <article className={`rounded-[24px] bg-[var(--surface)] transition ${selected ? "ring-2 ring-[var(--accent-strong)]" : ""} ${d.paused ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3 p-4 pb-3">
        <label className="-m-2 grid h-11 w-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" checked={checked} onChange={onCheck} aria-label={`تحديد ${d.name}`} className="h-6 w-6 accent-[var(--accent-strong)]" /></label>
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-right">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs font-semibold ${d.classification === "A" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : d.classification === "B" ? "bg-[var(--accent-soft)] text-[var(--ink)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>{d.classification || "—"}</span>
            <span className="truncate text-base font-semibold text-[var(--ink)]" dir="auto">{d.name}</span>
            {d.in_plan_next && <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${T.warn}`}><Icon name="calendar" size={12} />{short(d.in_plan_next)}</span>}
            {fav && <Icon name="star" size={15} className="text-[var(--warn)]" />}
          </div>
          <div className="mt-0.5 truncate text-xs text-[var(--muted)]" dir="auto">{[d.specialty, d.clinic_name, d.city].filter(Boolean).join(" · ")}</div>
          {d.email && <div className="mt-0.5 truncate text-[11px] text-[var(--accent-text)]" dir="ltr">{d.email}</div>}
          <div className={`mt-2 flex items-start gap-1.5 text-[13px] font-medium leading-6 ${PRIO_TEXT[p.tone]}`}><Icon name={PRIO_ICON[p.icon] || "dots"} size={15} className="mt-1 shrink-0" /><span>{p.reason}</span></div>
          {d.last_note && <div className="mt-1 line-clamp-1 text-[12px] text-[var(--ink-soft)]" dir="auto">«{d.last_note}»</div>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="flex items-center gap-1" aria-label="زيارات آخر 6 أشهر">{months.map((m, i) => { const on = seen.has(m); const cur = i === months.length - 1; return <span key={m} title={m} className={`h-2.5 w-2.5 rounded-full ${on ? "bg-[var(--accent-strong)]" : cur ? "bg-[var(--surface-3)]" : d.days_since === null ? "bg-[var(--surface-3)]" : "bg-[var(--surface)] ring-2 ring-[var(--danger)]"}`} />; })}</span>
            <span className="text-[11px] text-[var(--muted)]">{d.days_since === null ? "لم تتم زيارة" : d.days_since === 0 ? "تمت زيارته اليوم" : `آخر زيارة منذ ${d.days_since} يوم`}</span>
          </div>
          {(d.reactions?.length > 0 || orderLine) && <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {(d.reactions || []).slice(0, 3).map(r => { const c = RX[r.reaction] || RX.neutral; return <span key={r.name} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${c}`} dir="auto">{r.name}</span>; })}
            {orderLine && <span className={`mr-auto text-[11.5px] font-semibold ${orderLine[0]}`}>{orderLine[1]}</span>}
          </div>}
        </button>
      </div>
      <div className="flex items-center gap-2 px-3 pb-3">
        {!isAdmin ? <Link href={`/visits/new?doctorId=${d.id}`} className="es-btn-accent !min-h-11 !rounded-xl !px-4 !text-sm">تسجيل زيارة</Link>
          : <Link href={`/doctors/${d.id}`} className="es-btn-accent !min-h-10 !rounded-xl !px-4 !text-sm">الملف</Link>}
        {onTomorrow && <button type="button" onClick={() => setPick(x => !x)} disabled={added} className={`es-btn-soft !min-h-11 !rounded-xl !px-3 !text-sm ${added ? "es-pop !bg-[var(--accent-soft)] !text-[var(--accent-text)]" : ""}`}>{added ? <><Icon name="check" size={15} />أُضيف إلى الخطة</> : "+ إلى الخطة"}</button>}
        {!compact && phone && <a href={`tel:${phone}`} aria-label="اتصال" className="es-iconbtn"><Icon name="phone" size={18} /></a>}
        {!compact && d.email && <a href={`mailto:${d.email}`} aria-label={`بريد إلكتروني ${d.email}`} title={d.email} className="es-iconbtn"><Icon name="send" size={18} /></a>}
        <button type="button" onClick={() => setMore(x => !x)} aria-expanded={more} aria-label="خيارات أخرى" className="es-iconbtn mr-auto"><Icon name="dots" size={18} /></button>
      </div>
      {pick && !added && onTomorrow && <div className="es-pop mx-3 mb-3 flex flex-wrap gap-1.5 rounded-2xl bg-[var(--accent-soft)] p-2.5">
        {planDays(today).map(day => <button key={day} type="button" onClick={() => { setPick(false); onTomorrow(day); }} className="rounded-xl bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)]">{day === today ? "اليوم" : day === addDays(today, 1) ? "غدًا" : DAY_AR[weekday(day)]} <span className="font-normal text-[var(--muted)]">{Number(day.slice(8, 10))}/{Number(day.slice(5, 7))}</span></button>)}
      </div>}
      {more && <div className="es-pop mx-3 mb-3 flex flex-wrap gap-1.5 rounded-2xl bg-[var(--surface-2)] p-2.5 text-xs font-medium text-[var(--ink)]">
        {compact && phone && <a href={`tel:${phone}`} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--surface)] px-3"><Icon name="phone" size={14} />اتصال</a>}
        {compact && d.email && <a href={`mailto:${d.email}`} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--surface)] px-3"><Icon name="send" size={14} />بريد</a>}
        <button type="button" onClick={toggleFav} className="inline-flex items-center gap-1 rounded-xl bg-[var(--surface)] px-3 py-2"><Icon name="star" size={14} />{fav ? "إزالة من المفضلة" : "إضافة إلى المفضلة"}</button>
        {onPause && <button type="button" onClick={() => onPause(!d.paused)} className="rounded-xl bg-[var(--surface)] px-3 py-2">{d.paused ? `إعادة تفعيله لشهر ${monthName}` : `إيقافه لشهر ${monthName}`}</button>}
        <button type="button" onClick={onEdit} className="rounded-xl bg-[var(--surface)] px-3 py-2">{isAdmin ? "تعديل البيانات" : "طلب تعديل"}</button>
        <Link href={`/doctors/${d.id}`} className="rounded-xl bg-[var(--surface)] px-3 py-2">الملف الكامل</Link>
      </div>}
    </article>
  );
}

/** Rep: how many good candidates there are per city, and one tap to next week's plan (he builds it, or asks for a suggestion, there). */
export function PlanWeekCard({ list, prio, row }: { list: HubDoctor[]; prio: Map<string, Prio>; row?: boolean }) {
  const cand = list.filter(d => !d.paused && !d.in_plan_next && (prio.get(d.id)?.score ?? 0) >= 20);
  const byCity = [...cand.reduce((m, d) => m.set(d.city || "غير محدد", (m.get(d.city || "غير محدد") || 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (!cand.length) return null;
  return (
    <section className={`es-card es-card-in ${row ? "flex items-center gap-3 !py-3" : ""}`}>
      <div className={`flex items-start gap-3 ${row ? "min-w-0 flex-1" : ""}`}><span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="plans" size={20} /></span>
        <div className="min-w-0 flex-1"><div className="es-card-title">خطط أسبوعك</div>
          <div className="mt-0.5 text-xs leading-5 text-[var(--muted)]">لديك <b className="text-[var(--ink)]">{cand.length}</b> طبيب يحتاجون إلى زيارة وليسوا في خطتك: {byCity.map(([c, n]) => `${n} في ${c}`).join("، ")}</div></div></div>
      <Link href={`/plans?start=${nextWeekStart(riyadhToday())}`} className={`es-btn-accent ${row ? "shrink-0" : "mt-3 w-full"}`}>افتح خطة الأسبوع القادم</Link>
    </section>
  );
}

/** Admin: each rep's coverage of A/B/C doctors in the period (doctors the rep visited ÷ all active doctors of the class). */
export function TeamCoverage({ rows, reps }: { rows: HubDoctor[]; reps: Array<{ id: string; name: string }> }) {
  const tot = (c: string) => rows.filter(d => d.classification === c && !d.paused).length || 1;
  if (!reps.length) return null;
  return (
    <section className="es-card">
      <div className="mb-3 es-card-title">تغطية الفريق <span className="text-[11px] font-normal text-[var(--muted)]">(في الفترة)</span></div>
      <div className="space-y-3">{reps.map(r => <div key={r.id}>
        <div className="mb-1 text-xs font-semibold" dir="auto">{r.name}</div>
        <div className="grid grid-cols-3 gap-2">{["A", "B", "C"].map(c => { const n = rows.filter(d => d.classification === c && (d.reps || "").split("، ").includes(r.name)).length; const pct = Math.round(n / tot(c) * 100); return (
          <div key={c}><div className="flex justify-between text-[10px] text-[var(--muted)]"><span>{c}</span><b className="text-[var(--ink)]">{pct}%</b></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className={`es-grow h-full rounded-full ${pct >= 70 ? "bg-[var(--accent-strong)]" : pct >= 40 ? "bg-[var(--warn)]" : "bg-[var(--danger)]"}`} style={{ width: `${Math.max(3, pct)}%` }} /></div></div>); })}</div>
      </div>)}</div>
    </section>
  );
}

type Acc = { status?: string; sales?: { change: number | null }; balance: { unpaid: number; overdue: number; oldest: number | null }; orders: { last: string | null; days_since: number | null; next_expected: string | null }; products: Array<{ item: string; net: number }>; branches?: string[] };
/** Doctor preview: the clinic's Daftra account in three lines. */
export function ClinicMini({ clinicId, clinicName }: { clinicId: string | null; clinicName: string | null }) {
  const [a, setA] = useState<Acc | null | undefined>(undefined);
  useEffect(() => {
    let on = true; setA(undefined);
    const qs = clinicId ? `id=${clinicId}` : clinicName ? `name=${encodeURIComponent(clinicName)}` : "";
    if (!qs) { setA(null); return; }
    fetch(`/api/clinics/account?${qs}`).then(r => r.ok ? r.json() : null).then(j => { if (on) setA(j?.account || null); }).catch(() => { if (on) setA(null); });
    return () => { on = false; };
  }, [clinicId, clinicName]);
  if (a === undefined) return <div className="es-shimmer h-20 rounded-2xl" />;
  if (!a) return null;
  const lines = clinicLines({ status: a.status, days_since: a.orders.days_since, change: a.sales?.change ?? null, top: a.products.map(p => p.item) });
  if (!lines.length) return null;
  return (
    <div className="space-y-1.5">{lines.map(l => <div key={l.text} className={`rounded-xl px-3 py-2 text-[12.5px] font-medium ${LINE_TONE[l.tone]}`} dir="auto">{l.text}</div>)}</div>
  );
}
