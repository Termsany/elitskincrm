"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { ACCENT_SM, Empty, FIELD_SM, Note, OVERLAY, Pill, SHEET, Shimmer, SOFT_SM, TONE } from "@/components/ui";
import { convert, monthLockedFor, monthsOf, planYear, splitEven, type Basis, type Typed } from "@/lib/targets-core";
import { type Both, MONTHS, mName, money, NO_PRICE, units } from "./sales-ui";

/** `mine`: the rep owned the product in that month (a product that moved keeps its earlier months with its earlier rep) */
type Cell = { month: string; typed: Typed | null; auto: boolean; amount: number | null; units: number | null; sales: Both; mine: boolean };
type Prod = { id: string; name: string; color: string; price: number | null; annual: (Typed & Both) | null; months: Cell[]; distributed: number; remainder: number; over: boolean; sales: Both;
  /** false: the product has moved to another rep — shown for the months that were his, never edited from his page */
  current: boolean };
type YearData = { year: number; today: string; current: string; products: Prod[]; can_edit: boolean; owner: boolean };

const fmtB = (v: number | null, b: Basis) => b === "amount" ? money(v) : units(v);
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * «توزيع الهدف»: each product's annual target over 12 months (the rep types; empty months share what is left), then a
 * month's clinics × products split. Past months are locked for the rep. Below the target warns; above it is refused.
 */
