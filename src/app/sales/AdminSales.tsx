"use client";
import { sar, short, pct as fmtPct } from "@/lib/fmt";
import ReportLink from "@/components/ReportLink";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import ItemProductMap from "./ItemProductMap";
import { useToast } from "@/components/Toast";
import { actionRequest, buildReportRows, canCloseMonth, postForecastAction, riyadhMonth, targetRequest } from "./forecast-client";
import PaceBoard from "./PaceBoard";
import { ACCENT_SM, DANGER_SM, Empty, FIELD, FIELD_SM, Head, INK, Note, Pill, SOFT_SM, Shimmer, Stat as KStat, Track } from "@/components/ui";

type Product = { id: string; name: string; unit_price: number | null };
type Clinic = { id: string; name: string; city: string; daftra_client_id: number; rep_id: string | null; rep_name: string | null; unpaid?: number };
type TP = { rep_id: string; period: string; product_id: string; product: string; mode: "amount" | "units"; quantity: number; unit_price: number; amount: number };
type PlanRep = { id: string; name: string; annual_amount: number; months: Array<{ month: string; amount: number | string; source: string; status: string }>; year_plan: { status: string } | null; approved_year_plan: { status: string } | null };
type Q = { id: string; rep_id: string; rep_name?: string; month?: string; year?: number; reason?: string | null; months?: Array<{ month: string; amount: number | string }>; lines?: Array<{ clinic_id: string; product_id: string; quantity: number | string; unit_price?: number | string }> };
type Pending = { id: string; rep_id: string; rep_name: string; status: string; submitted_at?: string; reason?: string | null; lines: Array<{ clinic_id: string; product_id: string; quantity: number }> };
type MonthView = { pending: Pending[]; team: Array<{ rep_id: string; rep_name: string; target: number; actual: number; target_value: number; actual_value: number; pending: number }>; targets: Array<{ rep_id: string; clinic_id: string; product_id: string; quantity: number; unit_price: string }>; approved_sales: Array<{ rep_id: string; clinic_id: string; product_id: string; quantity: number; unit_price: string; kind: string; direction: number }>; approved_forecasts: Array<{ rep_id: string; clinic_id: string; product_id: string; quantity: number }>; is_closed: boolean; prices: Array<{ clinic_id: string; product_id: string; price: number }> };
type View = { year: number; month: string; plan: { reps: PlanRep[]; pending_year_allocations: Q[]; pending_breakdowns: Q[] }; monthView: MonthView; products: Product[]; clinics: Clinic[]; targetProducts: TP[]; specialPrices: Array<{ clinic_id: string; product_id: string; price: number; month: string }>; manager?: boolean };
type Hub = { unassigned?: number; team: Array<{ rep_id: string; rep_name: string; annual: number; ytd: number; month_target: number; month_actual: number; month_forecast: number; pending: number }> };
type Tab = "team" | "targets" | "approvals" | "spend" | "clinics-report" | "items" | "catalog" | "close";

