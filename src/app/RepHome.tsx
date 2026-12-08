"use client";
import { num, L } from "@/lib/fmt";
import { greeting } from "@/lib/riyadh-day";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import RepSmartCard from "@/components/smart/RepSmartCard";
import HrHomeCard from "@/components/hr/HrHomeCard";
import CustodyHomeCard from "@/components/CustodyHomeCard";
import CoachingHomeCard from "@/components/coaching/CoachingHomeCard";
import { Delta, KpiTile, QuickFab } from "./admin/DashParts";
import type { RepWeek } from "@/lib/plan-week";
import { RepStyles, SmartStrip, WeekStrip, TasksCard, RecentVisits, type TaskRow, type RecentRow } from "./RepParts";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import CheckinCard from "./CheckinCard";

type PlanItem = { id: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; phone: string | null; classification: string | null; note: string | null; done: boolean; done_at: string | null };
type Home = {
  today: string; name: string; plan: PlanItem[]; followups: number; lateA: number; lateCount: number;
  late: Array<{ id: string; name: string; clinic: string; city: string; classification: string; overdue_days: number }>;
  pace: { target: number; mtd: number; projected: number; pct: number | null; day: number; days: number } | null;
  planShare: { target: number; actual: number; items: Array<{ item: string; qty: number; revenue: number }> } | null;
  trend: Array<{ month: string; value: number }>; byProduct: Array<{ name: string; value: number }>;
  tasks: { open: number; late: number };
  nextBrief: { doctor_id: string; days: number | null; note: string | null; why: string | null } | null; taskList: TaskRow[]; recent: RecentRow[]; office: number; nextWeek: { start: string; plan: { id: string; status: string; visits: number } | null };
};
const PRI: Record<string, { box: string; btn: string; bar: string }> = {
  A: { box: "bg-[var(--surface-2)]", btn: "bg-[var(--accent)] text-[var(--accent-ink)]", bar: "var(--danger)" },
  B: { box: "bg-[var(--surface-2)]", btn: "bg-[var(--accent)] text-[var(--accent-ink)]", bar: "var(--warn)" },
};
const PRI_DEFAULT = { box: "bg-[var(--surface-2)]", btn: "bg-[var(--accent)] text-[var(--accent-ink)]", bar: "var(--ink-soft)" };
const CLS: Record<string, string> = { A: "bg-[var(--accent-soft)] text-[var(--accent-text)]", B: "bg-[var(--accent-soft)] text-[var(--accent-text)]", C: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]" };
const card = "es-card-in rounded-[24px] bg-[var(--surface)]";

function useCount(v: number, ms = 900) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setN(v); return; }
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const p = Math.min(1, (t - t0) / ms); setN(v * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [v, ms]);
  return n;
}
const Title = ({ t, right }: { icon?: string; t: string; right?: React.ReactNode }) => <div className="mb-4 flex items-center gap-2.5">
  <h2 className="es-card-title min-w-0 flex-1 truncate">{t}</h2>{right}</div>;

