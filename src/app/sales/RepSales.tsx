"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { fetchForecast, fetchTargetPlan, postForecastAction, riyadhMonth, targetRequest, type ForecastData } from "./forecast-client";
import { riyadhToday, sar, short, pct as fmtPct, L } from "@/lib/fmt";
import { Empty, FIELD, Head, INK, Note, Pill as TonePill, SOFT_SM, Shimmer, Track, type Tone } from "@/components/ui";
import PaceBoard from "./PaceBoard";

type HubMonth = { month: string; target: number; actual: number; actual_qty: number; forecast: number; allocated: boolean };
type Hub = { year: number; nowMonth: string; annual: number; monthly: HubMonth[]; pending: { forecasts: number; sales: number; targets: number }; byProduct: Array<{ name: string; value: number; qty: number }>; byClinic: Array<{ name: string; city: string | null; value: number; qty: number }> };
type Plan = { year: number; annual_target: number | string | null; months: Array<{ month: string; amount: number | string; source?: string | null; status?: string }>;
  year_plan?: { status: string; reason?: string | null; request_reason?: string | null } | null; approved_year_plan?: { status: string } | null;
  breakdowns: Array<{ month: string; status: string; lines: TL[]; approved_lines?: TL[]; reason?: string | null; request_reason?: string | null }>; prices?: Array<{ clinic_id: string; product_id: string; price: number | string }> };
type Tab = "month" | "samples" | "targets" | "year";
type SamplesData = { month: string; found: boolean; rep: { rep_name: string; product_name: string | null; sample_pct: number; promo_pct: number; samples: { budget_units: number; used_units: number; used_cost: number; remaining_units: number }; promo: { budget_amount: number; used_amount: number; remaining_amount: number; by_type: Record<string, number> }; prev_month: { units: number; sales: number; unit_cost: number } } | null };

