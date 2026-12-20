"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { ACCENT_SM, Empty, FIELD_SM, Note, Pill, Shimmer } from "@/components/ui";
import { convert, type Basis, type Typed } from "@/lib/targets-core";
import type { AnnualEffect } from "@/lib/targets";
import Sheet, { btnGhost, btnPrimary } from "@/components/Sheet";
import { type Both, mName, money, NO_PRICE, units } from "./sales-ui";
import RepGoals from "./RepGoals";

type Prod = { id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; price: number | null; annual: (Typed & Both) | null; distributed: number; remainder: number; sales: Both };
type Data = { year: number; products: Prod[]; reps: Array<{ id: string; name: string }>; can_edit: boolean };

/**
 * «الأهداف»: each rep's month target first (RepGoals), then the owner types each product's annual target in money or units; the other side follows the Daftra price.
 * Products are grouped by their one rep (reps × products). The sales manager sees it read-only.
 */
export default function GoalsTab({ today }: { today: string }) {
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>(`/api/sales?view=targets&year=${year}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [year]);
  useEffect(() => { void load(); }, [load]);
  const groups = useMemo(() => {
    if (!d) return [];
    const g = d.reps.map(r => ({ id: r.id, name: r.name, products: d.products.filter(p => p.rep_id === r.id) }));
    const none = d.products.filter(p => !p.rep_id || !d.reps.some(r => r.id === p.rep_id));
    return none.length ? [...g, { id: "none", name: "بلا مندوب", products: none }] : g;
  }, [d]);
  const total = d?.products.reduce((s, p) => s + (p.annual?.amount ?? 0), 0) ?? 0;

  return <div className="space-y-3">
    <RepGoals today={today} />
    <h2 className="px-1 pt-2 text-[14px] font-semibold text-[var(--ink)]">الأهداف السنوية حسب المنتج</h2>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="السنة السابقة" onClick={() => setYear(year - 1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">›</button>
        <b className="min-w-[4rem] text-center text-[14px] font-semibold tabular-nums text-[var(--ink)]">{year}</b>
        <button type="button" aria-label="السنة التالية" onClick={() => setYear(year + 1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">‹</button>
      </div>
      <span className="text-[12.5px] text-[var(--muted)]">إجمالي الأهداف <b className="font-semibold tabular-nums text-[var(--ink)]">{money(total)}</b></span>
      {d && !d.can_edit && <Pill>عرض فقط</Pill>}
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={3} h="h-24" /> : !d.products.length ? <Empty icon="trophy" title="لا توجد منتجات نشطة" /> : groups.map(g => <section key={g.id} className="es-card !p-4">
      <h3 className="mb-2 text-[14px] font-semibold text-[var(--ink)]">{g.name} {g.id === "none" && <span className="text-[11.5px] font-normal text-[var(--warn)]">— حدّد المندوب في «الربط»</span>}</h3>
      {!g.products.length ? <div className="text-[12px] text-[var(--muted)]">لا منتج مسؤول عنه — يُحدد في «الربط».</div>
        : <div className="divide-y divide-[var(--border)]">{g.products.map(p => <GoalRow key={p.id} p={p} year={year} canEdit={d.can_edit} onSaved={() => void load()} />)}</div>}
    </section>)}
    <Note>المبلغ قبل الضريبة. إذا كتبت مبلغًا تُحسب الوحدات بسعر دفترة الحالي، وإذا كتبت وحدات يُحسب المبلغ — ويبقى ما كتبته هو الأساس عند تغيّر السعر.</Note>
  </div>;
}

function GoalRow({ p, year, canEdit, onSaved }: { p: Prod; year: number; canEdit: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [basis, setBasis] = useState<Basis>(p.annual?.basis ?? "amount");
  const [v, setV] = useState(p.annual ? String(p.annual.value) : "");
  useEffect(() => { setBasis(p.annual?.basis ?? "amount"); setV(p.annual ? String(p.annual.value) : ""); }, [p.annual]);
  const [busy, setBusy] = useState(false);
  const typed = Number(v) || 0;
  const other = typed ? convert({ basis, value: typed }, p.price) : null;
  const dirty = typed > 0 && (basis !== (p.annual?.basis ?? "amount") || typed !== (p.annual?.value ?? 0));
  // nothing is saved before the owner has seen what the change does (`dry`), and a delete is its own button
  const [ask, setAsk] = useState<AnnualEffect | null>(null);
  const body = (del: boolean) => del ? { action: "annual", year, product_id: p.id, delete: true } : { action: "annual", year, product_id: p.id, basis, value: typed };
  async function preview(del: boolean) {
    setBusy(true);
    const r = await api<AnnualEffect>("/api/sales", { body: { ...body(del), dry: true } });
    setBusy(false);
    if (r.ok) setAsk(r.data); else toast(r.error, "error");
  }
  async function confirm() {
    if (!ask) return;
    setBusy(true);
    const r = await api("/api/sales", { body: body(ask.action === "delete") });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(ask.action === "delete" ? `حُذف هدف ${p.name}` : `حُفظ هدف ${p.name}`, "success"); setAsk(null); onSaved();
  }
  const fmt = (x: number | null, b: Basis) => x === null ? NO_PRICE : b === "amount" ? money(x) : units(x);
  const b0: Basis = ask?.annual_before?.basis ?? "amount", b1: Basis = ask?.annual_after?.basis ?? b0;
  return <div className="flex flex-wrap items-center gap-2 py-3">
    <div className="min-w-[9rem] flex-1">
      <div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{p.name}</b></div>
      <div className="text-[11px] text-[var(--muted)]">{p.price ? `سعر دفترة ${money(p.price)}` : <span className="text-[var(--warn)]">{NO_PRICE}</span>}{p.annual && Math.abs(p.remainder) > 0.01 ? ` · غير موزّع ${p.annual.basis === "amount" ? money(p.remainder) : units(p.remainder)}` : ""}</div>
    </div>
    {canEdit ? <>
      <div className="flex h-9 rounded-xl bg-[var(--surface-2)] p-0.5 text-[12px] font-medium">
        <button type="button" aria-pressed={basis === "amount"} onClick={() => setBasis("amount")} className="rounded-[10px] px-2.5 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">ريال</button>
        <button type="button" aria-pressed={basis === "units"} onClick={() => setBasis("units")} className="rounded-[10px] px-2.5 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">وحدات</button>
      </div>
      <input inputMode="decimal" value={v} onChange={e => setV(e.target.value.replace(/[^\d.]/g, ""))} placeholder="الهدف السنوي" aria-label={`هدف ${p.name} ${basis === "amount" ? "بالريال" : "بالوحدات"}`} className={`${FIELD_SM} w-32 text-center tabular-nums`} />
      <span className="w-28 text-[11.5px] tabular-nums text-[var(--muted)]">{!other ? "" : basis === "amount" ? (other.units === null ? NO_PRICE : `= ${units(other.units)}`) : (other.amount === null ? NO_PRICE : `= ${money(other.amount)}`)}</span>
      <button type="button" disabled={!dirty || busy} onClick={() => void preview(false)} className={ACCENT_SM}>{busy ? "…" : "حفظ"}</button>
      {p.annual && <button type="button" disabled={busy} onClick={() => void preview(true)} className="min-h-9 rounded-xl px-2.5 text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--surface-2)]">حذف الهدف</button>}
      {ask && <Sheet title={`${ask.action === "delete" ? "حذف هدف" : "تعديل هدف"} ${p.name} · ${year}`} onClose={() => setAsk(null)} footer={<>
        <button type="button" disabled={busy || !!ask.blocked} onClick={() => void confirm()} className={`${btnPrimary} flex-1`}>{busy ? "جارٍ الحفظ…" : ask.action === "delete" ? "تأكيد الحذف" : "تأكيد الحفظ"}</button>
        <button type="button" onClick={() => setAsk(null)} className={btnGhost}>إلغاء</button></>}>
        <div className="flex items-center justify-between gap-2 text-[13.5px]"><span className="text-[var(--muted)]">الهدف السنوي</span>
          <span className="tabular-nums"><span className="text-[var(--muted)] line-through">{ask.annual_before ? fmt(ask.annual_before.value, b0) : "لا هدف"}</span> ← <b className="font-semibold text-[var(--ink)]">{ask.annual_after ? fmt(ask.annual_after.value, b1) : "لا هدف"}</b></span></div>
        {ask.blocked && <Note tone="bad" className="mt-3">{ask.blocked}</Note>}
        {ask.action === "delete" && <Note tone="warn" className="mt-3">يُحذف هدف السنة كلها مع توزيع الشهور والعيادات، فلا يبقى لهذا المنتج هدف في أي شهر من {year}.</Note>}
        {ask.months.some(m => m.past) && <Note tone="warn" className="mt-3">يتغير هدف أشهر ماضية (المعلَّمة أدناه)، وهي الأشهر التي قد تكون عمولاتها احتُسبت في «المالية». راجعها قبل التأكيد.</Note>}
        {ask.months.length > 0 ? <ul className="mt-3 divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-2)] px-3.5">{ask.months.map(m => <li key={m.month} className="flex items-center justify-between gap-2 py-2 text-[13px]">
          <span className="text-[var(--ink)]">{mName(m.month)} <span className="text-[11.5px] text-[var(--muted)]">{[m.past ? "شهر ماضٍ" : "", m.now === "none" ? "يُلغى" : m.now === "auto" ? "تلقائي" : "محدد"].filter(Boolean).join(" · ")}</span></span>
          <span className="tabular-nums"><span className="text-[var(--muted)] line-through">{fmt(m.before, b0)}</span> ← <b className="font-semibold text-[var(--ink)]">{fmt(m.after, b1)}</b></span>
        </li>)}</ul> : <p className="mt-3 text-[13px] text-[var(--muted)]">لا يتغير هدف أي شهر.</p>}
        {ask.clinics_cleared.length > 0 && <p className="mt-3 text-[12.5px] text-[var(--warn)]">يُلغى توزيع العيادات في: {ask.clinics_cleared.map(x => `${mName(x.month)} (${x.clinics} عيادة)`).join("، ")}.</p>}
        {ask.unallocated > 0 && <p className="mt-3 text-[12.5px] text-[var(--warn)]">غير موزّع بعد التغيير: {fmt(ask.unallocated, b1)} — كل الشهور محددة ولا يحمله أي شهر.</p>}
        <p className="mt-3 text-[12.5px] text-[var(--muted)]">تُحفظ نسخة من الهدف وتوزيعه قبل التغيير في سجل تغييرات الأهداف، ولا تُحذف.</p>
      </Sheet>}
    </> : <div className="text-left text-[12.5px]">{p.annual ? <><b className="font-semibold tabular-nums text-[var(--ink)]">{money(p.annual.amount)}</b><div className="text-[11px] tabular-nums text-[var(--muted)]">{units(p.annual.units)} · الأساس {p.annual.basis === "amount" ? "مبلغ" : "وحدات"}</div></> : <span className="text-[var(--muted)]">لا هدف</span>}</div>}
  </div>;
}