const mName = (m: string, long = true) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: long ? "long" : "short", ...(long ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
const shiftM = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const card = "es-card";
const pct = (a: number, b: number) => fmtPct(a, b) ?? 0;
const btn = { ok: ACCENT_SM, edit: SOFT_SM, no: DANGER_SM, primary: ACCENT_SM, ghost: SOFT_SM };
const B = ({ k, children, ...p }: { k: keyof typeof btn } & React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} className={`${btn[k]} ${p.className || ""}`}>{children}</button>;
const H4 = ({ children }: { children: React.ReactNode }) => <h4 className="mb-2 text-[12.5px] font-medium text-[var(--ink)]">{children}</h4>;
const Line = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <div className={`flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--ink)] ${className}`}>{children}</div>;
const Chev = ({ open }: { open: boolean }) => <span className={`text-[var(--muted)] transition ${open ? "rotate-180" : ""}`} aria-hidden>▾</span>;

/** `only` limits the console to some of its tabs (the merged sales page shows the team part and the settings part separately). */
export default function AdminSales({ only }: { only?: Tab[] } = {}) {
  const toast = useToast();
  const nowM = riyadhMonth(new Date());
  const [month, setMonth] = useState(nowM);
  const year = Number(month.slice(0, 4));
  const [tab, setTab] = useState<Tab>(only?.[0] || "team");
  const [v, setV] = useState<View | null>(null);
  const [hub, setHub] = useState<Hub | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusRep, setFocusRep] = useState("");
  const load = useCallback(async () => {
    const [a, h] = await Promise.all([fetch(`/api/admin/sales?year=${year}&month=${month}`, { cache: "no-store" }).then(r => r.json()), fetch(`/api/sales/hub?year=${year}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null)]);
    if (a?.plan) setV(a); else toast(a?.error || "تعذر التحميل", "error");
    setHub(h);
  }, [year, month, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { try { const t = sessionStorage.getItem("adm-sales-tab") as Tab | null; if (t && (!only || only.includes(t))) setTab(t); } catch { /* */ } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (t: Tab) => { if (only && !only.includes(t)) return; setTab(t); try { sessionStorage.setItem("adm-sales-tab", t); } catch { /* */ } };

  const run = async (url: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try { await postForecastAction(url, body); toast(ok, "success"); await load(); return true; }
    catch (e) { toast(e instanceof Error ? e.message : "تعذر الحفظ", "error"); return false; } finally { setBusy(false); }
  };
  const fAct = (name: string, extra: Record<string, unknown>, ok: string) => { const r = actionRequest(name, extra, month); return run(r.url, r.body, ok); };
  const tAct = (name: string, extra: Record<string, unknown>, ok: string) => { const r = targetRequest("admin", name, extra, month); return run(r.url, r.body, ok); };
  const sAct = (body: Record<string, unknown>, ok: string) => run("/api/admin/sales", body, ok);

  if (!v) return <Shimmer n={2} h="h-28" className="mt-4" />;
  const mv = v.monthView;
  const approvals = mv.pending.length + v.plan.pending_year_allocations.length + v.plan.pending_breakdowns.length;
  const team = hub?.team || [];
  const annualTotal = team.reduce((s, r) => s + r.annual, 0), ytd = team.reduce((s, r) => s + r.ytd, 0);
  const mT = team.reduce((s, r) => s + r.month_target, 0), mA = team.reduce((s, r) => s + r.month_actual, 0);
  const noPrice = v.products.filter(p => !p.unit_price).length;
  const TABS = ([["team", "الفريق", "reps", 0, ""], ["targets", "الأهداف", "trophy", 0, ""], ["approvals", "الموافقات", "check", approvals, ""], ["spend", "العينات والبرومو", "products", 0, ""], ["clinics-report", "تقرير العيادات", "doctors", 0, ""], ["items", "الأصناف والمناديب", "receipt", hub?.unassigned ? 1 : 0, ""], ["catalog", "العيادات والأسعار", "products", noPrice, ""], ["close", "إقفال الشهر", "calendar", 0, ""]] as Array<[Tab, string, string, number, string]>).filter(x => (!only || only.includes(x[0])) && !(v.manager && (x[0] === "items" || x[0] === "close" || x[0] === "spend")));
  const cur = TABS.some(x => x[0] === tab) ? tab : TABS[0][0]; // a remembered tab this user cannot see falls back to the first

  return <div className="mt-4 space-y-4">
    <Note className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1">يُحتسب المحقق من <b className="font-medium text-[var(--ink)]">فواتير دفترة</b> فقط بعد المرتجعات، وتُحتسب أي عملية بيع لمنتج في أي عيادة <b className="font-medium text-[var(--ink)]">للمندوب المسؤول عن المنتج</b>.{hub?.unassigned ? <> توجد <b className="font-medium text-[var(--ink)]">{Math.round(hub.unassigned).toLocaleString("en-US")} ر.س</b> مبيعات هذا العام لأصناف غير مرتبطة بمنتج له مندوب.</> : null}</span>{hub?.unassigned ? <button type="button" onClick={() => go("items")} className={ACCENT_SM}>ربط الأصناف</button> : null}<ReportLink href="/admin/reports?view=reps" label="تقرير المناديب" /></Note>
    {/* header strip: period + 4 numbers (shown once) */}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className="es-card es-card-in col-span-2 flex items-center justify-between gap-2 !p-3 lg:col-span-1">
        <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(m => shiftM(m, -1))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
        <div className="text-center"><div className="text-[11.5px] text-[var(--muted)]">الفترة</div><div className="text-[14px] font-medium text-[var(--ink)]">{mName(month)}</div></div>
        <button type="button" aria-label="الشهر التالي" onClick={() => setMonth(m => shiftM(m, 1))} className="es-iconbtn"><Icon name="chevron-left" size={18} /></button>
      </div>
      <Stat l={`هدف الفريق ${year}`} v={sar(annualTotal)} s={`محقق ${sar(ytd)} · ${pct(ytd, annualTotal)}%`} p={pct(ytd, annualTotal)} />
      <Stat l={`هدف ${mName(month, false)}`} v={mT ? sar(mT) : "لا يوجد هدف"} s={mT ? `محقق ${sar(mA)} · ${pct(mA, mT)}%` : `محقق ${sar(mA)}، ولم يُوزَّع الهدف على الأشهر`} p={mT ? pct(mA, mT) : 0} />
      <button type="button" onClick={() => go("approvals")} className="es-card es-card-in !p-4 text-right transition hover:bg-[var(--surface-2)]"><KStat size="fit" label="بانتظار موافقتك" value={approvals || "0"} tone={approvals ? "warn" : "ok"} sub={approvals ? `${mv.pending.length} توقع · ${v.plan.pending_year_allocations.length + v.plan.pending_breakdowns.length} أهداف` : "لا يوجد ما هو معلّق"} /></button>
      <button type="button" onClick={() => go("catalog")} className="es-card es-card-in !p-4 text-right transition hover:bg-[var(--surface-2)]"><KStat size="fit" label="العيادات (من دفترة)" value={v.clinics.length} sub={<span className={noPrice ? `font-medium ${INK.bad}` : ""}>{noPrice ? `${noPrice} منتج بلا سعر` : `${v.products.length} منتج مسعّر`}</span>} /></button>
    </div>

    {TABS.length > 1 && <nav aria-label="أقسام المبيعات" className="es-tabs">{TABS.map(([k, l, i, n]) => <button key={k} type="button" aria-pressed={cur === k} onClick={() => go(k)} className="es-tabpill"><Icon name={i} size={16} />{l}{n > 0 && <span className="es-bellcount">{n}</span>}</button>)}</nav>}

    <div key={cur} className="es-fade">
      {cur === "team" && <><PaceBoard /><div className="mt-4"><TeamTab v={v} hub={hub} month={month} onTarget={id => { setFocusRep(id); go("targets"); }} /></div></>}
      {cur === "targets" && <TargetsAdmin v={v} month={month} busy={busy} rep={focusRep} setRep={setFocusRep} onSave={(b, ok) => sAct({ action: "set_target", ...b }, ok)} />}
      {cur === "approvals" && <Approvals v={v} month={month} busy={busy} fAct={fAct} tAct={tAct} />}
      {cur === "spend" && <SpendTab month={month} />}
      {cur === "clinics-report" && <ClinicsReportTab month={month} />}
      {cur === "items" && <ItemProductMap year={year} onChange={() => void load()} />}
      {cur === "catalog" && <Catalog v={v} month={month} busy={busy} readOnly={!!v.manager} onPrice={(product_id, unit_price) => sAct({ action: "set_product_price", product_id, unit_price }, "تم حفظ السعر")} onSync={() => sAct({ action: "sync_clinics" }, "تم تحديث العيادات من دفترة")} onSpecial={b => fAct("set_price", { month, ...b }, "تم حفظ السعر الخاص")} />}
      {cur === "close" && <CloseTab v={v} month={month} busy={busy} fAct={fAct} />}
    </div>
  </div>;
}

function Stat({ l, v, s, p }: { l: string; v: string; s: string; p: number }) {
  return <div className="es-card es-card-in !p-4"><KStat size="fit" label={l} value={v} /><div className="mt-2"><Track value={p} /></div><div className="mt-1.5 truncate text-[11.5px] text-[var(--muted)]">{s}</div></div>;
}
const RepAvatar = ({ name }: { name: string }) => <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[11.5px] font-semibold text-[var(--accent-text)]">{name.split(/\s+/).map(x => x[0]).slice(0, 2).join("").toUpperCase()}</span>;
const unitsChips = (tp: TP[]) => tp.length ? <div className="flex flex-wrap gap-1">{tp.map(t => <Pill key={t.product_id} tone="ok">{t.product} · {t.quantity.toLocaleString("en-US")} وحدة</Pill>)}</div> : null;

/* ═════ الفريق ═════ */
function TeamTab({ v, hub, month, onTarget }: { v: View; hub: Hub | null; month: string; onTarget: (id: string) => void }) {
  const rows = v.plan.reps.map(r => { const h = hub?.team.find(t => t.rep_id === r.id); const m = r.months.find(x => x.month === month); return { r, h, mTarget: Number(m?.amount || 0), mSource: m?.source, yTP: v.targetProducts.filter(t => t.rep_id === r.id && t.period === String(v.year)), mTP: v.targetProducts.filter(t => t.rep_id === r.id && t.period === month) }; });
  return <section className={card}>
    <Head title={`المناديب · ${v.year}`} className="mb-4" />
    <div className="space-y-2">{rows.map(({ r, h, mTarget, mSource, yTP, mTP }) => { const yp = pct(h?.ytd || 0, r.annual_amount), mp = pct(h?.month_actual || 0, mTarget); return <div key={r.id} className="grid grid-cols-1 items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3 lg:grid-cols-[1.2fr_1.4fr_1.4fr_auto]">
      <div className="flex items-center gap-3"><RepAvatar name={r.name} /><div className="min-w-0"><div className="truncate text-[14px] font-medium text-[var(--ink)]">{r.name}</div><div className="flex flex-wrap gap-1 pt-1">{r.year_plan?.status === "pending" && <Pill tone="warn">توزيع بانتظار موافقتك</Pill>}{!r.annual_amount && <Pill tone="bad">بلا هدف</Pill>}{(h?.pending || 0) > 0 && <Pill>{h!.pending} معلق</Pill>}</div></div></div>
      <div><div className="mb-1.5 flex justify-between gap-2 text-[11.5px]"><span className="text-[var(--muted)]">السنة</span><b className="font-medium tabular-nums text-[var(--ink)]">{sar(h?.ytd || 0)} / {r.annual_amount ? sar(r.annual_amount) : "—"}</b></div><Track value={yp} /><div className="mt-1.5">{unitsChips(yTP)}</div></div>
      <div><div className="mb-1.5 flex justify-between gap-2 text-[11.5px]"><span className="text-[var(--muted)]">{mName(month, false)}{mSource === "admin" ? " · من المدير" : ""}</span><b className="font-medium tabular-nums text-[var(--ink)]">{sar(h?.month_actual || 0)} / {mTarget ? sar(mTarget) : "—"}</b></div><Track value={mp} /><div className="mt-1.5 text-[11px] text-[var(--muted)]">توقعه المعتمد {h?.month_forecast ? sar(h.month_forecast) : "—"}</div>{unitsChips(mTP)}</div>
      <B k="primary" onClick={() => onTarget(r.id)}><Icon name="trophy" size={15} />حدّد الهدف</B>
    </div>; })}</div>
  </section>;
}
/* ═════ الأهداف: مبلغ ⇄ وحدات حسب سعر المنتج ═════ */
function TargetsAdmin({ v, month, busy, rep, setRep, onSave }: { v: View; month: string; busy: boolean; rep: string; setRep: (id: string) => void; onSave: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [kind, setKind] = useState<"year" | "month">("year");
  const period = kind === "year" ? String(v.year) : month;
  const r = v.plan.reps.find(x => x.id === rep) || null;
  const existing = useMemo(() => v.targetProducts.filter(t => t.rep_id === rep && t.period === period), [v.targetProducts, rep, period]);
  const [rows, setRows] = useState<Record<string, { mode: "amount" | "units"; value: number }>>({});
  useEffect(() => { setRows(Object.fromEntries(v.products.map(p => { const e = existing.find(x => x.product_id === p.id); return [p.id, { mode: e?.mode || "units", value: e ? (e.mode === "units" ? e.quantity : e.amount) : 0 }]; }))); }, [existing, v.products]);
  const calc = v.products.map(p => { const x = rows[p.id] || { mode: "units" as const, value: 0 }; const price = Number(p.unit_price || 0); const units = x.mode === "units" ? Math.round(x.value) : price ? Math.floor(x.value / price) : 0; const amount = x.mode === "units" ? units * price : x.value; return { p, x, price, units, amount }; });
  const total = calc.reduce((s, c) => s + c.amount, 0), totalUnits = calc.reduce((s, c) => s + c.units, 0);
  const current = kind === "year" ? r?.annual_amount || 0 : Number(r?.months.find(m => m.month === month)?.amount || 0);
  const locked = kind === "year" && r && (r.year_plan?.status === "pending" || !!r.approved_year_plan);
  const missing = calc.filter(c => c.x.value > 0 && !c.price);
  return <div className="space-y-4">
    <section className={card}>
      <Head title="حدّد هدفًا للمندوب" className="mb-3" />
      <div className="es-tabs flex-wrap">{v.plan.reps.map(x => <button key={x.id} type="button" aria-pressed={rep === x.id} onClick={() => setRep(x.id)} className="es-tabpill">{x.name}</button>)}</div>
      {!r ? <Empty icon="reps" title="اختر المندوب من الأعلى" /> : <>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="es-tabs rounded-2xl bg-[var(--surface-2)] p-1">{([["year", `هدف سنوي ${v.year}`], ["month", `هدف شهر ${mName(month, false)}`]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`es-tabpill !h-9 ${kind === k ? "!bg-[var(--surface)]" : "!bg-transparent"}`}>{l}</button>)}</div>
          <span className="text-[12px] text-[var(--muted)]">الهدف الحالي: <b className="font-medium text-[var(--ink)]">{current ? sar(current) : "لا يوجد"}</b></span>
        </div>
        {locked && <Note tone="warn" className="mt-3">أرسل المندوب توزيع الهدف السنوي، لذا فالهدف السنوي مُقفل. يمكنك تحديد هدف شهري بدلًا من ذلك، أو مراجعة التوزيع من «الموافقات».</Note>}
        {kind === "month" && <Note className="mt-3">يُخصم هدف الشهر الذي تحدده من الهدف السنوي، ويوزّع المندوب المتبقي على بقية الأشهر.</Note>}
        <div className="mt-4 space-y-2">{calc.map(({ p, x, price, units, amount }) => <div key={p.id} className="grid grid-cols-1 items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-3 sm:grid-cols-[1fr_auto_auto_1fr]">
          <div><div className="text-[14px] font-medium text-[var(--ink)]">{p.name}</div><div className={`text-[11.5px] ${price ? "text-[var(--muted)]" : `font-medium ${INK.bad}`}`}>{price ? `سعر الوحدة ${sar(price)}` : "بلا سعر، حدّده من «العيادات والأسعار»"}</div></div>
          <div className="flex gap-1 rounded-xl bg-[var(--surface)] p-1">{([["units", "وحدات"], ["amount", "ر.س"]] as const).map(([m, l]) => <button key={m} type="button" aria-pressed={x.mode === m} onClick={() => setRows(o => ({ ...o, [p.id]: { mode: m, value: m === x.mode ? x.value : m === "units" ? units : amount } }))} className={`h-8 rounded-lg px-3 text-[12.5px] font-medium transition ${x.mode === m ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"}`}>{l}</button>)}</div>
          <input type="number" min={0} inputMode="decimal" disabled={!!locked} value={x.value || ""} placeholder="0" aria-label={`هدف ${p.name}`} onChange={e => setRows(o => ({ ...o, [p.id]: { ...x, value: Math.max(0, Number(e.target.value) || 0) } }))} className={`${FIELD} !w-40 text-center !text-base font-medium tabular-nums`} />
          <div className="rounded-xl bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--ink-soft)]">= <b className="font-medium tabular-nums text-[var(--ink)]">{x.mode === "units" ? sar(amount) : `${units.toLocaleString("en-US")} وحدة`}</b>{x.mode === "amount" && price > 0 && x.value > 0 && x.value % price !== 0 && <span className="block text-[11px] text-[var(--muted)]">المتبقي {sar(x.value - units * price)} أقل من وحدة</span>}</div>
        </div>)}</div>
        <div className="es-hero mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[20px] p-4">
          <div><div className="text-[12px] text-[var(--ink-soft)]">الهدف الجديد</div><div className="flex items-baseline"><span className="es-num es-num-fit">{sar(total)}</span><span className="es-unit">{totalUnits.toLocaleString("en-US")} وحدة</span></div>{current > 0 && <div className="text-[11.5px] text-[var(--ink-soft)]">{total > current ? "أعلى" : total < current ? "أقل" : "مساوٍ"}{total !== current ? ` بـ ${sar(Math.abs(total - current))} من الحالي` : " للحالي"}</div>}</div>
          <button type="button" disabled={busy || !!locked || !total || missing.length > 0} onClick={() => void onSave({ rep_id: rep, period, lines: calc.filter(c => c.x.value > 0).map(c => ({ product_id: c.p.id, mode: c.x.mode, value: c.x.value })) }, `تم حفظ هدف ${r.name} وسيظهر في صفحته`)} className="es-btn-accent disabled:opacity-40">حفظ الهدف</button>
        </div>
      </>}
    </section>
    <section className={card}>
      <Head title={`أهداف الشهور · ${v.year}`} sub="الخط الأعرض حدّده المدير، والعادي توزيع المندوب المعتمد" className="mb-3" />
      <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[900px] text-[12px] text-[var(--ink)]">
        <thead className="text-[11px] text-[var(--muted)]"><tr className="border-b border-[var(--border)]"><th className="p-2 text-right font-medium">المندوب</th>{Array.from({ length: 12 }, (_, i) => `${v.year}-${String(i + 1).padStart(2, "0")}`).map(m => <th key={m} className={`p-2 font-medium ${m === month ? "text-[var(--accent-text)]" : ""}`}>{mName(m, false)}</th>)}<th className="p-2 font-medium">السنة</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{v.plan.reps.map(x => <tr key={x.id}><td className="p-2 font-medium">{x.name}</td>{x.months.map(m => <td key={m.month} className={`p-2 text-center tabular-nums ${m.month === month ? "bg-[var(--surface-2)]" : ""}`}>{Number(m.amount) ? <span className={m.source === "admin" ? "font-semibold" : "text-[var(--ink-soft)]"} title={m.source === "admin" ? "حدده المدير" : "توزيع المندوب"}>{short(Number(m.amount))}</span> : <span className="text-[var(--muted)]">—</span>}</td>)}<td className="p-2 text-center font-semibold tabular-nums">{x.annual_amount ? short(x.annual_amount) : "—"}</td></tr>)}</tbody>
      </table></div>
    </section>
  </div>;
}

/* ═════ الموافقات: كل اللي محتاج قرارك في مكان واحد ═════ */
function Approvals({ v, month, busy, fAct, tAct }: { v: View; month: string; busy: boolean; fAct: (n: string, e: Record<string, unknown>, ok: string) => Promise<boolean>; tAct: (n: string, e: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const mv = v.monthView;
  const cl = (id: string) => v.clinics.find(c => c.id === id)?.name || "عيادة";
  const pr = (id: string) => v.products.find(p => p.id === id)?.name || "منتج";
  const price = (c: string, p: string) => Number(mv.prices.find(x => x.clinic_id === c && x.product_id === p)?.price ?? v.specialPrices.find(x => x.clinic_id === c && x.product_id === p)?.price ?? v.products.find(x => x.id === p)?.unit_price ?? 0);
  const none = !mv.pending.length && !v.plan.pending_year_allocations.length && !v.plan.pending_breakdowns.length;
  if (none) return <section className={card}><Empty icon="check" title={`لا يوجد ما ينتظر قرارك في ${mName(month)}`} /></section>;
  return <div className="space-y-4">
    {mv.pending.length > 0 && <Group title="توقعات المناديب" hint="لا يُفعَّل التوقع إلا بعد اعتماده، ويمكنك تعديل الكميات قبل الاعتماد" n={mv.pending.length}>{mv.pending.map(f => <ForecastCard key={f.id} f={f} busy={busy} cl={cl} pr={pr} price={price}
      onApprove={() => fAct("approve", { forecast_id: f.id }, `تم اعتماد توقع ${f.rep_name}`)} onEdit={lines => fAct("approve", { forecast_id: f.id, lines }, `تم تعديل توقع ${f.rep_name} واعتماده`)} onReject={reason => fAct("reject", { forecast_id: f.id, reason }, "تم رفض التوقع")} />)}</Group>}
    {v.plan.pending_year_allocations.length > 0 && <Group title="توزيع الهدف السنوي" hint="قسّم المندوب هدفه على الشهور" n={v.plan.pending_year_allocations.length}>{v.plan.pending_year_allocations.map(q => <Decision key={q.id} busy={busy} who={q.rep_name || ""} title={`توزيع ${q.year ?? ""}`} badge="توزيع"
      detail={<div className="mt-2 grid grid-cols-3 gap-1 sm:grid-cols-6">{(q.months || []).map(m => <span key={m.month} className="rounded-lg bg-[var(--surface)] px-2 py-1 text-center text-[11px] tabular-nums"><b className="font-medium text-[var(--ink)]">{mName(String(m.month).slice(0, 7), false)}</b><br />{short(Number(m.amount))}</span>)}</div>}
      onApprove={() => tAct("approve_year", { id: q.id }, "تم اعتماد التوزيع")} onReject={reason => tAct("reject_year", { id: q.id, reason }, "تم رفض التوزيع")} />)}</Group>}
    {v.plan.pending_breakdowns.length > 0 && <Group title="تفصيل هدف الشهر على العيادات" hint="" n={v.plan.pending_breakdowns.length}>{v.plan.pending_breakdowns.map(q => <Decision key={q.id} busy={busy} who={q.rep_name || ""} title={`تفصيل ${q.month ? mName(q.month) : ""}`} badge="تفصيل"
      detail={<div className="mt-1 space-y-0.5">{(q.lines || []).map(l => <div key={`${l.clinic_id}${l.product_id}`} className="flex justify-between gap-2 text-[11.5px]"><span>{cl(l.clinic_id)} · {pr(l.product_id)}</span><b className="font-medium tabular-nums text-[var(--ink)]">{Number(l.quantity)} × {sar(Number(l.unit_price || 0))}</b></div>)}</div>}
      onApprove={() => tAct("approve_breakdown", { id: q.id }, "تم اعتماد التفصيل")} onReject={reason => tAct("reject_breakdown", { id: q.id, reason }, "تم رفض التفصيل")} />)}</Group>}
  </div>;
}
function Group({ title, hint, n, children }: { title: string; hint: string; n: number; children: React.ReactNode }) {
  return <section className={card}><Head title={<span className="flex items-center gap-2">{title}<span className="es-bellcount">{n}</span></span>} sub={hint || undefined} className="mb-4" /><div className="space-y-2">{children}</div></section>;
}
function Reject({ busy, onReject }: { busy: boolean; onReject: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return <div className="es-fade mt-3 flex gap-2"><input autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder="سبب الرفض (يطّلع عليه المندوب)" aria-label="سبب الرفض" className={`${FIELD} flex-1 !bg-[var(--surface)]`} /><button type="button" className="es-btn-soft !bg-[var(--danger)] !text-[var(--surface)] disabled:opacity-40" disabled={busy || !reason.trim()} onClick={() => onReject(reason.trim())}>تأكيد الرفض</button></div>;
}
function Decision({ who, title, badge, detail, busy, onApprove, onReject }: { who: string; title: string; badge: string; detail: React.ReactNode; busy: boolean; onApprove: () => void; onReject: (reason: string) => void }) {
  const [rej, setRej] = useState(false);
  return <div className="rounded-2xl bg-[var(--surface-2)] p-3">
    <div className="flex flex-wrap items-start gap-3"><RepAvatar name={who || "?"} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><b className="text-[13.5px] font-medium text-[var(--ink)]">{who}</b><Pill>{badge}</Pill></div><div className="text-[13px] text-[var(--ink-soft)]">{title}</div><div className="text-[12px] text-[var(--muted)]">{detail}</div></div>
      <div className="flex flex-wrap gap-1.5"><B k="ok" disabled={busy} onClick={onApprove}><Icon name="check" size={15} />اعتماد</B><B k="no" disabled={busy} onClick={() => setRej(x => !x)}>رفض</B></div></div>
    {rej && <Reject busy={busy} onReject={onReject} />}
  </div>;
}
function ForecastCard({ f, busy, cl, pr, price, onApprove, onEdit, onReject }: { f: Pending; busy: boolean; cl: (id: string) => string; pr: (id: string) => string; price: (c: string, p: string) => number; onApprove: () => void; onEdit: (lines: Array<{ clinic_id: string; product_id: string; qty: number }>) => void; onReject: (reason: string) => void }) {
  const [edit, setEdit] = useState(false); const [rej, setRej] = useState(false);
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(f.lines.map(l => [`${l.clinic_id}:${l.product_id}`, Number(l.quantity)])));
  const total = f.lines.reduce((s, l) => s + (q[`${l.clinic_id}:${l.product_id}`] ?? 0) * price(l.clinic_id, l.product_id), 0), units = Object.values(q).reduce((a, b) => a + b, 0);
  return <div className="rounded-2xl bg-[var(--surface-2)] p-3">
    <div className="flex flex-wrap items-center gap-3"><RepAvatar name={f.rep_name} /><div className="min-w-0 flex-1"><b className="text-[13.5px] font-medium text-[var(--ink)]">{f.rep_name}</b><div className="text-[11.5px] text-[var(--muted)]">{f.status === "change_requested" ? "طلب تعديل على توقع معتمد" : "توقع جديد"}{f.reason ? ` · السبب: ${f.reason}` : ""}</div></div><div className="text-left"><div className="text-[17px] font-medium tabular-nums text-[var(--ink)]">{sar(total)}</div><div className="text-[11px] text-[var(--muted)]">{units} وحدة · {f.lines.length} سطر</div></div></div>
    <div className="mt-3 grid gap-1 sm:grid-cols-2">{f.lines.map(l => { const k = `${l.clinic_id}:${l.product_id}`; return <Line key={k} className="!bg-[var(--surface)]"><span className="min-w-0 truncate"><b className="font-medium">{cl(l.clinic_id)}</b> · {pr(l.product_id)}</span>{edit ? <input type="number" min={0} value={q[k] ?? 0} aria-label="الكمية" onChange={e => setQ(o => ({ ...o, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))} className={`${FIELD_SM} w-20 text-center font-medium`} /> : <b className="shrink-0 font-medium tabular-nums">{q[k]} وحدة</b>}</Line>; })}</div>
    <div className="mt-3 flex flex-wrap justify-end gap-1.5">
      {!edit ? <><B k="ok" disabled={busy} onClick={onApprove}><Icon name="check" size={15} />اعتماد</B><B k="edit" disabled={busy} onClick={() => setEdit(true)} className="!bg-[var(--surface)]"><Icon name="pen" size={15} />تعديل الكميات</B><B k="no" disabled={busy} onClick={() => setRej(x => !x)}>رفض</B></>
        : <><B k="ok" disabled={busy} onClick={() => onEdit(f.lines.map(l => ({ clinic_id: l.clinic_id, product_id: l.product_id, qty: q[`${l.clinic_id}:${l.product_id}`] ?? 0 })))}>حفظ التعديل والاعتماد</B><B k="ghost" className="!bg-[var(--surface)]" onClick={() => setEdit(false)}>إلغاء</B></>}
    </div>
    {rej && <Reject busy={busy} onReject={onReject} />}
  </div>;
}

/* ═════ العينات والبرومو — نظرة المالك ═════ */
type DoctorSample = { doctor_id: string; doctor_name: string; clinic_name: string; product_name: string; total_units: number };
type PromoDetail = { date: string; type: string; amount: number; place: string; doctors: string[]; desc: string };
type RepSpend = {
  rep_name: string; product_name: string | null; sample_pct: number; promo_pct: number;
  samples: { budget_units: number; used_units: number; used_cost: number; remaining_units: number };
  promo: { budget_amount: number; used_amount: number; remaining_amount: number; by_type: Record<string, number>; details?: PromoDetail[] };
  prev_month: { units: number; sales: number; unit_cost: number };
  doctor_samples: DoctorSample[];
};
const promoLabel: Record<string, string> = { pms: "PMS", lunch: "غداء/عشاء", rtd: "RTD", other: "أخرى" };

function SpendTab({ month }: { month: string }) {
  const [data, setData] = useState<{ month: string; reps: RepSpend[] } | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setData(null); setErr(""); fetch(`/api/admin/sales/spend?month=${month}`, { cache: "no-store" }).then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error(j?.error || `خطأ ${r.status}`); return j; }).then(setData).catch(e => setErr(e.message || String(e))); }, [month]);

  if (err) return <section className={card}><Empty icon="alert" title={err} /></section>;
  if (!data) return <Shimmer n={2} h="h-32" />;
  if (!data.reps.length) return <section className={card}><Empty icon="samples" title="لا توجد بيانات عينات أو برومو من «المالية» لهذا الشهر" /></section>;

  const totSBudget = data.reps.reduce((s, r) => s + r.samples.budget_units, 0);
  const totSUsed = data.reps.reduce((s, r) => s + r.samples.used_units, 0);
  const totPBudget = data.reps.reduce((s, r) => s + r.promo.budget_amount, 0);
  const totPUsed = data.reps.reduce((s, r) => s + r.promo.used_amount, 0);

  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <MiniStat l="ميزانية العينات" v={`${Math.round(totSBudget).toLocaleString("en-US")} وحدة`} />
      <MiniStat l="المُستخدم" v={`${Math.round(totSUsed).toLocaleString("en-US")} وحدة`} warn={totSUsed > totSBudget} />
      <MiniStat l="ميزانية البرومو" v={sar(totPBudget)} />
      <MiniStat l="المصروف" v={sar(totPUsed)} warn={totPUsed > totPBudget} />
    </div>

    <div className="space-y-3">{data.reps.map(r => {
      const isOpen = open === r.rep_name;
      const sPct = r.samples.budget_units ? Math.round(r.samples.used_units / r.samples.budget_units * 100) : 0;
      const pPct = r.promo.budget_amount ? Math.round(r.promo.used_amount / r.promo.budget_amount * 100) : 0;
      const sOver = r.samples.remaining_units < 0;
      const pOver = r.promo.remaining_amount < 0;

      return <section key={r.rep_name} className={card}>
        <button type="button" onClick={() => setOpen(isOpen ? null : r.rep_name)} aria-expanded={isOpen} className="flex w-full items-center gap-3 text-right">
          <RepAvatar name={r.rep_name} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><b className="text-[14px] font-medium text-[var(--ink)]">{r.rep_name}</b>{r.product_name && <Pill tone="ok">{r.product_name}</Pill>}</div>
            <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 text-[11.5px] sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-[var(--muted)]">عينات</span>
                <div className="flex-1"><Track value={sPct} tone={sOver ? "bad" : undefined} /></div>
                <b className={`shrink-0 font-medium tabular-nums ${sOver ? INK.bad : "text-[var(--ink)]"}`}>{Math.round(r.samples.used_units)} / {Math.round(r.samples.budget_units)}</b>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-[var(--muted)]">برومو</span>
                <div className="flex-1"><Track value={pPct} tone={pOver ? "bad" : undefined} /></div>
                <b className={`shrink-0 font-medium tabular-nums ${pOver ? INK.bad : "text-[var(--ink)]"}`}>{sar(r.promo.used_amount)} / {sar(r.promo.budget_amount)}</b>
              </div>
            </div>
          </div>
          <Chev open={isOpen} />
        </button>

        {isOpen && <div className="es-fade mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <div className="grid gap-4 lg:grid-cols-2">
            {/* per-doctor samples */}
            <div>
              <H4>عينات حسب الطبيب</H4>
              {r.doctor_samples.length === 0
                ? <Note className="text-center !text-[12px]">لم يسجّل عينات لأطباء هذا الشهر</Note>
                : <div className="max-h-72 space-y-1 overflow-y-auto">{r.doctor_samples.map((ds, i) =>
                    <Line key={i}>
                      <div className="min-w-0"><b className="font-medium">{ds.doctor_name}</b>{ds.clinic_name && <span className="text-[var(--muted)]"> · {ds.clinic_name}</span>}</div>
                      <div className="shrink-0 text-left"><b className="font-medium tabular-nums">{ds.total_units}</b> <span className="text-[var(--muted)]">{ds.product_name}</span></div>
                    </Line>
                  )}</div>}
            </div>

            {/* promo details */}
            <div>
              <H4>تفاصيل البرومو</H4>
              {Object.keys(r.promo.by_type).length === 0 && (!r.promo.details || r.promo.details.length === 0)
                ? <Note className="text-center !text-[12px]">لم يسجّل مصروفات برومو هذا الشهر</Note>
                : <>
                  <div className="mb-2 flex flex-wrap gap-1">{Object.entries(r.promo.by_type).map(([t, v]) => <Pill key={t}>{promoLabel[t] || t}: {sar(v)}</Pill>)}</div>
                  {r.promo.details && r.promo.details.length > 0 && <div className="max-h-72 space-y-1 overflow-y-auto">{r.promo.details.map((pd, i) =>
                    <div key={i} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--ink)]">
                      <div className="flex justify-between gap-2"><span><b className="font-medium">{promoLabel[pd.type] || pd.type}</b>{pd.place && ` · ${pd.place}`}{pd.desc && ` · ${pd.desc}`}</span><b className="shrink-0 font-medium tabular-nums">{sar(pd.amount)}</b></div>
                      {pd.doctors.length > 0 && <div className="mt-0.5 text-[11px] text-[var(--muted)]">الأطباء: {pd.doctors.join("، ")}</div>}
                      <div className="text-[11px] text-[var(--muted)]">{pd.date}</div>
                    </div>
                  )}</div>}
                </>}
            </div>
          </div>

          <Note className="!text-[12px]">
            الشهر السابق: بيع <b className="font-medium text-[var(--ink)]">{Math.round(r.prev_month.units).toLocaleString("en-US")} وحدة</b> بقيمة <b className="font-medium text-[var(--ink)]">{sar(r.prev_month.sales)}</b> · النسب: عينات {r.sample_pct}% · برومو {r.promo_pct}%
          </Note>
        </div>}
      </section>;
    })}</div>
  </div>;
}