export default function Distribute({ rep, year: y0, today, owner, readOnly, onSaved }: { rep: string | null; year: number; today: string; owner: boolean; readOnly: boolean; onSaved: () => void }) {
  const [year, setYear] = useState(y0);
  useEffect(() => setYear(y0), [y0]);
  const [d, setD] = useState<YearData | null>(null);
  const [err, setErr] = useState("");
  const [month, setMonth] = useState<string | null>(null);
  const q = rep ? `&rep=${rep}` : "";
  const load = useCallback(async () => {
    const r = await api<YearData>(`/api/sales?view=year&year=${year}${q}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [year, q]);
  useEffect(() => { void load(); }, [load]);
  const canEdit = !readOnly && !!d?.can_edit;
  const reload = () => { void load(); onSaved(); };
  const close = useCallback(() => setMonth(null), []);

  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="السنة السابقة" onClick={() => setYear(year - 1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">›</button>
        <b className="min-w-[4rem] text-center text-[14px] font-semibold tabular-nums text-[var(--ink)]">{year}</b>
        <button type="button" aria-label="السنة التالية" onClick={() => setYear(year + 1)} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">‹</button>
      </div>
      {readOnly && <Pill>عرض فقط</Pill>}
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={2} h="h-48" /> : !d.products.length ? <Empty icon="products" title="لا يوجد منتج مسؤول عنه بعد" >يحدد المالك منتجاتك في «الربط».</Empty>
      : d.products.map(p => <ProductYear key={p.id} p={p} year={year} today={today} owner={owner} canEdit={canEdit && p.current} onSaved={reload} onMonth={setMonth} />)}
    {month && <MonthEditor rep={rep} month={month} today={today} canEdit={canEdit} onClose={close} onSaved={reload} />}
  </div>;
}

function ProductYear({ p, year, today, owner, canEdit, onSaved, onMonth }: { p: Prod; year: number; today: string; owner: boolean; canEdit: boolean; onSaved: () => void; onMonth: (m: string) => void }) {
  const toast = useToast();
  const basis: Basis = p.annual?.basis ?? "amount";
  const init = useMemo(() => Object.fromEntries(p.months.map(c => [c.month, c.typed ? String(inB(c.typed, basis, p.price) ?? "") : ""])), [p, basis]);
  const [vals, setVals] = useState<Record<string, string>>(init);
  useEffect(() => setVals(init), [init]);
  const [busy, setBusy] = useState(false);
  const locked = (m: string) => monthLockedFor(owner, m, today);
  // live plan from what is typed (the same rule as the server, lib/targets-core)
  const plan = useMemo(() => {
    const typed = new Map<string, Typed>();
    for (const [m, v] of Object.entries(vals)) if (v.trim() !== "" && Number.isFinite(Number(v))) typed.set(m, { basis, value: Number(v) });
    // for the rep, a past automatic month keeps its current share (the server writes it down on save)
    for (const c of p.months) if (!typed.has(c.month) && c.auto && monthLockedFor(owner, c.month, today)) { const x = basis === "amount" ? c.amount : c.units; if (x !== null) typed.set(c.month, { basis, value: x }); }
    return planYear(year, p.annual, typed, p.price);
  }, [vals, basis, year, p, owner, today]);
  const dirty = Object.keys(vals).some(m => vals[m] !== init[m]);

  function equal() {
    if (!p.annual) return;
    // locked months keep what they have; the open months share the rest equally
    const open = monthsOf(year).filter(m => !locked(m));
    const kept = monthsOf(year).filter(m => locked(m)).reduce((s, m) => { const c = p.months.find(x => x.month === m)!; return s + ((basis === "amount" ? c.amount : c.units) ?? 0); }, 0);
    // whole halalas that add up to the rest exactly, as the automatic split does (lib/targets-core splitEven)
    const shares = splitEven(Math.max(0, p.annual.value - kept), open.length);
    const next = { ...vals };
    open.forEach((m, i) => { next[m] = String(shares[i]); });
    setVals(next);
  }
  async function save() {
    setBusy(true);
    const months = monthsOf(year).filter(m => !locked(m) && vals[m] !== init[m]).map(m => ({ month: m, basis, value: vals[m].trim() === "" ? null : Number(vals[m]) }));
    const r = await api("/api/sales", { body: { action: "months", year, product_id: p.id, months } });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("حُفظ توزيع الشهور", "success"); onSaved();
  }

  return <section className="es-card !p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="truncate text-[14px] font-semibold text-[var(--ink)]" dir="auto">{p.name}</b>{!p.current && <Pill>انتقل إلى مندوب آخر — للعرض فقط</Pill>}</div>
        <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">{p.price ? `سعر دفترة ${money(p.price)} قبل الضريبة` : NO_PRICE}</div>
      </div>
      <div className="text-left text-[12px]">
        <div className="text-[var(--muted)]">الهدف السنوي</div>
        {p.annual ? <><b className="text-[15px] font-semibold tabular-nums text-[var(--ink)]">{fmtB(p.annual.value, basis)}</b>
          <div className="text-[11px] tabular-nums text-[var(--muted)]">{basis === "amount" ? (p.annual.units === null ? NO_PRICE : units(p.annual.units)) : (p.annual.amount === null ? NO_PRICE : money(p.annual.amount))}</div></>
          : <span className="text-[var(--warn)]">لم يحدده المالك بعد</span>}
      </div>
    </div>
    {p.annual && <>
      <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12.5px] ${plan.over ? TONE.bad : plan.remainder > 0.01 ? TONE.warn : TONE.ok}`}>
        <span>{plan.over ? `التوزيع يتجاوز الهدف بـ ${fmtB(-plan.remainder, basis)} — لن يُحفظ` : plan.unallocated > 0 ? `غير موزّع: ${fmtB(plan.unallocated, basis)} — كل الشهور محددة ومجموعها أقل من الهدف السنوي، فلا يحمل هذا المبلغ أي شهر` : plan.remainder > 0.01 ? `غير موزّع: ${fmtB(plan.remainder, basis)} (يُقسم تلقائيًا على الشهور الفارغة)` : "الهدف موزّع بالكامل"}</span>
        <span className="text-[11px] text-[var(--muted)]">موزّع {fmtB(plan.distributed, basis)}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">{plan.months.map((c, i) => {
        const lock = locked(c.month), sale = p.months[i].sales, cur = c.month === today.slice(0, 7);
        const tgt = basis === "amount" ? c.amount : c.units, got = basis === "amount" ? sale.amount : sale.units;
        return <div key={c.month} className={`rounded-xl p-2 ${cur ? "ring-2 ring-[var(--accent)]" : ""} ${lock ? "bg-[var(--surface-2)] opacity-80" : "bg-[var(--surface-2)]"}`}>
          <button type="button" onClick={() => onMonth(c.month)} className="flex w-full items-center justify-between text-[11.5px] font-medium text-[var(--ink)]" aria-label={`عيادات ${mName(c.month)}`}>
            <span>{MONTHS[i]}</span><span className="text-[10.5px] text-[var(--accent-text)]">{lock ? "🔒" : "العيادات ‹"}</span>
          </button>
          {canEdit && !lock ? <input inputMode="decimal" value={vals[c.month]} onChange={e => setVals({ ...vals, [c.month]: e.target.value.replace(/[^\d.]/g, "") })}
            placeholder={tgt === null ? "—" : String(Math.round(tgt))} aria-label={`${MONTHS[i]} ${basis === "amount" ? "ريال" : "وحدة"}`} className={`${FIELD_SM} mt-1 w-full text-center tabular-nums`} />
            : <div className="mt-1 h-9 truncate text-center text-[13px] font-semibold leading-9 tabular-nums text-[var(--ink)]">{tgt === null ? "—" : Math.round(tgt).toLocaleString("en-US")}</div>}
          <div className="mt-1 flex items-center justify-between text-[10.5px] text-[var(--muted)]"><span>{!p.months[i].mine ? "لمندوب آخر" : c.auto ? "تلقائي" : "محدد"}</span><span className="tabular-nums">بيع {got === null ? "—" : Math.round(got).toLocaleString("en-US")}</span></div>
        </div>; })}</div>
      {canEdit && <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={equal} className={SOFT_SM}>وزّع بالتساوي</button>
        <button type="button" onClick={() => setVals(init)} disabled={!dirty} className={SOFT_SM}>تراجع</button>
        <button type="button" onClick={() => void save()} disabled={!dirty || busy || plan.over} className={`${ACCENT_SM} ms-auto`}>{busy ? "جارٍ الحفظ…" : "احفظ الشهور"}</button>
      </div>}
      <div className="mt-2 text-[11px] text-[var(--muted)]">القيم {basis === "amount" ? "بالريال قبل الضريبة" : "بالوحدات"} مثل الهدف السنوي. {owner ? "" : "الأشهر الماضية مقفلة."}</div>
    </>}
  </section>;
}

