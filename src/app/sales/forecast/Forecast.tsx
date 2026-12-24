"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { AREA, Empty, OVERLAY, Pill, SHEET, Shimmer, Stat } from "@/components/ui";
import { SCENARIO_AR, SCENARIOS, STAGE_AR, type Stage } from "@/lib/opportunity-core";

type Line = { id: string; clinic: string; product: string; rep: string; open_value: number; expected_date: string; stage?: Stage; why?: string };
type Gap = { clinic_id: string | null; clinic: string; forecast: number; actual: number; gap: number };
type Data = {
  month: string; today: string; running: boolean; admin: boolean; owner: boolean;
  estimate: { actual: number; open: number; counted: number; low: number; base: number; high: number };
  counted: Line[]; excluded: Line[];
  approved: null | { id: string; low: number; base: number; high: number; actual_at_freeze: number; frozen_at: string; by: string | null; note: string };
  versions: Array<{ id: string; base: number; frozen_at: string; by: string | null; note: string }>;
  against: null | { forecast_pct: number | null; gap: number; top_gap: number; priority_pct: number | null; over: number; rows: Gap[]; unforecast: number; accuracy: null | { wape: number; bias: number } };
};
const money = (n: number) => `${new Intl.NumberFormat("en-US").format(Math.round(n))} ر.س`;
const monthName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const stamp = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(d));
const shift = (m: string, by: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + by); return d.toISOString().slice(0, 7); };

