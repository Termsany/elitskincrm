"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { AREA, Empty, FIELD, OVERLAY, Pill, SHEET, Shimmer, Stat, type Tone } from "@/components/ui";
import { OPEN_STAGES, SCENARIO_AR, SCENARIOS, SET_STAGES, STAGE_AR, type Probs, type SetStage, type Stage } from "@/lib/opportunity-core";

type Opp = { id: string; clinic: string; city: string; doctor: string | null; rep: string; product: string; quantity: number; unit_price: number; stage: Stage; set_stage: SetStage;
  expected_date: string; next_step: string; order_ref: string; lost_reason: string; open_qty: number; open_value: number; invoiced_qty: number; invoiced_value: number; over: boolean; overdue: boolean };
type Opt = { id: string; name: string };
type Data = { today: string; opps: Opp[]; probs: Probs; admin: boolean; owner: boolean; month: { open: number; counted: number; low: number; base: number; high: number };
  options: { clinics: Array<Opt & { city: string }>; products: Array<Opt & { rep_id: string | null }>; reps: Opt[] } };
type Cand = { invoice_id: string; line: number; invoice_no: string; date: string; item: string; quantity: number; unit_price: number; free: number; matched: number };
type Detail = { opp: Opp; events: Array<{ id: string; kind: string; detail: Record<string, unknown>; actor: string | null; at: string }>; candidates: Cand[]; canMatch: boolean };

const num = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n);
const money = (n: number) => `${new Intl.NumberFormat("en-US").format(Math.round(n))} ر.س`;
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const TONE_OF: Record<Stage, Tone> = { qualify: "mute", quote: "mute", negotiate: "warn", confirmed: "ok", partial: "ok", done: "ok", lost: "bad" };
const EVENT_AR: Record<string, string> = { create: "إنشاء", stage: "تغيير المرحلة", date: "تغيير الموعد", edit: "تعديل", match: "مطابقة فاتورة", unmatch: "فك مطابقة" };
const post = (url: string, method: string, body: unknown) => fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, j: await r.json().catch(() => null) as Record<string, unknown> | null })).catch(() => ({ ok: false, j: null as Record<string, unknown> | null }));

function eventText(e: Detail["events"][number]) {
  const d = e.detail as Record<string, string | number | undefined>;
  if (e.kind === "stage") return `${STAGE_AR[d.from as Stage] ?? d.from} ← ${STAGE_AR[d.to as Stage] ?? d.to}${d.order_ref ? ` · مرجع الطلب ${d.order_ref}` : ""}${d.reason ? ` · ${d.reason}` : ""}`;
  if (e.kind === "date") return `من ${day(String(d.from))} إلى ${day(String(d.to))} · ${d.reason}`;
  if (e.kind === "match") return `فاتورة ${d.invoice_no} · ${num(Number(d.quantity))} وحدة`;
  if (e.kind === "unmatch") return `${num(Number(d.quantity))} وحدة · ${d.reason}`;
  if (e.kind === "create") return `${num(Number(d.quantity))} وحدة × ${num(Number(d.unit_price))} · الموعد ${day(String(d.expected_date))}`;
  return "";
}