const inB = (t: Typed, b: Basis, price: number | null) => b === "amount" ? convert(t, price).amount : convert(t, price).units;

type MProd = { id: string; name: string; color: string; price: number | null; basis: Basis; has_annual: boolean; target: Both; auto: boolean; clinics: Array<{ clinic_id: string; typed: Typed }>; prev: Array<{ clinic_id: string; typed: Typed }>; distributed: number; remainder: number };
type MonthData = { month: string; prev: string; locked: boolean; can_edit: boolean; products: MProd[]; clinics: Array<{ id: string; name: string; city: string; mine: boolean }>; sales: Array<{ clinic_id: string | null; product_id: string | null; amount: number; units: number }> };

/** One month: clinics (rows) × products (columns). Values are in each product's annual basis. */
function MonthEditor({ rep, month, today, canEdit: allowed, onClose, onSaved }: { rep: string | null; month: string; today: string; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<MonthData | null>(null);
  const [vals, setVals] = useState<Record<string, Record<string, string>>>({});
  const [rows, setRows] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<MonthData>(`/api/sales?view=month&month=${month}${rep ? `&rep=${rep}` : ""}`).then(r => {
      if (!r.ok) { toast(r.error, "error"); onClose(); return; }
      setD(r.data);
      const v: Record<string, Record<string, string>> = {};
      for (const p of r.data.products) v[p.id] = Object.fromEntries(p.clinics.map(c => [c.clinic_id, String(inB(c.typed, p.basis, p.price) ?? "")]));
      setVals(v);
      setRows([...new Set(r.data.products.flatMap(p => p.clinics.map(c => c.clinic_id)))]);
    });
  }, [month, rep, toast, onClose]);
  const canEdit = allowed && !!d?.can_edit && !d.locked;
  const name = useMemo(() => new Map((d?.clinics || []).map(c => [c.id, c])), [d]);
  const sold = (cid: string, pid: string, b: Basis) => (d?.sales || []).filter(s => s.clinic_id === cid && s.product_id === pid).reduce((s, x) => s + (b === "amount" ? x.amount : x.units), 0);
  const limit = (p: MProd) => (p.basis === "amount" ? p.target.amount : p.target.units) ?? 0;
  const total = (p: MProd) => Object.values(vals[p.id] || {}).reduce((s, v) => s + (Number(v) || 0), 0);
  const over = d?.products.some(p => total(p) > limit(p) + 0.01) ?? false;
  const set = (pid: string, cid: string, v: string) => setVals({ ...vals, [pid]: { ...(vals[pid] || {}), [cid]: v.replace(/[^\d.]/g, "") } });
  const addRow = (cid: string) => { if (!rows.includes(cid)) setRows([...rows, cid]); setFind(""); };
  function equal() {
    if (!d || !rows.length) return;
    const next = { ...vals };
    for (const p of d.products) { const share = r2(limit(p) / rows.length); next[p.id] = Object.fromEntries(rows.map((c, i) => [c, String(i === rows.length - 1 ? r2(limit(p) - share * (rows.length - 1)) : share)])); }
    setVals(next);
  }
  function copyPrev() {
    if (!d) return;
    const next = { ...vals }, ids = new Set(rows);
    for (const p of d.products) { next[p.id] = Object.fromEntries(p.prev.map(c => { ids.add(c.clinic_id); return [c.clinic_id, String(inB(c.typed, p.basis, p.price) ?? "")]; })); }
    setVals(next); setRows([...ids].filter(id => name.has(id)));
    if (!d.products.some(p => p.prev.length)) toast(`لا يوجد توزيع في ${mName(d.prev)}`, "info");
  }
  async function save() {
    if (!d) return;
    setBusy(true);
    for (const p of d.products.filter(x => x.has_annual)) {
      const body = { action: "clinics", month, product_id: p.id, rows: rows.map(c => ({ clinic_id: c, basis: p.basis, value: Number(vals[p.id]?.[c]) || 0 })).filter(r => r.value > 0) };
      const r = await api("/api/sales", { body });
      if (!r.ok) { setBusy(false); toast(`${p.name}: ${r.error}`, "error"); return; }
    }
    setBusy(false); toast(`حُفظ توزيع ${mName(month)}`, "success"); onSaved(); onClose();
  }
  const options = (d?.clinics || []).filter(c => !rows.includes(c.id) && (!find.trim() || `${c.name} ${c.city}`.toLowerCase().includes(find.trim().toLowerCase()))).slice(0, 8);

  return <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label={`توزيع ${mName(month)}`} onClick={onClose}>
    <div className={`${SHEET} sm:max-w-3xl`} onClick={e => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2"><h3 className="text-[16px] font-semibold text-[var(--ink)]">توزيع {mName(month)} على العيادات</h3><button type="button" onClick={onClose} aria-label="إغلاق" className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">✕</button></div>
      {!d ? <Shimmer n={2} h="h-20" className="mt-4" /> : <>
        {d.locked && <Note className="mt-3">هذا الشهر مضى — مقفل، يعدّله المالك فقط.</Note>}
        {!d.products.some(p => p.has_annual) && <Note tone="warn" className="mt-3">لا يوجد هدف سنوي لمنتجاتك بعد.</Note>}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">{d.products.map(p => { const t = total(p), l = limit(p), rest = r2(l - t); return <div key={p.id} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[12px]">
          <div className="flex items-center justify-between gap-2"><b className="truncate font-medium text-[var(--ink)]" dir="auto">{p.name}</b><span className="tabular-nums text-[var(--muted)]">هدف الشهر {fmtB(l, p.basis)}{p.auto ? " (تلقائي)" : ""}</span></div>
          <div className={`mt-0.5 tabular-nums ${rest < -0.01 ? "text-[var(--danger)]" : rest > 0.01 ? "text-[var(--warn)]" : "text-[var(--accent-text)]"}`}>{rest < -0.01 ? `يتجاوز الهدف بـ ${fmtB(-rest, p.basis)} — لن يُحفظ` : rest > 0.01 ? `غير موزّع ${fmtB(rest, p.basis)}` : "موزّع بالكامل"}</div>
        </div>; })}</div>
        <div className="-mx-5 mt-3 overflow-x-auto px-5"><table className="w-full min-w-[320px] text-[12.5px]">
          <thead><tr className="text-[11px] text-[var(--muted)]"><th className="py-1.5 text-right font-medium">العيادة</th>{d.products.map(p => <th key={p.id} className="px-1 py-1.5 font-medium" dir="auto">{p.name}<div className="font-normal">{p.basis === "amount" ? "ر.س" : "وحدة"}</div></th>)}</tr></thead>
          <tbody className="divide-y divide-[var(--border)]">{rows.map(cid => { const c = name.get(cid); return <tr key={cid}>
            <td className="py-1.5 pe-2"><div className="max-w-[9rem] truncate font-medium text-[var(--ink)] sm:max-w-none" dir="auto">{c?.name || "—"}</div><div className="text-[10.5px] text-[var(--muted)]">{c?.city}</div></td>
            {d.products.map(p => <td key={p.id} className="px-1 py-1.5 text-center">
              {canEdit && p.has_annual ? <input inputMode="decimal" value={vals[p.id]?.[cid] || ""} onChange={e => set(p.id, cid, e.target.value)} aria-label={`${c?.name} ${p.name}`} className={`${FIELD_SM} w-24 text-center tabular-nums`} />
                : <span className="tabular-nums text-[var(--ink)]">{vals[p.id]?.[cid] || "—"}</span>}
              <div className="mt-0.5 text-[10.5px] tabular-nums text-[var(--muted)]">بيع {Math.round(sold(cid, p.id, p.basis)).toLocaleString("en-US")}</div>
            </td>)}
          </tr>; })}
          {!rows.length && <tr><td colSpan={d.products.length + 1} className="py-6 text-center text-[var(--muted)]">لا توجد عيادات في توزيع هذا الشهر بعد</td></tr>}</tbody>
        </table></div>
        {canEdit && <>
          <div className="relative mt-3"><input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="أضف عيادة…" aria-label="أضف عيادة" className={`${FIELD_SM} w-full`} />
            {find.trim() && <div className="absolute inset-x-0 top-10 z-10 max-h-56 overflow-auto rounded-xl bg-[var(--surface)] p-1 shadow-lg">{options.map(c => <button key={c.id} type="button" onClick={() => addRow(c.id)} className="block w-full rounded-lg px-3 py-2 text-right text-[12.5px] hover:bg-[var(--surface-2)]"><span className="text-[var(--ink)]" dir="auto">{c.name}</span> <span className="text-[var(--muted)]">· {c.city}{c.mine ? " · من عياداتك" : ""}</span></button>)}{!options.length && <div className="px-3 py-2 text-[12px] text-[var(--muted)]">لا نتائج</div>}</div>}
          </div>
          {!rows.length && d.clinics.some(c => c.mine) && <div className="mt-2 flex flex-wrap gap-1.5">{d.clinics.filter(c => c.mine).slice(0, 8).map(c => <button key={c.id} type="button" onClick={() => addRow(c.id)} className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[12px] text-[var(--ink)]" dir="auto">+ {c.name}</button>)}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={equal} disabled={!rows.length} className={SOFT_SM}>وزّع بالتساوي</button>
            <button type="button" onClick={copyPrev} className={SOFT_SM}>انسخ من الشهر السابق</button>
            <button type="button" onClick={() => void save()} disabled={busy || over} className={`${ACCENT_SM} ms-auto`}>{busy ? "جارٍ الحفظ…" : "احفظ"}</button>
          </div>
        </>}
        <div className="mt-2 text-[11px] text-[var(--muted)]">{today.slice(0, 7) === month ? "الشهر الحالي" : ""}</div>
      </>}
    </div>
  </div>;
}
