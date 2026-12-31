"use client";
import { L, addDays } from "@/lib/fmt";
import { dayName } from "./plans/PlanParts";
import { greeting } from "@/lib/riyadh-day";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { heroOf, needsOf, type NeedInput } from "@/lib/rep-home";
import { nextWeekStart } from "@/lib/plan-week-core";
import { NeedsCard, PlanList, QuickTiles, RecentShown, card, type PlanItem } from "./RepParts";
import OrdersHome from "./orders/OrdersHome";
import { hm, useCheckins } from "./CheckinCard";
import { useDeviceSetup } from "./DeviceSetup";

type Home = {
  today: string; name: string; plan: PlanItem[];
  nextBrief: { doctor_id: string; days: number | null; note: string | null; why: string | null } | null;
  recentShown?: { id: string; name: string; seconds: number }[];
  day?: { visits: number; followups: number; interested: number }; nextDay?: { day: string; n: number; first: string | null } | null;
  nextWeek: NeedInput["nextWeek"];
  act: Pick<NeedInput, "tasks" | "followups" | "custody" | "request" | "coaching" | "lateA" | "outlook">;
};

/** Rep home: the next doctor with one-tap check-in, today's plan, and only what needs his action (setting up this phone included). */
export default function RepHome() {
  const router = useRouter();
  const [d, setD] = useState<Home | null>(null); const [err, setErr] = useState(false);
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
  // «جهّزها»: open next week's plan; the rep builds it (or asks for a suggestion) there
  const draftWeek = () => router.push(`/plans?start=${nextWeekStart(d.today)}`);
  const checkIn = (p: PlanItem) => c.checkIn({ id: p.doctor_id, name: p.doctor_name, clinic_name: p.clinic_name });

  /* ───── top: the next doctor and «تسجيل حضور» ───── */
  const big = "es-btn-accent min-h-14 whitespace-nowrap !px-3 !text-[15px] sm:!text-[16px]", navy = "es-btn-navy min-h-14 whitespace-nowrap !px-3 !text-[15px] sm:!text-[16px]";
  const present = (doctorId: string) => `/products?present=1&doctorId=${doctorId}`;
  const done = plan.filter(p => p.done).length;
  const side = needs.length > 0 || !!d.recentShown?.length;
  let top: React.ReactNode;
  if (hero.kind === "complete") {
    const w = c.rows.find(r => r.key === hero.w.key)!;
    top = <section className={`${card} es-hero flex flex-col`} aria-labelledby="top-h">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 id="top-h" className="es-card-sub">زيارة بانتظار الإكمال</h2>
          <div className="mt-1.5 truncate text-[26px] font-medium leading-tight text-[var(--ink)]" dir="auto">{w.doctor}</div>
          <div className="mt-1 text-[13px] tabular-nums text-[var(--ink-soft)]">حضور {hm(w.at)}{!w.gps && " · دون موقع"}</div>
          {!w.sent && <div className="mt-1 text-[12px] font-medium text-[var(--warn)]">محفوظ على الجهاز — يُرسل عند عودة الاتصال</div>}</div>
        <button type="button" onClick={() => void c.remove(w)} aria-label={`حذف حضور ${w.doctor}`} className="es-iconbtn"><Icon name="trash" size={16} /></button>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-2 pt-5"><Link href={present(w.doctor_id)} className={navy}><Icon name="products" size={19} />اعرض المنتجات</Link>
        <Link href={`/visits/new?doctorId=${w.doctor_id}`} className={big}>أكمل الزيارة</Link></div>
    </section>;
  } else if (hero.kind === "next") {
    const p = hero.item, b = d.nextBrief?.doctor_id === p.doctor_id ? d.nextBrief : null;
    const brief = p.note || b?.why || (b?.note ? `«${b.note}»` : null);
    const meta = [p.clinic_name, p.city, b?.days != null ? `آخر زيارة قبل ${b.days} يوم` : null].filter(Boolean).join(" · ");
    top = <section className={`${card} es-hero flex flex-col`} aria-labelledby="top-h">
      <h2 id="top-h" className="es-card-sub">الطبيب التالي</h2>
      <div className="mt-1.5 flex items-baseline gap-2"><span className="min-w-0 truncate text-[26px] font-medium leading-tight text-[var(--ink)]" dir="auto">{p.doctor_name}</span>
        {p.classification && <span className="shrink-0 rounded-lg bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-2 py-0.5 text-[12px] font-semibold text-[var(--ink-soft)]">فئة {p.classification}</span>}</div>
      {meta && <div className="mt-1 truncate text-[13px] text-[var(--ink-soft)]" dir="auto">{meta}</div>}
      {brief && <div className="mt-2 truncate text-[13px] text-[var(--accent-text)]" dir="auto">{brief}</div>}
      <div className="mt-auto grid grid-cols-2 gap-2 pt-5"><Link href={present(p.doctor_id)} className={navy}><Icon name="products" size={19} />اعرض المنتجات</Link>
        <button type="button" disabled={!!c.busy} onClick={() => checkIn(p)} className={`${big} disabled:opacity-70`}>
        <Icon name="map" size={19} />{c.busy === p.doctor_id ? "جارٍ تسجيل الحضور…" : "تسجيل حضور"}</button></div>
    </section>;
  } else if (hero.kind === "done") {
    // the day is finished: what was done, and what comes next
    const dy = d.day, nx = d.nextDay;
    top = <section className={`${card} flex flex-col`} aria-labelledby="top-h">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="check" size={20} /></span>
        <div className="min-w-0 flex-1"><h2 id="top-h" className="text-[17px] font-semibold text-[var(--ink)]">أنجزت خطة اليوم</h2><div className="text-[12.5px] text-[var(--muted)]">{plan.length} من {plan.length} زيارات مخططة</div></div>
      </div>
      {dy && <div className="mt-4 grid grid-cols-3 gap-2">
        {([[dy.visits, "زيارة اليوم"], [dy.interested, "طبيب مهتم"], [dy.followups, "متابعة فُتحت"]] as const).map(([n, l]) => <div key={l} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-center"><div className="es-num text-[22px] leading-tight">{n}</div><div className="text-[11.5px] text-[var(--muted)]">{l}</div></div>)}
      </div>}
      <div className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3.5 py-3 text-[13.5px] leading-6 text-[var(--ink-soft)]">
        {nx ? <><b className="font-semibold text-[var(--ink)]">{nx.day === addDays(d.today, 1) ? "غدًا" : `${dayName(nx.day)} ${Number(nx.day.slice(8, 10))}/${Number(nx.day.slice(5, 7))}`}:</b> {nx.n} زيارة مخططة{nx.first ? <> — تبدأ بـ <bdi>{nx.first}</bdi></> : null}</>
          : "لا توجد زيارات مخططة للأيام القادمة."}
      </div>
      <div className="mt-auto grid grid-cols-2 gap-2 pt-4">
        <Link href="/plans" className="es-btn-soft min-h-12">{nx ? "راجع خطة الغد" : "أعدّ الخطة"}</Link>
        <button type="button" onClick={c.openPicker} className="es-btn-soft min-h-12">زيارة خارج الخطة</button>
      </div>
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
    {/* lg: one grid, rows of equal height — [next doctor | shortcuts] · [plan | needs + shown] — so no card leaves a gap.
        Phone / iPad portrait: one column in reading order. */}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-5">
      <div className="min-w-0 lg:order-1 [&>*]:h-full">{top}</div>
      <QuickTiles onOther={c.openPicker} className="lg:order-2 lg:grid-cols-1" />
      {c.failedList && <div className="min-w-0 lg:order-3 lg:col-span-2 empty:hidden">{c.failedList}</div>}
      {plan.length > 0 && <div className={`min-w-0 lg:order-4 [&>*]:h-full ${side ? "" : "lg:col-span-2"}`}>
        <PlanList plan={plan} waiting={waiting} skip={hero.kind === "next" ? hero.item.doctor_id : hero.kind === "complete" ? hero.w.doctor_id : null} busy={c.busy} onCheckIn={checkIn} present={present} /></div>}
      {side && <div className={`flex min-w-0 flex-col gap-4 lg:order-5 lg:gap-5 lg:[&>*:last-child]:flex-1 ${plan.length ? "" : "lg:col-span-2"}`}>
        <NeedsCard items={needs} busy={device.busy ? "device" : null} onAction={a => a === "device" ? device.run() : draftWeek()} />
        {!!d.recentShown?.length && <RecentShown items={d.recentShown} />}
      </div>}
    </div>
    <OrdersHome />
    {c.picker}
    {device.sheet}
  </div>;
}