const mName = (m: string, long = true) => new Intl.DateTimeFormat(L, { month: long ? "long" : "short", ...(long ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
const shiftM = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const pct = (a: number, b: number) => fmtPct(a, b) ?? 0;
const ST: Record<string, [string, Tone]> = { approved: ["معتمد", "ok"], pending: ["بانتظار الموافقة", "warn"], submitted: ["بانتظار الموافقة", "warn"], rejected: ["مرفوض", "bad"], draft: ["مسودة", "mute"], change_requested: ["طلب تعديل", "warn"], closed: ["مغلق", "mute"] };
const Pill = ({ s, t }: { s: string; t?: string }) => { const [l, c] = ST[s] || [s, "mute" as Tone]; return <TonePill tone={c}>{t || l}</TonePill>; };
const STROKE: Record<Tone, string> = { ok: "var(--accent-strong)", warn: "var(--warn)", bad: "var(--danger)", mute: "var(--bar)" };

function useCount(v: number, ms = 900) {
  const [n, setN] = useState(0);
  useEffect(() => { if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setN(v); return; } let raf = 0; const t0 = performance.now(); const step = (t: number) => { const p = Math.min(1, (t - t0) / ms); setN(v * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf); }, [v, ms]);
  return n;
}
function Ring({ value, marker, size = 128, tone = "ok", children }: { value: number; marker?: number; size?: number; tone?: Tone; children: React.ReactNode }) {
  const sw = 10, r = (size - sw) / 2, c = 2 * Math.PI * r, v = useCount(Math.min(100, Math.max(0, value)));
  return <div className="relative shrink-0" style={{ width: size, height: size }}>
    <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--surface-3)" }} strokeWidth={sw} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: STROKE[tone] }} strokeWidth={sw} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} />
      {marker !== undefined && marker > 0 && <circle cx={size / 2 + r * Math.cos(2 * Math.PI * Math.min(1, marker / 100))} cy={size / 2 + r * Math.sin(2 * Math.PI * Math.min(1, marker / 100))} r={4.5} style={{ fill: "var(--ink-soft)", stroke: "var(--surface)" }} strokeWidth={2}><title>المستوى المطلوب حتى اليوم</title></circle>}
    </svg>
    <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">{children}</div>
  </div>;
}
const tone = (p: number, pace: number): { l: string; t: Tone } => p >= pace ? { l: "على المسار", t: "ok" } : p >= pace - 15 ? { l: "قريب من المسار", t: "warn" } : { l: "يلزم التسريع", t: "bad" };
const STEP_TONE: Record<"do" | "wait" | "bad" | "ok", Tone> = { do: "warn", wait: "mute", bad: "bad", ok: "ok" };

export default function RepSales() {
  const toast = useToast();
  const nowM = riyadhMonth(new Date());
  const [month, setMonth] = useState(nowM);
  const [tab, setTab] = useState<Tab>("month");
  const [hub, setHub] = useState<Hub | null>(null);
  const [fd, setFd] = useState<ForecastData | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tp, setTp] = useState<Array<{ period: string; product: string; quantity: number; amount: number }>>([]);
  const [samples, setSamples] = useState<SamplesData | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const year = Number(month.slice(0, 4));

  const load = useCallback(async () => {
    setErr("");
    try {
      const [h, f, p] = await Promise.all([
        fetch(`/api/sales/hub?year=${year}`, { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject(new Error("تعذر تحميل المبيعات"))),
        fetchForecast(month), fetchTargetPlan(month),
      ]);
      setHub(h); setFd(f); setPlan(p as Plan);
      fetch(`/api/sales/target-products?year=${year}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setTp(j.lines || [])).catch(() => {});
      fetch(`/api/sales/samples-promo?month=${month}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSamples(j)).catch(() => {});
    } catch (e) { setErr(e instanceof Error ? e.message : "تعذر التحميل"); }
  }, [month, year]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { try { const t = sessionStorage.getItem("rep-sales-tab") as Tab | null; if (t && ["month", "samples", "targets", "year"].includes(t)) setTab(t); } catch { /* */ } }, []);
  const go = (t: Tab) => { setTab(t); try { sessionStorage.setItem("rep-sales-tab", t); } catch { /* */ } };

  async function targetAct(name: string, extra: Record<string, unknown>) {
    setBusy(true);
    try { const rq = targetRequest("sales_rep", name, extra, month); await postForecastAction(rq.url, rq.body); toast("أُرسل للمراجعة", "success"); await load(); }
    catch (e) { toast(e instanceof Error ? e.message : "تعذر الحفظ", "error"); } finally { setBusy(false); }
  }
  if (err && !fd) return <section className="es-card"><Empty icon="alert" title={err}><button type="button" onClick={() => void load()} className="es-btn-soft">إعادة المحاولة</button></Empty></section>;
  if (!hub || !fd) return <div className="grid gap-3 lg:grid-cols-2"><Shimmer n={1} h="h-44" /><Shimmer n={1} h="h-44" /></div>;

  // ── derived ──
  const cur = hub.nowMonth;
  const past = hub.monthly.filter(m => m.month <= cur);
  const ytd = past.reduce((a, m) => a + m.actual, 0);
  const yearPace = (() => { const d = new Date(`${riyadhToday()}T12:00:00Z`); const y = hub.year; if (y < d.getUTCFullYear()) return 100; if (y > d.getUTCFullYear()) return 0; return Math.round((d.getTime() - Date.UTC(y, 0, 1)) / (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) * 100); })();
  const yp = pct(ytd, hub.annual), yT = tone(yp, yearPace);
  const monthsLeft = hub.year === Number(cur.slice(0, 4)) ? 12 - Number(cur.slice(5, 7)) + 1 : 0;
  const need = hub.annual > ytd && monthsLeft ? (hub.annual - ytd) / monthsLeft : 0;
  const s = fd.summary;
  const tv = Number(s.target_value || 0), av = Number(s.actual_value || 0), tq = Number(s.target_qty || 0), sq = Number(s.sold_qty || 0);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const monthPace = month < nowM ? 100 : month > nowM ? 0 : Math.round((days - Number(s.days_remaining || 0)) / days * 100);
  const mp = tv ? pct(av, tv) : pct(sq, tq), mT = tone(mp, monthPace);
  const isNow = month === nowM;
  const rp = plan;
  const monthTarget = Number(rp?.months?.find(m => m.month === month)?.amount ?? 0);
  const bd = rp?.breakdowns?.find(b => b.month === month);

  // ── next steps (target-related only) ──
  const steps: Array<{ icon: string; title: string; text: string; tab?: Tab; level: "do" | "wait" | "bad" | "ok" }> = [];
  if (rp && Number(rp.annual_target || 0) > 0 && !rp.approved_year_plan && rp.year_plan?.status !== "pending") steps.push({ icon: "calendar", title: "وزّع هدفك السنوي على الشهور", text: `هدفك لهذه السنة ${sar(Number(rp.annual_target))} — قسّمه على الشهور وأرسله إلى المدير`, tab: "targets", level: "do" });
  if (rp?.year_plan?.status === "pending") steps.push({ icon: "time", title: "توزيعك السنوي بانتظار موافقة المدير", text: "سيُعتمد أو يُعاد إليك بملاحظة", tab: "targets", level: "wait" });
  if (monthTarget > 0 && (!bd || bd.status === "rejected" || bd.status === "draft")) steps.push({ icon: "plans", title: `فصّل هدف ${mName(month, false)} على العيادات والمنتجات`, text: `هدف الشهر ${sar(monthTarget)}${bd?.status === "rejected" ? " — رُفض التفصيل، عدّله" : ""}`, tab: "targets", level: bd?.status === "rejected" ? "bad" : "do" });
  if ((s.late_clinics?.length ?? 0) > 0) steps.push({ icon: "doctors", title: `${s.late_clinics!.length} عيادة متأخرة عن هدفها`, text: s.late_clinics!.slice(0, 3).map(c => c.name).join("، "), tab: "month", level: "bad" });
  if (samples?.rep && samples.rep.samples.remaining_units < 0) steps.push({ icon: "sparkle", title: "تجاوزت ميزانية العينات", text: `استخدمت ${Math.round(samples.rep.samples.used_units)} من ${Math.round(samples.rep.samples.budget_units)} وحدة`, tab: "samples", level: "bad" });
  if (samples?.rep && samples.rep.promo.remaining_amount < 0) steps.push({ icon: "sparkle", title: "تجاوزت ميزانية الدعاية", text: `صرفت ${sar(samples.rep.promo.used_amount)} من ${sar(samples.rep.promo.budget_amount)}`, tab: "samples", level: "bad" });

  const TABS: Array<[Tab, string, string, number]> = [["month", "هذا الشهر", "sales", 0], ["samples", "العينات والدعاية", "sparkle", 0], ["targets", "أهدافي", "trophy", steps.filter(x => x.tab === "targets" && x.level !== "wait").length], ["year", "السنة كلها", "reports", 0]];

  return <div className="space-y-4">
    {/* ── hero: year + month ── */}
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <button type="button" onClick={() => go("year")} className="es-card es-hero es-card-in text-right">
        <div className="flex items-start justify-between gap-2"><div><div className="text-[12.5px] text-[var(--ink-soft)]">هدفك السنوي {hub.year}</div>{hub.annual > 0 && <TonePill tone={yT.t} className="mt-1.5">{yT.l}</TonePill>}</div><span className="es-iconbtn"><Icon name="trophy" size={18} /></span></div>
        <div className="mt-4 flex items-center gap-4 sm:gap-5">
          <Ring value={yp} marker={hub.annual ? yearPace : undefined} tone={yT.t} size={116}><span className="text-[28px] font-light tabular-nums text-[var(--ink)]">{yp}%</span><span className="mt-1 text-[10.5px] text-[var(--muted)]">من الهدف</span></Ring>
          <div className="min-w-0 flex-1 space-y-2">
            <Row l="المحقق" v={sar(ytd)} c={INK.ok} /><Row l="الهدف" v={hub.annual ? sar(hub.annual) : "لم يُحدَّد بعد"} /><Row l="المتبقي" v={hub.annual ? sar(Math.max(0, hub.annual - ytd)) : "—"} c={INK.warn} />
            {need > 0 && <div className="rounded-xl bg-[color-mix(in_oklab,var(--surface)_55%,transparent)] px-3 py-1.5 text-[11.5px] text-[var(--ink-soft)]">يلزم <b className="font-semibold text-[var(--ink)]">{sar(need)}</b> كل شهر</div>}
            <Units rows={tp.filter(t => t.period === String(hub.year))} />
          </div>
        </div>
      </button>
      <div className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5"><button type="button" aria-label="الشهر السابق" onClick={() => setMonth(m => shiftM(m, -1))} className="es-iconbtn es-iconbtn-sm"><Icon name="chevron-right" size={16} /></button><span className="min-w-[7rem] text-center text-[13.5px] font-medium text-[var(--ink)]">{mName(month)}</span><button type="button" aria-label="الشهر التالي" disabled={month >= nowM} onClick={() => setMonth(m => shiftM(m, 1))} className="es-iconbtn es-iconbtn-sm disabled:opacity-30"><Icon name="chevron-left" size={16} /></button></div>
          {isNow && <span className="text-[11.5px] text-[var(--muted)]">متبقٍ {s.days_remaining ?? 0} يوم</span>}
        </div>
        <div className="mt-4 flex items-center gap-4 sm:gap-5">
          <Ring value={mp} marker={isNow ? monthPace : undefined} tone={mT.t} size={116}><span className="text-[28px] font-light tabular-nums text-[var(--ink)]">{mp}%</span><span className="mt-1 text-[10.5px] text-[var(--muted)]">{tv ? "من هدف الشهر" : "من الوحدات"}</span></Ring>
          <div className="min-w-0 flex-1 space-y-2">
            <TonePill tone={mT.t}>{mT.l}</TonePill>
            <Row l="المبيعات" v={sar(av)} c={INK.ok} /><Row l="هدف الشهر" v={tv ? sar(tv) : monthTarget ? sar(monthTarget) : "—"} />
            <div className="text-[11.5px] tabular-nums text-[var(--muted)]">{sq.toLocaleString("en-US")} من {tq.toLocaleString("en-US")} وحدة{isNow && s.pacing_qty ? ` · المطلوب حتى اليوم ${s.pacing_qty}` : ""}</div>
            <Units rows={tp.filter(t => t.period === month)} />
          </div>
        </div>
        <div className="relative mt-4"><Track value={mp} tone={mT.t} />{isNow && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-[var(--ink-soft)]" style={{ right: `${monthPace}%` }} />}</div>
      </div>
    </div>

    {/* ── what to do next ── */}
    <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
      <Head title="خطوتك التالية" className="mb-3" />
      {!steps.length ? <Note tone="ok">كل شيء على ما يرام. تابع مبيعاتك من «هذا الشهر».</Note>
        : <div className="grid gap-2 sm:grid-cols-2">{steps.slice(0, 6).map((x, k) => <button key={k} type="button" onClick={() => x.tab && go(x.tab)} className="group flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3 text-right transition hover:bg-[var(--surface-3)]">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${STEP_TONE[x.level] === "mute" ? "bg-[var(--surface)] text-[var(--ink-soft)]" : `${INK[STEP_TONE[x.level]]} bg-[var(--surface)]`}`}><Icon name={x.icon} size={18} /></span>
          <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-medium text-[var(--ink)]">{x.title}</span>{x.text && <span className="block truncate text-[11.5px] text-[var(--muted)]">{x.text}</span>}</span>
          {x.tab && <span className="text-[var(--muted)] transition group-hover:-translate-x-1" aria-hidden><Icon name="chevron-left" size={16} /></span>}
        </button>)}</div>}
    </section>

    {/* ── tabs ── */}
    <nav aria-label="أقسام المبيعات" className="es-tabs">{TABS.map(([k, l, i, n]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => go(k)} className="es-tabpill"><Icon name={i} size={16} />{l}{n > 0 && <span className="es-bellcount">{n}</span>}</button>)}</nav>

    <div key={tab} className="es-fade">
      {tab === "month" && <><PaceBoard /><div className="mt-4"><MonthTab fd={fd} /></div></>}
      {tab === "samples" && <SamplesTab data={samples} month={month} />}
      {tab === "targets" && (plan ? <TargetsTab plan={plan} fd={fd} month={month} busy={busy} onAction={(n, b) => void targetAct(n, b)} /> : <section className="es-card"><Empty icon="trophy" title="لا توجد بيانات أهداف" /></section>)}
      {tab === "year" && <YearTab hub={hub} onMonth={(m) => { setMonth(m); go("month"); }} />}
    </div>
  </div>;
}

const Units = ({ rows }: { rows: Array<{ product: string; quantity: number }> }) => rows.length ? <div className="flex flex-wrap gap-1">{rows.map(r => <span key={r.product} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]" title="هدف حدده المدير"><Icon name="compliance" size={12} />{r.product} · {r.quantity.toLocaleString("en-US")} وحدة</span>)}</div> : null;
const Row = ({ l, v, c = "" }: { l: string; v: string; c?: string }) => <div className="flex items-baseline justify-between gap-2"><span className="text-[12px] text-[var(--muted)]">{l}</span><b className={`text-[14px] font-medium tabular-nums text-[var(--ink)] ${c}`}>{v}</b></div>;
const priceOf = (fd: ForecastData, c: string, p: string) => Number(fd.prices.find(x => x.clinic_id === c && x.product_id === p)?.price ?? (fd.products.find(x => x.id === p) as { unit_price?: number | string | null } | undefined)?.unit_price ?? 0);

/* ═════ هذا الشهر: فواتير دفترة فقط ═════ */
function MonthTab({ fd }: { fd: ForecastData }) {
  const sales = [...fd.sales].sort((a, b) => new Date(b.id).getTime() - new Date(a.id).getTime());
  return <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.1fr_1fr]">
    <section className="es-card">
      <Head title="مبيعاتك من دفترة" className="mb-3" />
      <div className="space-y-3 text-[13px] leading-6 text-[var(--ink-soft)]">
        <p>يُحتسب المحقق تلقائيًا من <b className="font-medium text-[var(--ink)]">فواتير دفترة</b>: أي بيع لمنتجك في أي عيادة يُحتسب لك دون تسجيل يدوي.</p>
        <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-[12px]">إذا كان المنتج مسندًا لأكثر من مندوب تُقسم المبيعات بالتساوي. وإذا لم تظهر فاتورة فالصنف في دفترة غير مربوط بمنتجك بعد، فتواصل مع المدير.</p>
      </div>
    </section>
    <section className="es-card">
      <Head title="فواتير الشهر" className="mb-3"><span className="text-[12px] tabular-nums text-[var(--muted)]">{fd.sales.length} عملية</span></Head>
      {!sales.length ? <Empty icon="receipt" title="لا توجد فواتير لمنتجك هذا الشهر في دفترة بعد" />
        : <div className="max-h-[420px] space-y-1.5 overflow-y-auto">{sales.map(x => { const neg = x.kind === "return" || x.direction === -1; const val = x.qty * Number(x.unit_price ?? priceOf(fd, x.clinic_id, x.product_id)); return <div key={x.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2"><span className="min-w-0 truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{(x as { client_name?: string }).client_name || fd.clinics.find(c => c.id === x.clinic_id)?.name || "—"}</span>{(x as { invoice_no?: string }).invoice_no && <span className="shrink-0 text-[11px] text-[var(--muted)]">فاتورة {(x as { invoice_no?: string }).invoice_no}</span>}</div>
          <div className="mt-0.5 flex flex-wrap justify-between gap-2 text-[11.5px] text-[var(--muted)]"><span dir="auto">{fd.products.find(p => p.id === x.product_id)?.name || (x as { item?: string }).item} · {neg ? "−" : ""}{x.qty} وحدة{x.kind === "return" ? " · مرتجع" : x.kind === "adjustment" ? " · تصحيح" : ""}</span><b className={`font-medium tabular-nums ${neg ? INK.bad : "text-[var(--ink)]"}`}>{neg ? "−" : ""}{sar(val)}</b></div>
        </div>; })}</div>}
    </section>
  </div>;
}

/* ═════ العينات والدعاية ═════ */
const PROMO_LABELS: Record<string, string> = { pms: "PMS", lunch: "دعوة غداء", rtd: "RTD", other: "أخرى" };
const budgetTone = (p: number, over: boolean): Tone => over ? "bad" : p > 80 ? "warn" : "ok";

function Budget({ title, icon, month, line, p, over, rows, children }: { title: string; icon: string; month: string; line: React.ReactNode; p: number; over: boolean; rows: Array<[string, string, string?]>; children?: React.ReactNode }) {
  const t = budgetTone(p, over);
  return <section className="es-card">
    <Head title={<span className="flex items-center gap-2"><Icon name={icon} size={18} />{title}</span>}><span className="text-[12px] text-[var(--muted)]">{mName(month)}</span></Head>
    <p className="mt-1 text-[12px] text-[var(--muted)]">{line}</p>
    <div className="mt-4 flex items-center gap-4">
      <Ring value={Math.min(100, p)} size={100} tone={t}><span className="text-[24px] font-light tabular-nums text-[var(--ink)]">{p}%</span></Ring>
      <div className="min-w-0 flex-1 space-y-1.5">{rows.map(([l, v, c]) => <Row key={l} l={l} v={v} c={c} />)}</div>
    </div>
    <div className="mt-4"><Track value={p} tone={t} /></div>
    {children}
  </section>;
}

function SamplesTab({ data, month }: { data: SamplesData | null; month: string }) {
  if (!data) return <Shimmer n={2} h="h-48" />;
  if (!data.found || !data.rep) return <section className="es-card"><Empty icon="samples" title="لا توجد بيانات عينات ودعاية مسجلة لك في «المالية». تواصل مع المدير لربط اسمك فيها." /></section>;

  const r = data.rep;
  const sPct = r.samples.budget_units > 0 ? Math.round(r.samples.used_units / r.samples.budget_units * 100) : 0;
  const pPct = r.promo.budget_amount > 0 ? Math.round(r.promo.used_amount / r.promo.budget_amount * 100) : 0;
  const sOver = r.samples.remaining_units < 0, pOver = r.promo.remaining_amount < 0;

  return <div className="space-y-4">
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Budget title="العينات" icon="samples" month={month} p={sPct} over={sOver}
        line={<>ميزانيتك {r.sample_pct}% من مبيعات الشهر الماضي ({Math.round(r.prev_month.units)} وحدة) = <b className="font-medium text-[var(--ink)]">{Math.round(r.samples.budget_units)} وحدة</b></>}
        rows={[["الميزانية", `${Math.round(r.samples.budget_units)} وحدة`], ["المستخدم", `${Math.round(r.samples.used_units)} وحدة`, INK.ok], ["المتبقي", `${Math.round(Math.abs(r.samples.remaining_units))} وحدة${sOver ? " (تجاوز)" : ""}`, sOver ? INK.bad : ""], ...(r.samples.used_cost > 0 ? [["تكلفة العينات", sar(r.samples.used_cost)] as [string, string]] : [])]} />
      <Budget title="الدعاية" icon="events" month={month} p={pPct} over={pOver}
        line={<>ميزانيتك {r.promo_pct}% من مبيعات الشهر الماضي ({sar(r.prev_month.sales)}) = <b className="font-medium text-[var(--ink)]">{sar(r.promo.budget_amount)}</b></>}
        rows={[["الميزانية", sar(r.promo.budget_amount)], ["المصروف", sar(r.promo.used_amount), INK.ok], ["المتبقي", `${sar(Math.abs(r.promo.remaining_amount))}${pOver ? " (تجاوز)" : ""}`, pOver ? INK.bad : ""]]}>
        {Object.keys(r.promo.by_type).length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{Object.entries(r.promo.by_type).map(([t, v]) => <TonePill key={t}>{PROMO_LABELS[t] || t}: {sar(v)}</TonePill>)}</div>}
      </Budget>
    </div>

    <section className="es-card">
      <Head title="ملخص" className="mb-3" />
      <div className="space-y-3 text-[13px] leading-6 text-[var(--ink-soft)]">
        <p>تُحتسب النسب والميزانيات تلقائيًا من <b className="font-medium text-[var(--ink)]">المالية</b> بناءً على مبيعات الشهر الماضي.</p>
        <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-[12px]">
          <b className="font-medium text-[var(--ink)]">العينات</b> بالوحدات: كلما وزّعت عينات على الأطباء في الزيارات تُخصم الوحدات من رصيدك.
          <br /><b className="font-medium text-[var(--ink)]">الدعاية</b> بالمبلغ ({Object.values(PROMO_LABELS).join("، ")}) ويُسجَّل المصروف في «المالية».
        </p>
        {r.product_name && <p className="text-[12px] text-[var(--muted)]">منتجك: <b className="font-medium text-[var(--ink)]">{r.product_name}</b></p>}
      </div>
    </section>
  </div>;
}

/* ═════ السنة كلها ═════ */
function YearTab({ hub, onMonth }: { hub: Hub; onMonth: (m: string) => void }) {
  const [h, setH] = useState<number | null>(null);
  const max = Math.max(1, ...hub.monthly.map(m => Math.max(m.target, m.actual)));
  const cumT = hub.monthly.reduce<number[]>((a, m) => [...a, (a.at(-1) ?? 0) + m.target], []), cumA = hub.monthly.reduce<number[]>((a, m) => [...a, (a.at(-1) ?? 0) + m.actual], []);
  const x = h !== null ? hub.monthly[h] : null;
  return <div className="space-y-4">
    <section className="es-card">
      <Head title={`شهر بشهر · ${hub.year}`}><div className="flex gap-3 text-[11.5px] text-[var(--muted)]"><Lg c="bg-[var(--bar)]" t="الهدف" /><Lg c="bg-[var(--accent)]" t="المحقق" /></div></Head>
      <div className="mt-1 min-h-6 text-[12px] text-[var(--muted)]">{x ? <span><b className="font-medium text-[var(--ink)]">{mName(x.month)}</b> · الهدف {x.allocated ? sar(x.target) : "غير موزع"} · المحقق <b className={`font-medium ${INK.ok}`}>{sar(x.actual)}</b>{x.actual_qty ? ` (${x.actual_qty} وحدة)` : ""} · التراكمي {sar(cumA[h!])} من {sar(cumT[h!])}</span> : "اختر شهرًا لعرض تفاصيله"}</div>
      <div className="mt-2 flex h-52 items-end gap-1 sm:gap-3" onMouseLeave={() => setH(null)}>{hub.monthly.map((m, i) => { const now = m.month === hub.nowMonth; const hit = m.target && m.actual >= m.target; return <button key={m.month} type="button" onMouseEnter={() => setH(i)} onFocus={() => setH(i)} onClick={() => m.month <= hub.nowMonth && onMonth(m.month)} aria-label={mName(m.month)} className={`relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 rounded-xl transition ${h === i ? "bg-[var(--surface-2)]" : ""}`}>
        <div className="relative flex w-full max-w-12 flex-1 items-end justify-center">
          {m.target > 0 && <div className="es-bar absolute bottom-0 w-full" style={{ height: `${m.target / max * 100}%` }} />}
          {m.actual !== 0 && <div className={`relative w-1/2 ${hit || now ? "es-bar es-bar-on" : "es-bar !bg-[var(--ink-soft)]"}`} style={{ height: `${Math.max(2, Math.max(0, m.actual) / max * 100)}%` }} />}
        </div>
        <span className={`text-[10.5px] ${now ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)]"}`}>{mName(m.month, false)}</span>
      </button>; })}</div>
    </section>
    <div className="grid gap-4 lg:grid-cols-2">
      <Breakdown title="مبيعاتي حسب المنتج" rows={hub.byProduct.map(r => ({ k: r.name, v: r.value, s: `${r.qty} وحدة` }))} />
      <Breakdown title="أعلى عياداتي" rows={hub.byClinic.map(r => ({ k: r.name, v: r.value, s: [r.city, `${r.qty} وحدة`].filter(Boolean).join(" · ") }))} />
    </div>
    <div className="flex flex-wrap gap-2"><Link href="/doctors" className="es-btn-soft !bg-[var(--surface)]"><Icon name="doctors" size={17} />الأطباء الذين يحتاجون زيارة</Link><Link href="/calendar" className="es-btn-soft !bg-[var(--surface)]"><Icon name="calendar" size={17} />مخطط العمل</Link></div>
  </div>;
}
const Lg = ({ c, t }: { c: string; t: string }) => <span className="flex items-center gap-1.5"><i className={`inline-block h-2.5 w-2.5 rounded-full ${c}`} />{t}</span>;
function Breakdown({ title, rows }: { title: string; rows: Array<{ k: string; v: number; s: string }> }) {
  const max = Math.max(1, ...rows.map(r => r.v));
  return <section className="es-card"><Head title={title} className="mb-4" />
    {!rows.length ? <Empty icon="sales" title="لا توجد مبيعات معتمدة هذه السنة بعد" />
      : <div className="space-y-3">{rows.map(r => <div key={r.k}><div className="mb-1.5 flex justify-between gap-2 text-[13px]"><span className="truncate text-[var(--ink)]">{r.k}</span><span className="whitespace-nowrap text-[11.5px] tabular-nums text-[var(--muted)]">{short(r.v)} ر.س · {r.s}</span></div><Track value={Math.max(0, r.v) / max * 100} /></div>)}</div>}
  </section>;
}

/* ═════ أهدافي: توزيع السنة + تفصيل الشهر ═════ */
type TL = { clinic_id: string; product_id: string; quantity: number; unit_price?: number | string };
const monthsOf = (y: number) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);

function Stepper({ v, set, min = 0 }: { v: number; set: (n: number) => void; min?: number }) {
  return <div className="flex items-center overflow-hidden rounded-xl bg-[var(--field)]"><button type="button" aria-label="إنقاص" onClick={() => set(Math.max(min, v - 1))} className="h-10 w-10 text-lg text-[var(--ink-soft)] hover:bg-[var(--surface-3)]">−</button><input type="number" inputMode="numeric" min={min} value={v} aria-label="الكمية" onChange={e => { const n = Math.floor(Number(e.target.value)); if (Number.isFinite(n) && n >= min) set(n); }} className="h-10 w-14 bg-transparent text-center text-sm font-medium text-[var(--ink)] outline-none" /><button type="button" aria-label="زيادة" onClick={() => set(v + 1)} className="h-10 w-10 text-lg text-[var(--ink-soft)] hover:bg-[var(--surface-3)]">+</button></div>;
}

function TargetsTab({ plan, fd, month, busy, onAction }: { plan: Plan; fd: ForecastData; month: string; busy: boolean; onAction: (name: string, body: Record<string, unknown>) => void }) {
  const annual = Number(plan.annual_target ?? 0);
  const admin = plan.months.filter(m => m.source === "admin");
  const free = monthsOf(plan.year).filter(m => !admin.some(a => a.month === m));
  const [alloc, setAlloc] = useState<Record<string, number>>({});
  const [yReason, setYReason] = useState("");
  useEffect(() => { setAlloc(Object.fromEntries(free.map(m => [m, Number(plan.months.find(x => x.month === m)?.amount ?? 0)]))); }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const adminSum = admin.reduce((n, m) => n + Number(m.amount), 0);
  const given = free.reduce((n, m) => n + (alloc[m] || 0), 0);
  const balance = Math.round((annual - adminSum - given) * 100) / 100;
  const yPending = plan.year_plan?.status === "pending";
  const yOpen = annual > 0 && !yPending;
  const spread = () => { const left = annual - adminSum; const each = Math.floor(left / free.length); const next: Record<string, number> = {}; free.forEach((m, i) => { next[m] = i === free.length - 1 ? Math.round((left - each * (free.length - 1)) * 100) / 100 : each; }); setAlloc(next); };
  const canYear = yOpen && balance === 0 && (!plan.approved_year_plan || !!yReason.trim()) && !busy;

  // month breakdown
  const sel = plan.months.find(m => m.month === month); const target = Number(sel?.amount ?? 0);
  const bd = plan.breakdowns.find(b => b.month === month);
  const prices = plan.prices?.length ? plan.prices : fd.prices;
  const pr = (c: string, p: string) => Number(prices.find(x => x.clinic_id === c && x.product_id === p)?.price ?? (fd.products.find(x => x.id === p) as { unit_price?: number | string | null } | undefined)?.unit_price ?? 0);
  const [q, setQ] = useState<Record<string, number>>({}); const [extra, setExtra] = useState<string[]>([]); const [mReason, setMReason] = useState(""); const [add, setAdd] = useState("");
  useEffect(() => { setQ(Object.fromEntries((bd?.lines ?? []).map(l => [`${l.clinic_id}:${l.product_id}`, Number(l.quantity)]))); setExtra([]); }, [bd, month]);
  const lines: TL[] = Object.entries(q).filter(([, v]) => v > 0).map(([k, v]) => { const [c, p] = k.split(":"); return { clinic_id: c, product_id: p, quantity: v }; });
  const value = lines.reduce((n, l) => n + l.quantity * pr(l.clinic_id, l.product_id), 0);
  const missing = lines.filter(l => !(pr(l.clinic_id, l.product_id) > 0));
  const rowIds = [...new Set([...lines.map(l => l.clinic_id), ...(bd?.lines ?? []).map(l => l.clinic_id), ...fd.targets.map(t => t.clinic_id), ...extra])];
  const rows = fd.clinics.filter(c => rowIds.includes(c.id));
  const mPending = bd?.status === "pending";
  const canMonth = !!sel && !mPending && lines.length > 0 && !missing.length && (!bd?.approved_lines?.length || !!mReason.trim()) && !busy;
  const diff = value - target;

  return <div className="space-y-4">
    <section className="es-card">
      <Head title={`وزّع هدفك السنوي ${plan.year} على الشهور`} sub={`الهدف ${annual ? sar(annual) : "لم يُحدَّد بعد"}${adminSum ? ` · حدّد المدير ${sar(adminSum)} لشهور معينة` : ""}. وزّع الباقي بحيث يساوي المجموع الهدف تمامًا.`}>
        {plan.year_plan && <Pill s={plan.year_plan.status} />}{yOpen && <button type="button" onClick={spread} className={SOFT_SM}>وزّع بالتساوي</button>}
      </Head>
      {plan.year_plan?.status === "rejected" && plan.year_plan.reason && <Note tone="bad" className="mt-3">رُفض: {plan.year_plan.reason}</Note>}
      {annual > 0 && <div className="mt-4"><div className="mb-1.5 flex justify-between text-[12px]"><span className="text-[var(--muted)]">تم توزيع {sar(adminSum + given)} من {sar(annual)}</span><b className={`font-medium ${balance === 0 ? INK.ok : balance > 0 ? INK.warn : INK.bad}`}>{balance === 0 ? "متوازن" : balance > 0 ? `متبقٍ ${sar(balance)}` : `زيادة ${sar(-balance)}`}</b></div>
        <Track value={(adminSum + given) / annual * 100} tone={balance === 0 ? undefined : balance > 0 ? "warn" : "bad"} /></div>}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">{monthsOf(plan.year).map(m => { const a = admin.find(x => x.month === m); const now = m === month; return <label key={m} className={`rounded-2xl bg-[var(--surface-2)] p-2.5 transition ${now ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
        <div className="flex items-center justify-between text-[11.5px]"><span className={now ? "font-medium text-[var(--ink)]" : "text-[var(--muted)]"}>{mName(m, false)}</span>{a && <TonePill tone="ok" className="!px-1.5 !text-[10px]">المدير</TonePill>}</div>
        <input type="number" min={0} inputMode="decimal" disabled={!!a || !yOpen} value={a ? Number(a.amount) : (alloc[m] ?? 0)} onChange={e => setAlloc(x => ({ ...x, [m]: Math.max(0, Number(e.target.value) || 0) }))} className="mt-1.5 h-10 w-full rounded-xl bg-[var(--field)] px-2 text-center text-sm font-medium tabular-nums text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent-strong)] disabled:bg-transparent disabled:text-[var(--muted)]" />
      </label>; })}</div>
      {yOpen && <div className="mt-4 flex flex-wrap items-center justify-end gap-2">{plan.approved_year_plan && <input value={yReason} onChange={e => setYReason(e.target.value)} placeholder="سبب تعديل التوزيع المعتمد" aria-label="سبب التعديل" className={`${FIELD} flex-1`} />}<button type="button" disabled={!canYear} onClick={() => onAction("allocate_year", { year: plan.year, reason: yReason.trim(), months: free.map(m => ({ month: m, amount: alloc[m] || 0 })) })} className="es-btn-accent disabled:opacity-40">إرسال التوزيع إلى المدير</button></div>}
      {yPending && <Note className="mt-3">التوزيع بانتظار موافقة المدير</Note>}
    </section>

    <section className="es-card">
      <Head title={`فصّل هدف ${mName(month)} على العيادات`} sub={`هدف الشهر ${target ? sar(target) : "لم يُحدَّد بعد"}. أضف العيادات التي ستحقق منها الهدف والكميات، وتُحتسب القيمة بسعر كل عيادة.`}>{bd && <Pill s={bd.status} />}</Head>
      {bd?.status === "rejected" && bd.reason && <Note tone="bad" className="mt-3">رُفض: {bd.reason}</Note>}
      {!sel || target <= 0 ? <Note className="mt-4">لا يوجد هدف لهذا الشهر بعد. وزّع الهدف السنوي أعلاه وأرسله، أو انتظر أن يحدد المدير هدف الشهر، ثم فصّله على العيادات.</Note> : <>
        <div className="mt-4"><div className="mb-1.5 flex justify-between text-[12px]"><span className="text-[var(--muted)]">التفصيل {sar(value)} من {sar(target)}</span><b className={`font-medium ${Math.abs(diff) < 1 ? INK.ok : diff < 0 ? INK.warn : "text-[var(--ink)]"}`}>{Math.abs(diff) < 1 ? "مطابق للهدف" : diff < 0 ? `أقل بـ ${sar(-diff)}` : `أعلى بـ ${sar(diff)}`}</b></div>
          <Track value={target ? value / target * 100 : 0} /></div>
        {!rows.length ? <Empty icon="clinic" title="أضف أول عيادة من القائمة أدناه" />
          : <div className="-mx-5 mt-4 overflow-x-auto px-5 sm:mx-0 sm:px-0"><table className="w-full min-w-[520px] text-[13px] text-[var(--ink)]"><thead><tr className="border-b border-[var(--border)] text-[11.5px] text-[var(--muted)]"><th className="p-2 text-right font-medium">العيادة</th>{fd.products.map(p => <th key={p.id} className="p-2 font-medium">{p.name}</th>)}<th className="p-2 font-medium">القيمة</th></tr></thead>
            <tbody className="divide-y divide-[var(--border)]">{rows.map(c => { const v = fd.products.reduce((n, p) => n + (q[`${c.id}:${p.id}`] || 0) * pr(c.id, p.id), 0); return <tr key={c.id}>
              <td className="max-w-[200px] p-2"><div className="truncate font-medium">{c.name}</div>{c.city && <div className="text-[11px] text-[var(--muted)]">{c.city}</div>}</td>
              {fd.products.map(p => { const price = pr(c.id, p.id); return <td key={p.id} className="p-2 text-center">{mPending ? <b className="font-medium">{q[`${c.id}:${p.id}`] || "—"}</b> : <div className="inline-flex flex-col items-center gap-1"><Stepper v={q[`${c.id}:${p.id}`] || 0} set={n => setQ(x => ({ ...x, [`${c.id}:${p.id}`]: n }))} /><span className={`text-[10.5px] ${price ? "text-[var(--muted)]" : `font-medium ${INK.bad}`}`}>{price ? `${sar(price)} للوحدة` : "لا يوجد سعر، أبلغ المدير"}</span></div>}</td>; })}
              <td className="p-2 text-center text-[12.5px] font-medium tabular-nums">{v ? sar(v) : "—"}</td></tr>; })}</tbody></table></div>}
        {!mPending && <div className="mt-4"><select value={add} aria-label="إضافة عيادة" onChange={e => { const id = e.target.value; if (id) { setExtra(x => [...x, id]); setAdd(""); } }} className={`${FIELD} sm:max-w-xs`}><option value="">إضافة عيادة</option>{fd.clinics.filter(c => !rowIds.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}{c.city ? ` · ${c.city}` : ""}</option>)}</select></div>}
        {missing.length > 0 && <Note tone="bad" className="mt-3">{missing.length} سطر بلا سعر. يجب أن يحدد المدير سعر العيادة أو المنتج أولًا.</Note>}
        {!mPending && <div className="mt-4 flex flex-wrap items-center justify-end gap-2">{!!bd?.approved_lines?.length && <input value={mReason} onChange={e => setMReason(e.target.value)} placeholder="سبب تعديل التفصيل المعتمد" aria-label="سبب التعديل" className={`${FIELD} flex-1`} />}<button type="button" disabled={!canMonth} onClick={() => onAction("submit_breakdown", { month, reason: mReason.trim(), lines })} className="es-btn-accent disabled:opacity-40">إرسال التفصيل إلى المدير</button></div>}
        {mPending && <Note className="mt-3">التفصيل بانتظار موافقة المدير</Note>}
      </>}
    </section>
  </div>;
}