export default function Opportunities() {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null); const [failed, setFailed] = useState(false);
  const [show, setShow] = useState<"open" | "late" | "closed">("open");
  const [form, setForm] = useState<Record<string, string> | null>(null); const [busy, setBusy] = useState(false);
  const [det, setDet] = useState<Detail | null>(null); const [act, setAct] = useState<Record<string, string> | null>(null);
  const [probs, setProbs] = useState<Probs | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    fetch("/api/opportunities", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: Data | null) => { if (j?.opps) setD(j); else setFailed(true); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);
  const open = useCallback(async (id: string) => {
    const j = await fetch(`/api/opportunities/${id}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null) as Detail | null;
    if (j?.opp) { setDet(j); setAct(null); } else toast("تعذر فتح الفرصة", "error");
  }, [toast]);

  const rows = useMemo(() => !d ? [] : d.opps.filter(o => show === "closed" ? o.stage === "lost" || o.stage === "done" : show === "late" ? o.overdue : o.stage !== "lost" && o.stage !== "done"), [d, show]);
  async function create() {
    if (!form) return;
    setBusy(true); const r = await post("/api/opportunities", "POST", form); setBusy(false);
    if (!r.ok) { toast(String(r.j?.error || "تعذر الحفظ"), "error"); return; }
    toast("تمت إضافة الفرصة", "success"); setForm(null); load();
  }
  async function patch(body: Record<string, unknown>, done: string) {
    if (!det) return;
    setBusy(true); const r = await post(`/api/opportunities/${det.opp.id}`, "PATCH", body); setBusy(false);
    if (!r.ok) { toast(String(r.j?.error || "تعذر الحفظ"), "error"); return; }
    toast(done, "success"); setAct(null); load(); void open(det.opp.id);
  }
  async function saveProbs() {
    if (!probs) return;
    setBusy(true); const r = await post("/api/opportunities", "PUT", probs); setBusy(false);
    if (!r.ok) { toast(String(r.j?.error || "تعذر الحفظ"), "error"); return; }
    toast("تم حفظ الاحتمالات", "success"); setProbs(null); load();
  }

  if (failed) return <Empty title="تعذر تحميل الفرص"><button type="button" onClick={load} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer n={3} />;
  const late = d.opps.filter(o => o.overdue).length, set = (k: string, v: string) => setForm(f => ({ ...(f || {}), [k]: v }));
  return <div className="space-y-3">
    <section className="es-card es-card-in grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label="المفتوح هذا الشهر" value={money(d.month.open)} sub={`${d.month.counted} فرصة موعدها هذا الشهر`} />
      {SCENARIOS.map(s => <Stat key={s} label={`المرجّح · ${SCENARIO_AR[s]}`} value={money(d.month[s])} sub="المفتوح × احتمال المرحلة" />)}
    </section>
    <div className="flex flex-wrap items-center gap-2">
      <div className="es-tabs" role="group" aria-label="عرض الفرص">
        <button type="button" aria-pressed={show === "open"} onClick={() => setShow("open")} className="es-tabpill">المفتوحة</button>
        <button type="button" aria-pressed={show === "late"} onClick={() => setShow("late")} className="es-tabpill">المتأخرة <span className="tabular-nums text-[var(--muted)]">{late}</span></button>
        <button type="button" aria-pressed={show === "closed"} onClick={() => setShow("closed")} className="es-tabpill">المغلقة</button>
      </div>
      <div className="mr-auto flex gap-2">
        {d.owner && <button type="button" onClick={() => setProbs(d.probs)} className="es-btn-soft">احتمالات المراحل</button>}
        <button type="button" onClick={() => setForm({ expected_date: d.today, rep_id: "", clinic_id: "", product_id: "" })} className="es-btn-accent">فرصة جديدة</button>
      </div>
    </div>
    {!rows.length ? <Empty title={show === "late" ? "لا توجد فرص متأخرة" : show === "closed" ? "لا توجد فرص مغلقة" : "لا توجد فرص مفتوحة"}>{show === "open" && "أضف أول فرصة من «فرصة جديدة»."}</Empty>
      : <ul className="grid gap-2 lg:grid-cols-2">{rows.map(o => <li key={o.id}><button type="button" onClick={() => void open(o.id)} className="es-card es-card-in block w-full text-right transition hover:bg-[var(--surface-2)]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><div className="truncate text-[14px] font-semibold text-[var(--ink)]">{o.clinic}</div>
            <div className="truncate text-[12px] text-[var(--muted)]"><span dir="auto">{o.product}</span>{d.admin ? ` · ${o.rep}` : ""}{o.doctor ? ` · ${o.doctor}` : ""}</div></div>
          <div className="flex shrink-0 flex-col items-end gap-1"><Pill tone={TONE_OF[o.stage]}>{STAGE_AR[o.stage]}</Pill>{o.overdue && <Pill tone="bad">متأخرة</Pill>}{o.over && <Pill tone="bad">مطابقة زائدة</Pill>}</div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
          <div><div className="text-[11px] text-[var(--muted)]">الكمية</div><div className="tabular-nums text-[var(--ink)]">{num(o.quantity)}</div></div>
          <div><div className="text-[11px] text-[var(--muted)]">المفوتر</div><div className="tabular-nums text-[var(--ink)]">{num(o.invoiced_qty)}</div></div>
          <div><div className="text-[11px] text-[var(--muted)]">المتبقي المفتوح</div><div className="tabular-nums text-[var(--ink)]">{num(o.open_qty)} · {money(o.open_value)}</div></div>
        </div>
        <div className="mt-2 truncate text-[11.5px] text-[var(--muted)]">الموعد {day(o.expected_date)} · {o.stage === "lost" ? o.lost_reason : o.next_step}</div>
      </button></li>)}</ul>}

    {form && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="فرصة جديدة" onClick={e => { if (e.target === e.currentTarget && !busy) setForm(null); }}>
      <div className={`${SHEET} sm:max-w-lg`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">فرصة جديدة</h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <label className="text-[12px] text-[var(--muted)] sm:col-span-2">العيادة<select value={form.clinic_id || ""} onChange={e => set("clinic_id", e.target.value)} className={`${FIELD} mt-1`}><option value="">اختر العيادة</option>{d.options.clinics.map(c => <option key={c.id} value={c.id}>{c.name}{c.city ? ` — ${c.city}` : ""}</option>)}</select></label>
          <label className="text-[12px] text-[var(--muted)]">المنتج<select value={form.product_id || ""} onChange={e => { const p = d.options.products.find(x => x.id === e.target.value); setForm(f => ({ ...(f || {}), product_id: e.target.value, ...(d.admin && p?.rep_id ? { rep_id: p.rep_id } : {}) })); }} className={`${FIELD} mt-1`}><option value="">اختر المنتج</option>{d.options.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {d.admin && <label className="text-[12px] text-[var(--muted)]">المندوب<select value={form.rep_id || ""} onChange={e => set("rep_id", e.target.value)} className={`${FIELD} mt-1`}><option value="">اختر المندوب</option>{d.options.reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
          <label className="text-[12px] text-[var(--muted)]">الكمية<input type="number" inputMode="decimal" min={0} value={form.quantity || ""} onChange={e => set("quantity", e.target.value)} className={`${FIELD} mt-1 tabular-nums`} /></label>
          <label className="text-[12px] text-[var(--muted)]">سعر الوحدة قبل الضريبة<input type="number" inputMode="decimal" min={0} value={form.unit_price || ""} onChange={e => set("unit_price", e.target.value)} className={`${FIELD} mt-1 tabular-nums`} /></label>
          <label className="text-[12px] text-[var(--muted)]">الموعد المتوقع<input type="date" min={d.today} value={form.expected_date || ""} onChange={e => set("expected_date", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)] sm:col-span-2">الخطوة التالية<input value={form.next_step || ""} maxLength={300} onChange={e => set("next_step", e.target.value)} className={`${FIELD} mt-1`} /></label>
        </div>
        {Number(form.quantity) > 0 && Number(form.unit_price) > 0 && <p className="mt-2 text-[12px] tabular-nums text-[var(--muted)]">قيمة الفرصة {money(Number(form.quantity) * Number(form.unit_price))} قبل الضريبة</p>}
        <div className="mt-4 flex gap-2"><button type="button" onClick={() => void create()} disabled={busy} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button><button type="button" onClick={() => setForm(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}

    {det && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="تفاصيل الفرصة" onClick={e => { if (e.target === e.currentTarget && !busy) setDet(null); }}>
      <div className={`${SHEET} sm:max-w-xl`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><h3 className="truncate text-[16px] font-semibold text-[var(--ink)]">{det.opp.clinic}</h3><div className="text-[12px] text-[var(--muted)]"><span dir="auto">{det.opp.product}</span> · {det.opp.rep}</div></div>
          <Pill tone={TONE_OF[det.opp.stage]}>{STAGE_AR[det.opp.stage]}</Pill>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-[var(--surface-2)] p-3 text-[12.5px]">
          <div><div className="text-[11px] text-[var(--muted)]">الكمية</div><b className="tabular-nums">{num(det.opp.quantity)}</b></div>
          <div><div className="text-[11px] text-[var(--muted)]">المفوتر</div><b className="tabular-nums">{num(det.opp.invoiced_qty)}</b></div>
          <div><div className="text-[11px] text-[var(--muted)]">المتبقي المفتوح</div><b className="tabular-nums">{num(det.opp.open_qty)}</b></div>
          <div className="col-span-3 text-[11.5px] tabular-nums text-[var(--muted)]">صافي سعر الوحدة {num(det.opp.unit_price)} ر.س · الفعلي {money(det.opp.invoiced_value)} · القيمة المفتوحة {money(det.opp.open_value)}</div>
        </div>
        <p className="mt-2 text-[12.5px] leading-6 text-[var(--ink)]">الموعد {day(det.opp.expected_date)}{det.opp.overdue && <span className="text-[var(--danger)]"> · متأخرة، وتبقى خارج التوقع حتى تحديد موعد جديد</span>}<br />الخطوة التالية: {det.opp.next_step}{det.opp.order_ref && <><br />مرجع الطلب: <span dir="ltr">{det.opp.order_ref}</span></>}{det.opp.lost_reason && <><br />سبب الخسارة: {det.opp.lost_reason}</>}</p>

        {!act && <div className="mt-3 flex flex-wrap gap-2">
          {det.opp.stage !== "done" && <button type="button" onClick={() => setAct({ kind: "stage", stage: "" })} className="es-btn-soft !min-h-11">تغيير المرحلة</button>}
          {det.opp.stage !== "done" && det.opp.stage !== "lost" && <button type="button" onClick={() => setAct({ kind: "date", expected_date: "" })} className="es-btn-soft !min-h-11">تغيير الموعد</button>}
        </div>}
        {act?.kind === "stage" && <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
          <label className="block text-[12px] text-[var(--muted)]">المرحلة الجديدة<select value={act.stage} onChange={e => setAct({ ...act, stage: e.target.value })} className={`${FIELD} mt-1`}><option value="">اختر</option>{SET_STAGES.filter(s => s !== det.opp.set_stage).map(s => <option key={s} value={s}>{STAGE_AR[s]}</option>)}</select></label>
          {act.stage === "confirmed" && <label className="block text-[12px] text-[var(--muted)]">مرجع الطلب<input value={act.order_ref || ""} maxLength={80} onChange={e => setAct({ ...act, order_ref: e.target.value })} className={`${FIELD} mt-1`} /></label>}
          {(act.stage === "lost" || det.opp.set_stage === "lost") && <label className="block text-[12px] text-[var(--muted)]">{act.stage === "lost" ? "سبب الخسارة" : "سبب إعادة الفتح"}<textarea rows={2} value={act.reason || ""} maxLength={300} onChange={e => setAct({ ...act, reason: e.target.value })} className={`${AREA} mt-1`} /></label>}
          <div className="flex gap-2"><button type="button" disabled={busy || !act.stage} onClick={() => void patch({ action: "stage", stage: act.stage, order_ref: act.order_ref, reason: act.reason }, "تم تغيير المرحلة")} className="es-btn-accent flex-1 disabled:opacity-40">حفظ</button><button type="button" onClick={() => setAct(null)} className="es-btn-soft">إلغاء</button></div>
        </div>}
        {act?.kind === "date" && <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
          <label className="block text-[12px] text-[var(--muted)]">الموعد الجديد<input type="date" min={d.today} value={act.expected_date} onChange={e => setAct({ ...act, expected_date: e.target.value })} className={`${FIELD} mt-1`} /></label>
          <label className="block text-[12px] text-[var(--muted)]">سبب التغيير<textarea rows={2} value={act.reason || ""} maxLength={300} onChange={e => setAct({ ...act, reason: e.target.value })} className={`${AREA} mt-1`} /></label>
          <div className="flex gap-2"><button type="button" disabled={busy || !act.expected_date} onClick={() => void patch({ action: "date", expected_date: act.expected_date, reason: act.reason }, "تم تغيير الموعد")} className="es-btn-accent flex-1 disabled:opacity-40">حفظ</button><button type="button" onClick={() => setAct(null)} className="es-btn-soft">إلغاء</button></div>
        </div>}

        {det.canMatch && det.opp.stage !== "lost" && <div className="mt-4">
          <div className="text-[12.5px] font-semibold text-[var(--ink)]">مطابقة فواتير دفترة</div>
          {!det.candidates.length ? <p className="mt-1 text-[12px] text-[var(--muted)]">لا توجد فواتير لهذه العيادة وهذا المنتج منذ إنشاء الفرصة.</p>
            : <ul className="mt-1 divide-y divide-[var(--border)]">{det.candidates.map(c => <li key={`${c.invoice_id}-${c.line}`} className="flex flex-wrap items-center gap-2 py-2 text-[12.5px]">
              <div className="min-w-0 flex-1"><div className="text-[var(--ink)]">فاتورة <span dir="ltr">{c.invoice_no}</span> · {day(c.date)}</div><div className="truncate text-[11.5px] tabular-nums text-[var(--muted)]"><span dir="auto">{c.item}</span> · {num(c.quantity)} وحدة × {num(c.unit_price)} · المتاح {num(c.free)}{c.matched > 0 ? ` · مطابَق هنا ${num(c.matched)}` : ""}</div></div>
              {c.free > 0 && det.opp.open_qty > 0 && <button type="button" disabled={busy} onClick={() => void patch({ action: "match", invoice_id: c.invoice_id, line: c.line, quantity: Math.min(c.free, det.opp.open_qty) }, "تمت المطابقة")} className="es-btn-soft !min-h-11">مطابقة {num(Math.min(c.free, det.opp.open_qty))}</button>}
              {c.matched > 0 && <button type="button" disabled={busy} onClick={() => setAct({ kind: "unmatch", invoice_id: c.invoice_id, line: String(c.line) })} className="es-btn-soft !min-h-11">فك</button>}
            </li>)}</ul>}
          {act?.kind === "unmatch" && <div className="mt-2 space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
            <label className="block text-[12px] text-[var(--muted)]">سبب فك المطابقة<textarea rows={2} value={act.reason || ""} maxLength={300} onChange={e => setAct({ ...act, reason: e.target.value })} className={`${AREA} mt-1`} /></label>
            <div className="flex gap-2"><button type="button" disabled={busy} onClick={() => void patch({ action: "unmatch", invoice_id: act.invoice_id, line: Number(act.line), reason: act.reason }, "تم فك المطابقة")} className="es-btn-accent flex-1 disabled:opacity-40">فك المطابقة</button><button type="button" onClick={() => setAct(null)} className="es-btn-soft">إلغاء</button></div>
          </div>}
        </div>}

        <div className="mt-4 text-[12.5px] font-semibold text-[var(--ink)]">السجل</div>
        <ul className="mt-1 space-y-1">{det.events.map(e => <li key={e.id} className="text-[11.5px] leading-6 text-[var(--muted)]"><b className="font-medium text-[var(--ink)]">{EVENT_AR[e.kind] ?? e.kind}</b> · {day(e.at)}{e.actor ? ` · ${e.actor}` : ""}{eventText(e) ? ` · ${eventText(e)}` : ""}</li>)}</ul>
        <button type="button" onClick={() => setDet(null)} disabled={busy} className="es-btn-soft mt-4 w-full">إغلاق</button>
      </div>
    </div>}

    {probs && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="احتمالات المراحل" onClick={e => { if (e.target === e.currentTarget && !busy) setProbs(null); }}>
      <div className={`${SHEET} sm:max-w-lg`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">احتمالات المراحل</h3>
        <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">احتمال الإغلاق لكل مرحلة في ثلاثة سيناريوهات. كل تغيير يُحفظ نسخةً بتاريخه، والتوقع المعتمد يبقى على النسخة التي اعتُمد بها.</p>
        <table className="mt-3 w-full text-[12.5px]"><thead><tr className="text-[var(--muted)]"><th className="py-1 text-right font-medium">المرحلة</th>{SCENARIOS.map(s => <th key={s} className="py-1 text-right font-medium">{SCENARIO_AR[s]} %</th>)}</tr></thead>
          <tbody>{OPEN_STAGES.map(st => <tr key={st}><td className="py-1 text-[var(--ink)]">{STAGE_AR[st]}</td>{SCENARIOS.map(s => <td key={s} className="py-1 pl-2">
            <input type="number" inputMode="numeric" min={0} max={100} aria-label={`${STAGE_AR[st]} ${SCENARIO_AR[s]}`} value={probs[st][s]} onChange={e => setProbs({ ...probs, [st]: { ...probs[st], [s]: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } })} className={`${FIELD} tabular-nums`} /></td>)}</tr>)}</tbody></table>
        <div className="mt-4 flex gap-2"><button type="button" onClick={() => void saveProbs()} disabled={busy} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button><button type="button" onClick={() => setProbs(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}
  </div>;
}
