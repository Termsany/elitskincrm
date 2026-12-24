"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { AREA, Empty, FIELD, Note, OVERLAY, Pill, SHEET, Shimmer } from "@/components/ui";

type Row = { id: string; category: string; region: string; year: number; value_sar: number; original: string; source_name: string; source_url: string; read_on: string; note: string;
  comparable: boolean; product_ids: string[]; active: boolean; sales: number | null; share: number | null; why: string | null; stale: boolean };
type Data = { today: string; rows: Row[]; products: Array<{ id: string; name: string }>; owner: boolean };
type Form = Partial<Omit<Row, "value_sar" | "year">> & { value_sar: string; year: string };
const money = (n: number) => `${new Intl.NumberFormat("en-US").format(Math.round(n))} ر.س`;
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export default function Market() {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null); const [failed, setFailed] = useState(false); const [f, setF] = useState<Form | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setFailed(false); fetch("/api/admin/market", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: Data | null) => { if (j?.rows) setD(j); else setFailed(true); }).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  async function save() {
    if (!f) return;
    setBusy(true);
    const r = await fetch("/api/admin/market", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, value_sar: Number(f.value_sar), year: Number(f.year) }) })
      .then(async x => ({ ok: x.ok, j: await x.json().catch(() => null) })).catch(() => ({ ok: false, j: null }));
    setBusy(false);
    if (!r.ok) { toast(String(r.j?.error || "تعذر الحفظ"), "error"); return; }
    toast("تم الحفظ", "success"); setF(null); load();
  }
  if (failed) return <Empty title="تعذر تحميل التقديرات"><button type="button" onClick={load} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer n={3} />;
  const name = (id: string) => d.products.find(p => p.id === id)?.name ?? "منتج محذوف";
  const set = (k: keyof Form, v: unknown) => setF(x => ({ ...(x as Form), [k]: v }));
  return <div className="space-y-3">
    <Note>هذه تقديرات من ملخصات منشورة لتقارير مدفوعة، وتعريف «السوق» يختلف من مصدر إلى آخر. تُستخدم للاسترشاد، ولا تُحسب منها حصة قبل التأكد من أن التقدير يغطي النطاق نفسه الذي تبيع فيه الشركة.</Note>
    {d.owner && <div className="flex justify-end"><button type="button" onClick={() => setF({ year: d.today.slice(0, 4), value_sar: "", region: "السعودية", read_on: d.today, product_ids: [], comparable: false, active: true })} className="es-btn-accent">تقدير جديد</button></div>}
    {!d.rows.length ? <Empty title="لا توجد تقديرات بعد" />
      : <ul className="grid gap-2 lg:grid-cols-2">{d.rows.map(m => <li key={m.id} className={`es-card es-card-in ${m.active ? "" : "opacity-60"}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><div className="text-[14px] font-semibold text-[var(--ink)]" dir="auto">{m.category}</div><div className="text-[12px] text-[var(--muted)]">{m.region} · {m.year}</div></div>
          <div className="flex shrink-0 flex-col items-end gap-1">{!m.active && <Pill tone="mute">موقوف</Pill>}{m.stale && m.active && <Pill tone="warn">يحتاج تحديثًا</Pill>}{m.comparable && <Pill tone="ok">النطاق مطابق</Pill>}</div>
        </div>
        <div className="mt-2 text-[20px] font-semibold tabular-nums text-[var(--ink)]">{money(m.value_sar)}</div>
        <div className="text-[11.5px] text-[var(--muted)]">{m.original ? <><span dir="ltr">{m.original}</span> · </> : null}المصدر: {m.source_url ? <a href={m.source_url} target="_blank" rel="noreferrer" className="underline" dir="ltr">{m.source_name}</a> : <span dir="ltr">{m.source_name}</span>} · قُرئ {day(m.read_on)}</div>
        {m.note && <p className="mt-1 text-[12px] leading-6 text-[var(--muted)]">{m.note}</p>}
        <div className="mt-2 rounded-xl bg-[var(--surface-2)] p-2.5 text-[12px] leading-6">
          {m.share !== null ? <>حصة الشركة <b className="tabular-nums text-[var(--ink)]">{m.share}%</b> · مبيعاتها في {m.year}: <span className="tabular-nums">{money(m.sales ?? 0)}</span> ({m.product_ids.map(name).join("، ")})</>
            : <span className="text-[var(--muted)]">الحصة غير متاحة: {m.why}{m.product_ids.length ? ` · ${m.product_ids.map(name).join("، ")}` : ""}</span>}
        </div>
        {d.owner && <button type="button" onClick={() => setF({ ...m, value_sar: String(m.value_sar), year: String(m.year) })} className="es-btn-soft mt-2 !min-h-11">تعديل</button>}
      </li>)}</ul>}

    {f && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="تقدير حجم السوق" onClick={e => { if (e.target === e.currentTarget && !busy) setF(null); }}>
      <div className={`${SHEET} sm:max-w-lg`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">{f.id ? "تعديل التقدير" : "تقدير جديد"}</h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <label className="text-[12px] text-[var(--muted)] sm:col-span-2">فئة السوق<input value={f.category || ""} maxLength={120} onChange={e => set("category", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)]">المنطقة<input value={f.region || ""} maxLength={80} onChange={e => set("region", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)]">السنة<input type="number" inputMode="numeric" value={f.year} onChange={e => set("year", e.target.value)} className={`${FIELD} mt-1 tabular-nums`} /></label>
          <label className="text-[12px] text-[var(--muted)]">الحجم السنوي بالريال<input type="number" inputMode="decimal" min={0} value={f.value_sar} onChange={e => set("value_sar", e.target.value)} className={`${FIELD} mt-1 tabular-nums`} /></label>
          <label className="text-[12px] text-[var(--muted)]">الرقم الأصلي كما ورد<input value={f.original || ""} maxLength={80} dir="ltr" onChange={e => set("original", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)]">اسم المصدر<input value={f.source_name || ""} maxLength={160} onChange={e => set("source_name", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)]">تاريخ القراءة<input type="date" max={d.today} value={f.read_on || ""} onChange={e => set("read_on", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)] sm:col-span-2">رابط المصدر<input value={f.source_url || ""} maxLength={500} dir="ltr" inputMode="url" onChange={e => set("source_url", e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="text-[12px] text-[var(--muted)] sm:col-span-2">ما الذي يغطيه التقدير<textarea rows={2} value={f.note || ""} maxLength={500} onChange={e => set("note", e.target.value)} className={`${AREA} mt-1`} /></label>
        </div>
        <div className="mt-3 text-[12px] text-[var(--muted)]">منتجات الشركة التي تقع في هذا السوق</div>
        <div className="mt-1 flex flex-wrap gap-2">{d.products.map(p => { const on = (f.product_ids || []).includes(p.id);
          return <button key={p.id} type="button" aria-pressed={on} onClick={() => set("product_ids", on ? (f.product_ids || []).filter(x => x !== p.id) : [...(f.product_ids || []), p.id])} className="es-tabpill"><span dir="auto">{p.name}</span></button>; })}</div>
        <label className="mt-3 flex min-h-11 items-center gap-2 text-[13px] text-[var(--ink)]"><input type="checkbox" checked={!!f.comparable} onChange={e => set("comparable", e.target.checked)} className="h-5 w-5" />التقدير يغطي النطاق نفسه الذي تبيع فيه الشركة (تُحسب منه الحصة)</label>
        {f.id && <label className="flex min-h-11 items-center gap-2 text-[13px] text-[var(--ink)]"><input type="checkbox" checked={f.active === false} onChange={e => set("active", !e.target.checked)} className="h-5 w-5" />إيقاف هذا التقدير (يبقى محفوظًا)</label>}
        <div className="mt-4 flex gap-2"><button type="button" onClick={() => void save()} disabled={busy} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button><button type="button" onClick={() => setF(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}
  </div>;
}
