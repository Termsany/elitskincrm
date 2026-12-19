"use client";
import { L } from "@/lib/fmt";
import { greeting } from "@/lib/riyadh-day";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { RepMonthShare } from "@/lib/targets";
import { heroOf, needsOf, type NeedInput } from "@/lib/rep-home";
import { GoalCard, NeedsCard, PlanList, QuickTiles, RecentShown, card, type PlanItem } from "./RepParts";
import { hm, useCheckins } from "./CheckinCard";
import { useDeviceSetup } from "./DeviceSetup";

type Home = {
  today: string; name: string; plan: PlanItem[]; goal: RepMonthShare | null;
  nextBrief: { doctor_id: string; days: number | null; note: string | null; why: string | null } | null;
  recentShown?: { id: string; name: string; seconds: number }[];
  nextWeek: NeedInput["nextWeek"];
  act: Pick<NeedInput, "tasks" | "followups" | "custody" | "request" | "coaching" | "lateA">;
};

/** Rep home: the next doctor with one-tap check-in, today's plan, his month target, and only what needs his action (setting up this phone included). */
export default function RepHome() {
  const toast = useToast(), router = useRouter();
  const [d, setD] = useState<Home | null>(null); const [err, setErr] = useState(false); const [drafting, setDrafting] = useState(false);
  const load = () => fetch("/api/my/home", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject()).then(setD).catch(() => setErr(true));
  useEffect(() => { void load(); }, []);
  const plan = useMemo(() => d?.plan || [], [d]);
  const c = useCheckins(plan);
  const device = useDeviceSetup();
  const waiting = useMemo(() => new Map(c.rows.map(r => [r.doctor_id, r.at])), [c.rows]);

  if (err && !d) return <div className={`${card} text-center text-sm`}>تعذر تحميل يومك <button onClick={() => { setErr(false); void load(); }} className="mr-2 min-h-11 rounded-xl bg-[var(--accent)] px-3 font-semibold text-[var(--accent-ink)]">إعادة المحاولة</button></div>;
  if (!d) return <div className="space-y-4"><div className="es-shimmer h-12 w-48 rounded-2xl" /><div className="es-shimmer h-64 rounded-[24px]" /><div className="es-shimmer h-72 rounded-[24px]" /></div>;

  const dateLabel = new Intl.DateTimeFormat(L, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d.today}T12:00:00Z`));
  const hero = heroOf(plan, c.rows);
  const needs = needsOf({ ...d.act, weekday: new Date(`${d.today}T12:00:00Z`).getUTCDay(), waiting: c.rows, plan, nextWeek: d.nextWeek });
  if (device.need) needs.unshift(device.need);
  async function draftWeek() {
    setDrafting(true); const r = await fetch("/api/plans/auto", { method: "POST" }); const j = await r.json().catch(() => null); setDrafting(false);
    const x = j?.created?.[0]; if (x) { toast(`جُهّزت مسودة ${x.visits} زيارة`, "success"); router.push(`/plans?planId=${x.plan_id}`); } else toast(j?.skipped?.[0]?.why || "تعذر تجهيز الخطة", "error");
  }
  const checkIn = (p: PlanItem) => c.checkIn({ id: p.doctor_id, name: p.doctor_name, clinic_name: p.clinic_name });

  /* ───── top: the next doctor and «تسجيل حضور» ───── */
  const big = "es-btn-accent min-h-14 whitespace-nowrap !px-3 !text-[15px] sm:!text-[16px]", navy = "es-btn-navy min-h-14 whitespace-nowrap !px-3 !text-[15px] sm:!text-[16px]";
  const present = (doctorId: string) => `/products?present=1&doctorId=${doctorId}`;
  const done = plan.filter(p => p.done).length;
  let top: React.ReactNode;
  if (hero.kind === "complete") {
    const w = c.rows.find(r => r.key === hero.w.key)!;
    top = <section className={`${card} es-hero`} aria-labelledby="top-h">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 id="top-h" className="es-card-sub">زيارة بانتظار الإكمال</h2>
          <div className="mt-1.5 truncate text-[26px] font-medium leading-tight text-[var(--ink)]" dir="auto">{w.doctor}</div>
          <div className="mt-1 text-[13px] tabular-nums text-[var(--ink-soft)]">حضور {hm(w.at)}{!w.gps && " · دون موقع"}</div>
          {!w.sent && <div className="mt-1 text-[12px] font-medium text-[var(--warn)]">محفوظ على الجهاز — يُرسل عند عودة الاتصال</div>}</div>
        <button type="button" onClick={() => void c.remove(w)} aria-label={`حذف حضور ${w.doctor}`} className="es-iconbtn"><Icon name="trash" size={16} /></button>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2"><Link href={present(w.doctor_id)} className={navy}><Icon name="products" size={19} />اعرض المنتجات</Link>
        <Link href={`/visits/new?doctorId=${w.doctor_id}`} className={big}>أكمل الزيارة</Link></div>
    </section>;
  } else if (hero.kind === "next") {
    const p = hero.item, b = d.nextBrief?.doctor_id === p.doctor_id ? d.nextBrief : null;
    const brief = p.note || b?.why || (b?.note ? `«${b.note}»` : null);
    const meta = [p.clinic_name, p.city, b?.days != null ? `آخر زيارة قبل ${b.days} يوم` : null].filter(Boolean).join(" · ");
    top = <section className={`${card} es-hero`} aria-labelledby="top-h">
      <h2 id="top-h" className="es-card-sub">الطبيب التالي</h2>
      <div className="mt-1.5 flex items-baseline gap-2"><span className="min-w-0 truncate text-[26px] font-medium leading-tight text-[var(--ink)]" dir="auto">{p.doctor_name}</span>
        {p.classification && <span className="shrink-0 rounded-lg bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-2 py-0.5 text-[12px] font-semibold text-[var(--ink-soft)]">فئة {p.classification}</span>}</div>
      {meta && <div className="mt-1 truncate text-[13px] text-[var(--ink-soft)]" dir="auto">{meta}</div>}
      {brief && <div className="mt-2 truncate text-[13px] text-[var(--accent-text)]" dir="auto">{brief}</div>}
      <div className="mt-5 grid grid-cols-2 gap-2"><Link href={present(p.doctor_id)} className={navy}><Icon name="products" size={19} />اعرض المنتجات</Link>
        <button type="button" disabled={!!c.busy} onClick={() => checkIn(p)} className={`${big} disabled:opacity-70`}>
        <Icon name="map" size={19} />{c.busy === p.doctor_id ? "جارٍ تسجيل الحضور…" : "تسجيل حضور"}</button></div>
    </section>;
  } else if (hero.kind === "done") {
    top = <section className={`${card} flex items-center gap-3`} aria-labelledby="top-h">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="check" size={20} /></span>
      <div className="min-w-0 flex-1"><h2 id="top-h" className="text-[15px] font-semibold text-[var(--ink)]">أنجزت خطة اليوم</h2><div className="text-[12.5px] text-[var(--muted)]">{plan.length} من {plan.length} زيارات</div></div>
      <button type="button" onClick={c.openPicker} className="es-btn-soft min-h-11 shrink-0">تسجيل حضور</button>
    </section>;
  } else top = <button type="button" onClick={c.openPicker} className="es-btn-accent es-card-in min-h-16 w-full !text-lg"><Icon name="map" size={20} />تسجيل حضور</button>;

  return <div className="space-y-4 pb-24 lg:pb-6">
    <header className="es-card-in flex items-center justify-between gap-3">
      <div className="min-w-0"><div className="text-[12.5px] text-[var(--muted)]">{dateLabel}</div>
        <h1 className="mt-0.5 text-[20px] font-semibold leading-tight text-[var(--ink)]">{greeting()}، {d.name}</h1></div>
      {plan.length > 0 && <div className="flex shrink-0 items-center gap-2.5 rounded-2xl bg-[var(--surface)] py-1.5 pl-3.5 pr-1.5" role="img" aria-label={`أنجزت ${done} من ${plan.length} زيارات`}>
        <span className="grid h-11 w-11 place-items-center rounded-full" style={{ background: `conic-gradient(var(--accent-strong) 0 ${done / plan.length * 100}%, var(--surface-3) 0)` }}>
          <span className="grid h-[34px] w-[34px] place-items-center rounded-full bg-[var(--surface)] text-[12px] font-bold tabular-nums text-[var(--accent-text)]">{done}/{plan.length}</span></span>
        <span className="hidden sm:block"><b className="block text-[14px] font-semibold text-[var(--ink)]">{done} من {plan.length} زيارات</b>
          <span className="block text-[12px] text-[var(--muted)]">{done < plan.length ? `باقي ${plan.length - done}` : "أنجزت الخطة"}</span></span>
      </div>}
    </header>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
      <div className="min-w-0 space-y-4 lg:space-y-5">
        {top}
        <QuickTiles onOther={c.openPicker} />
        {c.failedList}
        {plan.length > 0 && <PlanList plan={plan} waiting={waiting} skip={hero.kind === "next" ? hero.item.doctor_id : hero.kind === "complete" ? hero.w.doctor_id : null} busy={c.busy} onCheckIn={checkIn} present={present} />}
      </div>
      <div className="min-w-0 space-y-4 lg:space-y-5">
        {d.goal && <GoalCard g={d.goal} />}
        <NeedsCard items={needs} busy={drafting ? "draft-week" : device.busy ? "device" : null} onAction={a => a === "device" ? device.run() : void draftWeek()} />
        {!!d.recentShown?.length && <RecentShown items={d.recentShown} />}
      </div>
    </div>
    {c.picker}
    {device.sheet}
  </div>;
}