export default function Forecast() {
  const toast = useToast();
  const [month, setMonth] = useState(""); const [d, setD] = useState<Data | null>(null); const [failed, setFailed] = useState(false);
  const [ask, setAsk] = useState(false); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback((m: string) => {
    setFailed(false);
    fetch(`/api/forecast${m ? `?month=${m}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: Data | null) => { if (j?.estimate) { setD(j); setMonth(j.month); } else setFailed(true); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(""); }, [load]);
  async function freeze() {
    if (!d) return;
    setBusy(true);
    const r = await fetch("/api/forecast", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ month: d.month, note }) }).then(async x => ({ ok: x.ok, j: await x.json().catch(() => null) })).catch(() => ({ ok: false, j: null }));
    setBusy(false);
    if (!r.ok) { toast(String(r.j?.error || "تعذر الاعتماد"), "error"); return; }
    toast("تم اعتماد التوقع", "success"); setAsk(false); setNote(""); load(d.month);
  }
  if (failed) return <Empty title="تعذر تحميل التوقعات"><button type="button" onClick={() => load(month)} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer n={3} />;
  const a = d.against, e = d.estimate;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => load(shift(d.month, -1))} className="es-btn-soft !min-h-11" aria-label="الشهر السابق">‹</button>
      <div className="min-w-32 text-center text-[14px] font-semibold text-[var(--ink)]">{monthName(d.month)}</div>
      <button type="button" onClick={() => load(shift(d.month, 1))} disabled={d.month >= shift(d.today.slice(0, 7), 3)} className="es-btn-soft !min-h-11 disabled:opacity-40" aria-label="الشهر التالي">›</button>
      {d.owner && d.running && <button type="button" onClick={() => setAsk(true)} className="es-btn-accent mr-auto">{d.approved ? "اعتماد نسخة جديدة" : "اعتماد التوقع"}</button>}
    </div>

    <section className="es-card es-card-in">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--ink)]">{d.running ? "التقدير الجاري" : "ما انتهى إليه الشهر"}</h2>
        <span className="text-[11.5px] text-[var(--muted)]">{d.admin ? "الشركة كلها" : "مبيعاتك وفرصك"} · قبل الضريبة</span>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="الفعلي حتى الآن" value={money(e.actual)} sub="فواتير دفترة" />
        <Stat label="المفتوح المؤهل" value={money(e.open)} sub={`${e.counted} فرصة`} />
        {SCENARIOS.map(s => <Stat key={s} label={SCENARIO_AR[s]} value={money(e[s])} sub="الفعلي + المفتوح × الاحتمال" />)}
      </div>
    </section>

    {d.admin && (d.approved && a ? <section className="es-card es-card-in">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--ink)]">التوقع المعتمد</h2>
        <span className="text-[11.5px] text-[var(--muted)]">اعتُمد {stamp(d.approved.frozen_at)}{d.approved.by ? ` · ${d.approved.by}` : ""} · ثابت لا يتغير بتعديل الفرص</span>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="المعتمد" value={money(d.approved.base)} sub={`متحفظ ${money(d.approved.low)} · متفائل ${money(d.approved.high)}`} />
        <Stat label="الفعلي" value={money(e.actual)} sub={a.forecast_pct == null ? "—" : `${a.forecast_pct}% من المعتمد`} />
        <Stat label={a.gap >= 0 ? "الفجوة" : "تجاوز التوقع"} value={money(Math.abs(a.gap))} sub={a.over > 0 ? `منها تجاوز في عيادات أخرى ${money(a.over)}` : " "} />
        <Stat label="فجوة أكبر 5 عيادات" value={money(a.top_gap)} sub={a.priority_pct == null ? "لا توجد فجوة صافية" : `${a.priority_pct}% من الفجوة الصافية`} />
      </div>
      {a.accuracy && <p className="mt-3 text-[12px] leading-6 text-[var(--muted)]">دقة التوقع بعد الإقفال: متوسط الخطأ المرجّح <b className="tabular-nums text-[var(--ink)]">{a.accuracy.wape}%</b> · الانحياز <b className="tabular-nums text-[var(--ink)]" dir="ltr">{a.accuracy.bias > 0 ? "+" : ""}{a.accuracy.bias}%</b> ({a.accuracy.bias > 0 ? "التوقع أعلى من الفعلي" : a.accuracy.bias < 0 ? "التوقع أقل من الفعلي" : "متوازن"})</p>}
      {a.unforecast > 0 && <p className="mt-2 text-[12px] leading-6 text-[var(--muted)]">مبيعات لعيادات لم تكن في التوقع: <b className="tabular-nums text-[var(--ink)]">{money(a.unforecast)}</b> (غير محسوبة في الفجوات أدناه).</p>}
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[520px] text-[12.5px]">
        <thead><tr className="text-[var(--muted)]"><th className="py-1.5 text-right font-medium">العيادة</th><th className="py-1.5 text-right font-medium">المعتمد</th><th className="py-1.5 text-right font-medium">الفعلي</th><th className="py-1.5 text-right font-medium">الفجوة</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{a.rows.map(r => <tr key={r.clinic_id ?? "-"}>
          <td className="py-1.5 text-[var(--ink)]">{r.clinic}</td><td className="py-1.5 tabular-nums">{money(r.forecast)}</td><td className="py-1.5 tabular-nums">{money(r.actual)}</td>
          <td className="py-1.5 tabular-nums">{r.gap >= 0 ? money(r.gap) : <Pill tone="ok">تجاوز {money(-r.gap)}</Pill>}</td></tr>)}</tbody>
      </table></div>
      {d.approved.note && <p className="mt-2 text-[11.5px] text-[var(--muted)]">ملاحظة الاعتماد: {d.approved.note}</p>}
      {d.versions.length > 1 && <details className="mt-2 text-[11.5px] text-[var(--muted)]"><summary className="cursor-pointer">النسخ السابقة ({d.versions.length - 1})</summary>
        <ul className="mt-1 space-y-0.5">{d.versions.slice(1).map(v => <li key={v.id} className="tabular-nums">{money(v.base)} · {stamp(v.frozen_at)}{v.by ? ` · ${v.by}` : ""}{v.note ? ` · ${v.note}` : ""}</li>)}</ul></details>}
    </section> : <Empty title="لا يوجد توقع معتمد لهذا الشهر">{d.owner && d.running ? "راجع التقدير الجاري ثم اعتمده ليصبح مرجعًا ثابتًا تُقاس عليه الفجوة." : d.running ? "يعتمده المالك من هذه الصفحة." : "لم يُعتمد توقع قبل انتهاء الشهر."}</Empty>)}

    <section className="es-card es-card-in">
      <h2 className="mb-2 text-[14px] font-semibold text-[var(--ink)]">الفرص الداخلة في التقدير <span className="font-normal tabular-nums text-[var(--muted)]">{d.counted.length}</span></h2>
      {!d.counted.length ? <p className="text-[12.5px] text-[var(--muted)]">لا توجد فرص مفتوحة موعدها في هذا الشهر.</p>
        : <ul className="divide-y divide-[var(--border)]">{d.counted.map(o => <li key={o.id} className="flex flex-wrap items-center gap-2 py-2 text-[12.5px]">
          <div className="min-w-0 flex-1"><div className="truncate text-[var(--ink)]">{o.clinic}</div><div className="truncate text-[11.5px] text-[var(--muted)]"><span dir="auto">{o.product}</span>{d.admin ? ` · ${o.rep}` : ""} · {day(o.expected_date)}</div></div>
          <Pill tone="mute">{STAGE_AR[o.stage!]}</Pill><span className="tabular-nums text-[var(--ink)]">{money(o.open_value)}</span></li>)}</ul>}
      {d.excluded.length > 0 && <>
        <h3 className="mb-1 mt-4 text-[12.5px] font-semibold text-[var(--ink)]">خارج التقدير <span className="font-normal tabular-nums text-[var(--muted)]">{d.excluded.length}</span></h3>
        <ul className="divide-y divide-[var(--border)]">{d.excluded.map(o => <li key={o.id} className="flex flex-wrap items-center gap-2 py-2 text-[12.5px]">
          <div className="min-w-0 flex-1"><div className="truncate text-[var(--ink)]">{o.clinic}</div><div className="truncate text-[11.5px] text-[var(--muted)]"><span dir="auto">{o.product}</span>{d.admin ? ` · ${o.rep}` : ""} · {day(o.expected_date)}</div></div>
          <Pill tone={o.why?.startsWith("تأخرت") ? "warn" : "mute"}>{o.why}</Pill><span className="tabular-nums text-[var(--muted)]">{money(o.open_value)}</span></li>)}</ul>
      </>}
    </section>

    {ask && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="اعتماد التوقع" onClick={ev => { if (ev.target === ev.currentTarget && !busy) setAsk(false); }}>
      <div className={`${SHEET} sm:max-w-md`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">اعتماد توقع {monthName(d.month)}</h3>
        <p className="mt-2 text-[13px] leading-7 text-[var(--ink)]">يُحفظ التقدير الأساسي <b className="tabular-nums">{money(e.base)}</b> (متحفظ {money(e.low)} · متفائل {money(e.high)}) مرجعًا ثابتًا للشهر. تعديل الفرص أو الاحتمالات بعد ذلك لا يغيّره.</p>
        <label className="mt-3 block text-[12px] text-[var(--muted)]">{d.approved ? "سبب اعتماد نسخة جديدة" : "ملاحظة (اختيارية)"}<textarea rows={2} value={note} maxLength={300} onChange={ev => setNote(ev.target.value)} className={`${AREA} mt-1`} /></label>
        <div className="mt-4 flex gap-2"><button type="button" onClick={() => void freeze()} disabled={busy} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الاعتماد…" : "اعتماد"}</button><button type="button" onClick={() => setAsk(false)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}
  </div>;
}