/** Rep home: the day at a glance, today's route, smart suggestions, month target, late doctors; leave & next week on the side. */
export default function RepHome() {
  const toast = useToast();
  const [d, setD] = useState<Home | null>(null); const [err, setErr] = useState(false);
  const [week, setWeek] = useState<RepWeek | null>(null);
  const [allPlan, setAllPlan] = useState(false); const [added, setAdded] = useState<string[]>([]); const [busy, setBusy] = useState("");
  const load = () => fetch("/api/my/home", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject()).then(setD).catch(() => setErr(true));
  useEffect(() => { void load(); fetch("/api/plans/week", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(setWeek).catch(() => {}); }, []);

  const groups = useMemo(() => {
    const g = new Map<string, PlanItem[]>(); for (const p of d?.plan || []) { const c = p.city || "بدون مدينة"; g.set(c, [...(g.get(c) || []), p]); }
    return [...g.entries()];
  }, [d]);
  const mtd = useCount(d?.pace?.mtd || 0);
  if (err && !d) return <div className={`${card} p-8 text-center text-sm`}>تعذر تحميل يومك <button onClick={() => { setErr(false); void load(); }} className="mr-2 rounded-xl bg-[var(--accent)] px-3 py-1.5 font-semibold text-[var(--accent-ink)]">إعادة المحاولة</button></div>;
  if (!d) return <div className="space-y-4"><div className="es-shimmer h-56 rounded-[28px]" /><div className="es-shimmer h-72 rounded-[28px]" /></div>;

  const total = d.plan.length, done = d.plan.filter(p => p.done).length, next = d.plan.find(p => !p.done);
  const hello = greeting();
  const dateLabel = new Intl.DateTimeFormat(L, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d.today}T12:00:00Z`));
  const p = d.pace, pct = p?.pct ?? null, tone = PACE_COLOR[paceStatus(pct)];
  const maxT = Math.max(1, ...d.trend.map(t => t.value));
  const visibleIds = new Set((allPlan ? d.plan : [...d.plan.filter(x => !x.done).slice(0, 4), ...d.plan.filter(x => x.done)].slice(0, 4)).map(x => x.id));
  const wd = new Date(`${d.today}T12:00:00Z`).getUTCDay();

  async function addToPlan(doc: Home["late"][number]) {
    // next working day (Sun–Thu)
    let t = new Date(`${d!.today}T12:00:00Z`); do { t = new Date(t.getTime() + 864e5); } while (t.getUTCDay() === 5 || t.getUTCDay() === 6);
    setBusy(doc.id);
    const r = await fetch("/api/agenda/plan-items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doctorId: doc.id, date: t.toISOString().slice(0, 10) }) });
    const j = await r.json().catch(() => null); setBusy("");
    if (!r.ok && r.status !== 202) { toast(j?.error || "تعذر الإضافة", "error"); return; }
    if (r.status === 202) { setAdded(a => [...a, doc.id]); toast("خطتك معتمدة — أُرسل طلب إلى المدير لإضافته", "info"); return; }
    setAdded(a => [...a, doc.id]); toast(`أُضيف ${doc.name} إلى خطة ${new Intl.DateTimeFormat(L, { weekday: "long", timeZone: "UTC" }).format(t)}`, "success");
  }
  async function draftWeek() {
    setBusy("week"); const r = await fetch("/api/plans/auto", { method: "POST" }); const j = await r.json().catch(() => null); setBusy("");
    const c = j?.created?.[0]; if (c) { toast(`جُهّزت مسودة ${c.visits} زيارة`, "success"); location.assign(`/plans?planId=${c.plan_id}`); } else toast(j?.skipped?.[0]?.why || "تعذر تجهيز الخطة", "error");
  }

  /* ───── hero: next doctor + today's plan progress ───── */
  const planPct = total ? Math.round(done / total * 100) : null;
  const chip = "rounded-[11px] bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--ink-soft)] transition hover:bg-[var(--surface)]";
  const hero = <section className="es-card es-hero es-card-in flex flex-col col-span-2 xl:row-span-2" aria-labelledby="next-h">
    <div className="flex items-start justify-between gap-3">
      <div><h2 id="next-h" className="es-card-title">{next ? "الزيارة التالية" : "يومك"}</h2><div className="es-card-sub mt-0.5">{dateLabel}</div></div>
      <a href={total ? "#today-plan" : "/plans"} aria-label={total ? "خطة اليوم" : "افتح الخطة"} className="es-iconbtn"><Icon name="expand" size={17} /></a>
    </div>
    {next ? <div className="mt-5 min-w-0">
      <Delta label={next.classification ? `فئة ${next.classification}` : "من خطة اليوم"} value={d.nextBrief && d.nextBrief.doctor_id === next.doctor_id && d.nextBrief.days !== null ? `${d.nextBrief.days} يوم` : undefined} />
      <div className="mt-2 truncate text-[30px] font-light leading-tight tracking-tight text-[var(--ink)] sm:text-[34px]" dir="auto">{next.doctor_name}</div>
      <div className="mt-1 truncate text-[13px] text-[var(--muted)]" dir="auto">{[next.clinic_name, next.city].filter(Boolean).join(" · ")}</div>
      {d.nextBrief && d.nextBrief.doctor_id === next.doctor_id && (d.nextBrief.why || d.nextBrief.days !== null || d.nextBrief.note) && <div className="mt-3 max-w-xl rounded-2xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-3.5 py-2.5 text-[12px] leading-5 text-[var(--ink-soft)]">
        {d.nextBrief.days !== null && <div>آخر زيارة منذ <b className="font-semibold text-[var(--ink)]">{d.nextBrief.days}</b> يوم</div>}
        {d.nextBrief.why && <div className="font-medium text-[var(--accent-text)]">{d.nextBrief.why}</div>}
        {d.nextBrief.note && <div className="line-clamp-2 text-[var(--muted)]" dir="auto">«{d.nextBrief.note}»</div>}</div>}
    </div> : <div className="mt-5 min-w-0">
      <Delta label={total ? "اكتملت الخطة" : "لا توجد خطة معتمدة اليوم"} tone={total ? "up" : "flat"} />
      <div className="mt-2 text-[28px] font-light leading-tight text-[var(--ink)]">{total ? "أنجزت جميع زيارات الخطة" : "سجّل زيارة أو جهّز خطتك"}</div>
    </div>}
    <div className="mt-5">
      <div className="mb-2 flex items-baseline justify-between gap-2"><span className="text-[12px] text-[var(--muted)]">خطة اليوم</span><span className="text-[12px] text-[var(--ink-soft)]" dir="rtl">{total ? `${done} من ${total}` : "—"}</span></div>
      <div className="es-capsule !h-11" role="img" aria-label={planPct === null ? "لا توجد خطة معتمدة اليوم" : `أُنجز ${planPct}% من خطة اليوم`}><i style={{ width: `${planPct ?? 0}%` }} />{planPct !== null && planPct > 0 && <span className="absolute inset-y-0 right-0 flex items-center px-3.5 text-[12.5px] font-medium text-[var(--accent-ink)]" dir="ltr">{planPct}%</span>}</div>
    </div>
    <div className="mt-4 flex flex-wrap gap-1.5">
      {d.followups > 0 && <span className={chip}>أطباء للمتابعة: {d.followups}</span>}
      {d.lateA > 0 && <a href="#late-doctors" className={`${chip} text-[var(--danger)]`}>{d.lateA} طبيب فئة A متأخر</a>}
      <Link href="/my/office-time" className={chip}>{d.office ? `${Math.round(d.office / 6) / 10} ساعة مكتبي` : "＋ وقت مكتبي / اجتماع"}</Link>
      <Link href="/reports/monthly" className={chip}>تقريري الشهري</Link>
      {d.tasks.open > 0 && <Link href="/work" className={chip}>{d.tasks.open} مهمة{d.tasks.late ? ` · ${d.tasks.late} متأخرة` : ""}</Link>}
    </div>
    <div className="mt-auto flex gap-2 pt-5">
      {next ? <>
        <Link href={`/visits/new?doctorId=${next.doctor_id}`} className="es-btn-accent min-h-12 flex-1">ابدأ الزيارة<span aria-hidden><Icon name="chevron-left" size={16} /></span></Link>
        {next.phone && <a href={`tel:${next.phone}`} aria-label={`اتصل بـ ${next.doctor_name}`} className="es-btn-soft min-h-12 w-12 !px-0"><Icon name="phone" size={19} /></a>}
      </> : <Link href="/visits/new" className="es-btn-accent min-h-12 flex-1">＋ تسجيل زيارة</Link>}
      <a href={total ? "#today-plan" : "/plans"} className="es-btn-soft min-h-12">{total ? "خطة اليوم" : "افتح الخطة"}</a>
    </div>
  </section>;

  /* ───── KPI tiles ───── */
  const wk = week?.kpi, wdays = week?.days || [];
  const salesPct = p && p.target > 0 ? Math.round(p.mtd / p.target * 100) : null;
  const tiles = <>
    <KpiTile href="#today-plan" label="زيارات اليوم" delay={40} value={done} unit={total ? `من ${total}` : "زيارة"}
      delta={total ? { label: "المتبقي", value: String(total - done), tone: total - done ? "flat" : "up" } : { label: "لا توجد خطة اليوم", tone: "flat" }}
      spark={wdays.length > 1 ? wdays.map(x => x.done) : undefined} />
    <KpiTile href={week ? `/plans?start=${week.start}` : "/plans"} label="زيارات الأسبوع" delay={90} value={wk ? wk.done : "—"} unit={wk ? `من ${wk.planned}` : undefined}
      delta={wk ? { label: "الخطة", value: `${wk.planned}`, tone: "up" } : undefined} spark={wdays.length > 1 ? wdays.map(x => x.count) : undefined} sparkMuted />
    <KpiTile href={week ? `/plans?start=${week.start}` : "/plans"} label="الالتزام بالخطة" delay={140} value={wk ? wk.rate : "—"} unit="%"
      delta={wk ? (wk.missed ? { label: "زيارات فائتة", value: String(wk.missed), tone: "down" } : { label: "لا توجد زيارات فائتة", tone: "up" }) : undefined}
      foot={wk && wk.aPlanned ? `أطباء فئة A: ${wk.aDone}/${wk.aPlanned}` : undefined} />
    <KpiTile href="/sales" label="مبيعات الشهر" delay={190} value={num(mtd)} unit="ر.س" fit spark={d.trend.length > 1 ? d.trend.map(t => t.value) : undefined}
      delta={salesPct !== null ? { label: "من الهدف", value: `${salesPct}%`, tone: salesPct >= Math.round(p!.day / p!.days * 100) ? "up" : "down" } : { label: "لم يُحدَّد هدف بعد", tone: "flat" }}
      foot={p && p.target > 0 ? `الهدف ${num(p.target)} ر.س` : undefined} />
  </>;

  /* ───── today's plan ───── */
  const plan = total > 0 && <section id="today-plan" className={`${card} scroll-mt-24 p-4 sm:p-5`} style={{ animationDelay: "60ms" }}>
    <Title icon="calendar" t="خطة اليوم" right={<span className="text-[11.5px] text-[var(--muted)]">{total} زيارات · {groups.map(g => g[0]).join(" و")}</span>} />
    {groups.map(([city, rows]) => { const shown = rows.filter(r => visibleIds.has(r.id)); if (!shown.length) return null;
      return <div key={city} className="mb-1">
        {groups.length > 1 && <div className="mb-1 mt-2 flex items-center gap-2 text-[11px] font-semibold text-[var(--muted)]"><Icon name="map" size={13} />{city}<span className="h-px flex-1 bg-[var(--border)]" /></div>}
        <ol className="relative space-y-1 before:absolute before:bottom-3 before:right-[19px] before:top-3 before:w-0.5 before:bg-[var(--border)]">
          {shown.map(r => { const isNext = next?.id === r.id;
            return <li key={r.id} className={`relative flex items-center gap-3 rounded-2xl px-1.5 py-2 transition ${isNext ? "bg-[var(--surface-2)]" : ""} ${r.done ? "opacity-60" : ""}`}>
              <span className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${r.done ? "bg-[var(--surface-3)] text-[var(--ink-soft)]" : isNext ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>{r.done ? <Icon name="check" size={14} /> : d.plan.indexOf(r) + 1}</span>
              <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5"><b className="truncate text-sm font-medium" dir="auto">{r.doctor_name}</b>{r.classification && <span className={`shrink-0 rounded-md px-1.5 text-[10px] font-semibold ${CLS[r.classification] || "bg-[var(--surface-2)]"}`}>{r.classification}</span>}</div>
                <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{r.done ? `أُنجزت ${r.done_at || ""}` : isNext ? "التالية" : r.clinic_name}{r.done || isNext ? ` · ${r.clinic_name || ""}` : ""}</div></div>
              {!r.done && <Link href={`/visits/new?doctorId=${r.doctor_id}`} className={`shrink-0 rounded-xl px-3 py-2 text-[11.5px] font-semibold transition ${isNext ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>زيارة</Link>}
            </li>; })}
        </ol>
      </div>; })}
    {total > 4 && <button type="button" onClick={() => setAllPlan(!allPlan)} className="mt-2 w-full border-t border-[var(--border)] pt-3 text-center text-xs font-semibold text-[var(--accent-text)]">{allPlan ? "أقل ▴" : `عرض الكل (${total}) ▾`}</button>}
  </section>;

  /* ───── month target ───── */
  const target = <section className={`${card} p-4 sm:p-5`} style={{ animationDelay: "120ms" }}>
    <Title icon="trophy" t="هدفي هذا الشهر" right={<Link href="/sales" className="text-[11.5px] font-semibold text-[var(--accent-text)]">التفاصيل ‹</Link>} />
    <div className="flex flex-wrap items-baseline"><span className="es-num es-num-md">{num(mtd)}</span><span className="es-unit">ر.س{p?.target ? ` من ${num(p.target)}` : ""}</span></div>
    {p && p.target > 0 ? <>
      <div className="relative mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
        <div className="absolute inset-y-0 right-0 rounded-full opacity-25 transition-all duration-1000" style={{ width: `${Math.min(100, p.projected / p.target * 100)}%`, background: tone }} />
        <div className="absolute inset-y-0 right-0 rounded-full transition-all duration-1000" style={{ width: `${Math.min(100, p.mtd / p.target * 100)}%`, background: tone }} />
        <div className="absolute inset-y-0 w-0.5 bg-[var(--accent)]" style={{ right: `${Math.round(p.day / p.days * 100)}%` }} title="موقعك المطلوب اليوم" />
      </div>
      <div className="mt-2 text-[12.5px] font-semibold" style={{ color: tone }}>{pct !== null && pct >= 100 ? `بهذا المعدل ستُغلق الشهر على ${num(p.projected)} ر.س (${pct}%)` : `بهذا المعدل ستُغلق الشهر على ${num(p.projected)} ر.س (${pct}%) — يلزم ${num(Math.max(0, p.target - p.mtd))} إضافية`}</div>
    </> : <div className="mt-2 text-[12px] text-[var(--muted)]">لم يُحدَّد لك هدف هذا الشهر بعد</div>}
    <div className="mt-4 flex h-16 items-end gap-1.5" aria-label="مبيعات آخر 6 شهور">{d.trend.map((t, i) => <div key={t.month} className="group flex flex-1 flex-col items-center gap-1" title={`${num(t.value)} ر.س`}>
      <div className={`w-full max-w-9 transition-all duration-700 ${i === d.trend.length - 1 ? "es-bar es-bar-on" : "es-bar"}`} style={{ height: `${Math.max(4, t.value / maxT * 52)}px` }} />
      <span className="text-[9.5px] text-[var(--muted)]">{new Intl.DateTimeFormat(L, { month: "short", timeZone: "UTC" }).format(new Date(`${t.month}-15T12:00:00Z`))}</span></div>)}</div>
    {d.planShare && <div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-3">
      <div className="flex items-baseline justify-between gap-2 text-[12.5px] font-semibold"><span className="text-[var(--ink)]">هدفك هذا الشهر</span><span><b className="text-[var(--ink)]">{num(d.planShare.actual)}</b> <span className="font-normal text-[var(--muted)]">من {num(d.planShare.target)} ر.س</span></span></div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface)]"><div className="h-full rounded-full bg-[var(--accent-strong)]" style={{ width: `${Math.min(100, d.planShare.actual / d.planShare.target * 100)}%` }} /></div>
      <div className="mt-2 flex flex-wrap gap-1.5">{d.planShare.items.map(x => <span key={x.item} className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px]" dir="auto">{x.item} <b className="text-[var(--ink)]">{Math.round(x.qty)} قطعة</b></span>)}</div>
    </div>}
    {d.byProduct.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{d.byProduct.map(b => <span key={b.name} className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[11px]">{b.name} <b className="text-[var(--ink)]">{num(b.value)}</b></span>)}</div>}
  </section>;

  /* ───── late doctors ───── */
  const late = d.late.length > 0 && <section id="late-doctors" className={`${card} scroll-mt-24 p-4 sm:p-5`} style={{ animationDelay: "180ms" }}>
    <Title icon="doctors" t="أطباء يحتاجون زيارة" right={<Link href="/doctors?tag=late" className="text-[11.5px] font-semibold text-[var(--accent-text)]">الكل ({d.lateCount}) ‹</Link>} />
    <ul className="grid gap-2.5 sm:grid-cols-2">{d.late.map(x => { const pr = PRI[x.classification] || PRI_DEFAULT; return <li key={x.id} className={`relative flex items-center gap-2.5 overflow-hidden rounded-2xl p-2.5 pr-3.5 transition ${pr.box}`}><span className="absolute inset-y-3 right-0 w-[3px] rounded-l-full" style={{ background: pr.bar }} />
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">{x.name.replace(/^د\.?\s*/, "").trim()[0] || "د"}</span>
      <div className="min-w-0 flex-1"><b className="block truncate text-sm font-medium" dir="auto">{x.name}</b><span className="block truncate text-[11px] text-[var(--muted)]" dir="auto">{[x.clinic, x.city].filter(Boolean).join(" · ")}</span>
        <span className="text-[11px] font-semibold" style={{ color: pr.bar }}>متأخر {x.overdue_days} يوم{x.classification ? ` · فئة ${x.classification}` : ""}</span></div>
      <button type="button" disabled={busy === x.id || added.includes(x.id)} onClick={() => void addToPlan(x)} title="أضفه إلى خطة أول يوم عمل قادم" aria-label={`أضف ${x.name} إلى الخطة`}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg font-semibold transition ${added.includes(x.id) ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>{added.includes(x.id) ? <Icon name="check" size={16} /> : "+"}</button>
      <Link href={`/visits/new?doctorId=${x.id}`} className={`shrink-0 rounded-xl px-3.5 py-2.5 text-[12px] font-semibold transition active:scale-95 ${pr.btn}`}>زيارة</Link>
    </li>; })}</ul>
  </section>;

  /* ───── next week ───── */
  const nw = d.nextWeek.plan, nwCard = (nw || (wd >= 3 && wd <= 6)) && <section className={`${card} p-4`} style={{ animationDelay: "240ms" }}>
    <Title icon="plans" t="الأسبوع القادم" />
    {nw?.status === "draft" ? <><p className="text-[12.5px] text-[var(--ink-soft)]">مسودة خطة الأسبوع القادم جاهزة — <b>{nw.visits} زيارة</b> موزعة حسب المنطقة</p>
      <Link href={`/plans?planId=${nw.id}`} className="mt-3 flex min-h-11 items-center justify-center rounded-2xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)]">راجعها وأرسلها ‹</Link></>
      : nw ? <p className="text-[12.5px] text-[var(--ink-soft)]">خطتك للأسبوع القادم ({nw.visits} زيارة) <b>{nw.status === "approved" ? "معتمدة" : "بانتظار الاعتماد"}</b> <Link href={`/plans?planId=${nw.id}`} className="font-semibold text-[var(--accent-text)]">افتحها ‹</Link></p>
      : <><p className="text-[12.5px] text-[var(--ink-soft)]">لم تُعدّ خطة الأسبوع القادم بعد. هل أجهّزها لك من الأطباء المتأخرين والعيادات التي اقترب موعد طلبها؟</p>
        <button type="button" disabled={busy === "week"} onClick={() => void draftWeek()} className="mt-3 flex min-h-11 w-full items-center justify-center rounded-2xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-60">{busy === "week" ? "جاري التجهيز…" : "جهّز الخطة"}</button></>}
  </section>;

  return <div className="space-y-4 pb-24 lg:space-y-5 lg:pb-6">
    <RepStyles />
    <div className="es-card-in flex items-end justify-between gap-3">
      <div><div className="text-[13px] text-[var(--muted)]">{dateLabel}</div><h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-tight text-[var(--ink)] sm:text-[30px]">{hello}، {d.name}</h1></div>
    </div>
    <CheckinCard plan={d.plan} />
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">{hero}{tiles}</div>
    <div className="grid gap-4 lg:gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="min-w-0 space-y-4 lg:space-y-5">
        {plan}
        <SmartStrip week={week} />
        <WeekStrip week={week} />
        <RepSmartCard hidePace hidePlan />
        {target}
        {late}
      </div>
      <aside className="min-w-0 space-y-4 lg:space-y-5">
        <HrHomeCard />
        <CustodyHomeCard />
        <CoachingHomeCard />
        {nwCard}
        <TasksCard tasks={d.taskList} open={d.tasks.open} />
        <RecentVisits rows={d.recent} />
      </aside>
    </div>
    <QuickFab rep />
  </div>;
}