function MiniStat({ l, v, warn }: { l: string; v: string; warn?: boolean }) {
  return <div className="es-card es-card-in !p-4"><KStat size="fit" label={l} value={v} tone={warn ? "bad" : undefined} /></div>;
}

/* ═════ تقرير العيادات — مبيعات مقابل مصاريف ═════ */
type ClinicReport = {
  clinic_id: string; clinic_name: string;
  total_sales: number; total_units_sold: number; total_samples: number;
  unpaid: number; overdue: number;
  sales_by_rep: Array<{ rep: string; product: string; sales: number; units: number }>;
  samples_by_rep: Array<{ rep: string; product: string; units: number }>;
};

function ClinicsReportTab({ month }: { month: string }) {
  const [data, setData] = useState<{ month: string; clinics: ClinicReport[]; totals: { sales: number; samples: number; unpaid: number; overdue: number }; receivables: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { setData(null); setErr(""); fetch(`/api/admin/sales/clinics-report?month=${month}`, { cache: "no-store" }).then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error(j?.error || `خطأ ${r.status}`); return j; }).then(setData).catch(e => setErr(e.message || String(e))); }, [month]);

  if (err) return <section className={card}><Empty icon="alert" title={err} /></section>;
  if (!data) return <Shimmer n={2} h="h-28" />;

  const filtered = data.clinics.filter(c => !q.trim() || c.clinic_name.toLowerCase().includes(q.trim().toLowerCase()));

  return <div className="space-y-4">
    <div className={`grid grid-cols-2 gap-3 ${data.receivables ? "lg:grid-cols-4" : ""}`}>
      <MiniStat l="إجمالي المبيعات" v={sar(data.totals.sales)} />
      <MiniStat l="عينات موزّعة" v={`${data.totals.samples.toLocaleString("en-US")} وحدة`} />
      {data.receivables && <>
        <MiniStat l="رصيد مستحق" v={sar(data.totals.unpaid)} warn={data.totals.unpaid > 0} />
        <MiniStat l="متأخر" v={sar(data.totals.overdue)} warn={data.totals.overdue > 0} />
      </>}
    </div>

    <section className={card}>
      <Head title={`العيادات · ${mName(month)} (${data.clinics.length})`} className="mb-3" />
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث عن عيادة" aria-label="ابحث عن عيادة" className={`${FIELD} mb-3`} />

      <div className="space-y-2">{filtered.map(c => {
        const isOpen = open === c.clinic_id;
        return <div key={c.clinic_id} className="rounded-2xl bg-[var(--surface-2)]">
          <button type="button" onClick={() => setOpen(isOpen ? null : c.clinic_id)} aria-expanded={isOpen} className="flex w-full items-center gap-3 p-3 text-right">
            <div className="min-w-0 flex-1">
              <b className="text-[13.5px] font-medium text-[var(--ink)]">{c.clinic_name}</b>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
                <span>مبيعات: <b className="font-medium tabular-nums text-[var(--ink)]">{sar(c.total_sales)}</b></span>
                <span>عينات: <b className="font-medium tabular-nums text-[var(--ink)]">{c.total_samples} وحدة</b></span>
                {c.unpaid > 0 && <span>مستحق: <b className={`font-medium tabular-nums ${INK.warn}`}>{sar(c.unpaid)}</b></span>}
                {c.overdue > 0 && <span>متأخر: <b className={`font-medium tabular-nums ${INK.bad}`}>{sar(c.overdue)}</b></span>}
              </div>
            </div>
            <Chev open={isOpen} />
          </button>

          {isOpen && <div className="es-fade border-t border-[var(--border)] p-3">
            <div className="grid gap-3 lg:grid-cols-2">
              <div>
                <H4>المبيعات حسب المندوب</H4>
                {c.sales_by_rep.length === 0
                  ? <p className="text-[12px] text-[var(--muted)]">لا توجد مبيعات</p>
                  : <div className="space-y-1">{c.sales_by_rep.map((s, i) =>
                      <Line key={i} className="!bg-[var(--surface)]">
                        <span><b className="font-medium">{s.rep}</b> · {s.product}</span>
                        <span className="shrink-0 tabular-nums"><b className="font-medium">{sar(s.sales)}</b> · {s.units} وحدة</span>
                      </Line>
                    )}</div>}
              </div>
              <div>
                <H4>العينات الموزّعة</H4>
                {c.samples_by_rep.length === 0
                  ? <p className="text-[12px] text-[var(--muted)]">لا توجد عينات</p>
                  : <div className="space-y-1">{c.samples_by_rep.map((s, i) =>
                      <Line key={i} className="!bg-[var(--surface)]">
                        <span><b className="font-medium">{s.rep}</b> · {s.product}</span>
                        <b className="shrink-0 font-medium tabular-nums">{s.units} وحدة</b>
                      </Line>
                    )}</div>}
              </div>
            </div>
          </div>}
        </div>;
      })}</div>
      {!filtered.length && <Empty icon="clinic" title="لا توجد نتائج" />}
    </section>
  </div>;
}

/* ═════ العيادات (من دفترة) والأسعار ═════ */
function Catalog({ v, month, busy, readOnly, onPrice, onSync, onSpecial }: { v: View; month: string; busy: boolean; readOnly?: boolean; onPrice: (id: string, p: number) => void; onSync: () => void; onSpecial: (b: Record<string, unknown>) => void }) {
  const [edits, setEdits] = useState<Record<string, string>>({}); const [q, setQ] = useState(""); const [sp, setSp] = useState({ clinic_id: "", product_id: "", price: "" });
  const list = v.clinics.filter(c => !q.trim() || `${c.name} ${c.city}`.toLowerCase().includes(q.trim().toLowerCase()));
  return <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.2fr]">
    <div className="space-y-4">
      <section className={card}>
        <Head title="سعر المنتجات" sub="يُستخدم هذا السعر في الأهداف (مبلغ أو وحدات) وفي التوقعات والمبيعات لأي عيادة ليس لها سعر خاص." className="mb-4" />
        <div className="space-y-2">{v.products.map(p => { const val = edits[p.id] ?? (p.unit_price ? String(p.unit_price) : ""); const dirty = edits[p.id] !== undefined && Number(edits[p.id]) !== Number(p.unit_price || 0); return <div key={p.id} className={`flex items-center gap-2 rounded-2xl p-2.5 ${p.unit_price ? "bg-[var(--surface-2)]" : "bg-[color-mix(in_oklab,var(--danger)_10%,var(--surface))]"}`}>
          <b className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--ink)]">{p.name}</b><input type="number" min={0} inputMode="decimal" value={val} placeholder="السعر" aria-label={`سعر ${p.name}`} readOnly={readOnly} onChange={e => setEdits(o => ({ ...o, [p.id]: e.target.value }))} className={`${FIELD_SM} h-10 w-28 text-center font-medium`} /><span className="text-[12px] text-[var(--muted)]">ر.س</span>
          {!readOnly && <B k={dirty ? "ok" : "ghost"} className={dirty ? "" : "!bg-[var(--surface)]"} disabled={busy || !dirty || !(Number(val) > 0)} onClick={() => { onPrice(p.id, Number(val)); setEdits(o => { const n = { ...o }; delete n[p.id]; return n; }); }}>حفظ</B>}</div>; })}</div>
      </section>
      {!readOnly && <section className={card}>
        <Head title="سعر خاص لعيادة" sub={`اختياري. إذا كان للعيادة سعر مختلف فيُطبَّق من ${mName(month)} حتى تغيّره.`} className="mb-4" />
        <div className="grid gap-2 sm:grid-cols-3"><select value={sp.clinic_id} aria-label="العيادة" onChange={e => setSp({ ...sp, clinic_id: e.target.value })} className={FIELD}><option value="">العيادة</option>{v.clinics.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><select value={sp.product_id} aria-label="المنتج" onChange={e => setSp({ ...sp, product_id: e.target.value })} className={FIELD}><option value="">المنتج</option>{v.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><input type="number" min={0} value={sp.price} aria-label="السعر" onChange={e => setSp({ ...sp, price: e.target.value })} placeholder="السعر" className={FIELD} /></div>
        <div className="mt-3 flex justify-end"><B k="primary" disabled={busy || !sp.clinic_id || !sp.product_id || !(Number(sp.price) > 0) || month !== riyadhMonth(new Date())} onClick={() => { onSpecial({ clinic_id: sp.clinic_id, product_id: sp.product_id, price: Number(sp.price) }); setSp({ clinic_id: "", product_id: "", price: "" }); }}>حفظ السعر الخاص</B></div>
        {v.specialPrices.length > 0 && <div className="mt-3 space-y-1">{v.specialPrices.map(s => <Line key={`${s.clinic_id}${s.product_id}`}><span className="min-w-0 truncate">{v.clinics.find(c => c.id === s.clinic_id)?.name || "عيادة قديمة"} · {v.products.find(p => p.id === s.product_id)?.name}</span><b className="shrink-0 font-medium tabular-nums">{sar(s.price)} <span className="font-normal text-[var(--muted)]">من {mName(s.month.slice(0, 7), false)}</span></b></Line>)}</div>}
      </section>}
    </div>
    <section className={card}>
      <Head title={`العيادات من عملاء دفترة (${v.clinics.length})`} sub="هي قائمة العملاء نفسها في مبيعات دفترة، وتظهر للمناديب في التوقعات والمبيعات والأهداف. يُضاف أي عميل جديد في دفترة تلقائيًا مع كل تحديث." className="mb-4"><B k="ghost" disabled={busy} onClick={onSync}><Icon name="repeat" size={15} />تحديث من دفترة</B></Head>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث" aria-label="ابحث في العيادات" className={`${FIELD} mb-3`} />
      <div className="max-h-[560px] space-y-1.5 overflow-y-auto">{list.map(c => <div key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
        <div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{c.name}</div><div className="text-[11px] text-[var(--muted)]">{c.city || "—"} · دفترة #{c.daftra_client_id}</div></div>
        {!!c.unpaid && c.unpaid > 0 && <span className={`text-[11.5px] font-medium ${INK.warn}`}>مستحق {short(c.unpaid)}</span>}
        <Pill tone={c.rep_name ? "ok" : "mute"} className="!bg-[var(--surface)]">{c.rep_name || "غير مرتبط بمندوب"}</Pill>
      </div>)}</div>
      <a href="/sales?tab=settings" className="mt-3 block text-center text-[12px] font-medium text-[var(--accent-text)] hover:underline">ربط العملاء بالمناديب من مبيعات دفترة</a>
    </section>
  </div>;
}

/* ═════ إقفال الشهر ═════ */
function CloseTab({ v, month, busy, fAct }: { v: View; month: string; busy: boolean; fAct: (n: string, e: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const mv = v.monthView; const [rep, setRep] = useState(""); const [reason, setReason] = useState(""); const [sure, setSure] = useState(false);
  const rows = buildReportRows({ targets: mv.targets.map(t => ({ ...t, qty: Number(t.quantity) })) as never, approved_sales: mv.approved_sales as never, approved_forecasts: mv.approved_forecasts as never });
  const name = (id: string, list: Array<{ id: string; name: string }>) => list.find(x => x.id === id)?.name || "—";
  const repsList = v.plan.reps.map(r => ({ id: r.id, name: r.name }));
  const closable = canCloseMonth(month, mv);
  return <div className="space-y-4">
    <section className={card}>
      <Head title={`تقرير ${mName(month)}: المندوب × العيادة × المنتج`} className="mb-3" />
      {!rows.length ? <Empty icon="reports" title="لا توجد أهداف أو مبيعات معتمدة في هذا الشهر بعد" />
        : <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[760px] text-[12.5px] text-[var(--ink)]"><thead className="text-[11px] text-[var(--muted)]"><tr className="border-b border-[var(--border)]">{["المندوب", "العيادة", "المنتج", "التوقع", "الهدف", "المحقق", "قيمة الهدف", "قيمة المحقق"].map(h => <th key={h} className="p-2 text-right font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-[var(--border)] tabular-nums">{rows.map(r => <tr key={`${r.rep_id}${r.clinic_id}${r.product_id}`}><td className="p-2 font-medium">{name(r.rep_id, repsList)}</td><td className="p-2">{name(r.clinic_id, v.clinics)}</td><td className="p-2">{name(r.product_id, v.products)}</td><td className="p-2">{r.forecast_qty}</td><td className="p-2">{r.target_qty}</td><td className={`p-2 font-medium ${r.sold_qty >= r.target_qty && r.target_qty ? INK.ok : ""}`}>{r.sold_qty}</td><td className="p-2">{sar(r.target_value)}</td><td className="p-2 font-medium">{sar(r.sold_value)}</td></tr>)}</tbody></table></div>}
    </section>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={card}>
        <Head title="سماح بإرسال توقع متأخر" sub="بعد اليوم الثالث لا يمكن للمندوب إرسال توقعه إلا باستثناء منك." className="mb-3" />
        <div className="es-tabs flex-wrap">{repsList.map(r => <button key={r.id} type="button" aria-pressed={rep === r.id} onClick={() => setRep(r.id)} className="es-tabpill">{r.name}</button>)}</div>
        <div className="mt-3 flex gap-2"><input value={reason} onChange={e => setReason(e.target.value)} placeholder="السبب" aria-label="السبب" className={`${FIELD} flex-1`} /><B k="edit" className="!h-11" disabled={busy || !rep || !reason.trim() || month !== riyadhMonth(new Date())} onClick={() => void fAct("allow_late", { rep_id: rep, reason: reason.trim() }, "تم السماح").then(ok => { if (ok) { setRep(""); setReason(""); } })}>سماح</B></div>
      </section>
      <section className={card}>
        <Head title="إقفال الشهر" sub="بعد الإقفال لا يمكن تعديل توقعات الشهر أو مبيعاته، ويجب ألا يبقى شيء معلّق." className="mb-3" />
        {mv.is_closed ? <Note tone="ok">هذا الشهر مُقفل</Note>
          : <B k={sure ? "no" : "primary"} className="!h-11 !px-4" disabled={busy || !closable} onClick={() => { if (!sure) { setSure(true); setTimeout(() => setSure(false), 4000); return; } setSure(false); void fAct("close", { month }, "تم إقفال الشهر"); }}>{sure ? "اضغط مرة أخرى للتأكيد، فلا يمكن التراجع" : `إقفال ${mName(month)}`}</B>}
        {!closable && !mv.is_closed && <div className="mt-2 text-[11.5px] text-[var(--muted)]">يُتاح الإقفال في آخر يوم من الشهر بعد إنهاء جميع الموافقات.</div>}
      </section>
    </div>
  </div>;
}
