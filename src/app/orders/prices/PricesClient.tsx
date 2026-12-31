"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { num } from "@/lib/fmt";
import { norm, type Hours, type PriceItem } from "@/lib/orders-core";
import Sheet, { Field, btnGhost, btnPrimary, fieldCls } from "@/components/Sheet";
import { Empty, Note, Pill, Shimmer } from "@/components/ui";
import { UndoProvider, useUndo } from "@/components/UndoToast";
import { GOLD, money, OrdersTabs } from "../OrderParts";

type Data = { items: PriceItem[]; settings?: { hours: Hours; printers: string[] }; people?: Array<{ id: string; name: string }> };
export default function PricesClient({ owner }: { owner: boolean }) { return <UndoProvider><Prices owner={owner} /></UndoProvider>; }

function Prices({ owner }: { owner: boolean }) {
  const undo = useUndo(); const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState(""); const [q, setQ] = useState(""); const [hidden, setHidden] = useState(false); const [set, setSet] = useState(false);
  const load = useCallback(async () => { const r = await api<Data>(`/api/orders/options${owner ? "?all=1" : ""}`); if (r.ok) setD(r.data); setErr(r.ok ? "" : r.error); }, [owner]);
  useEffect(() => { void load(); }, [load]);
  const close = useCallback(() => setSet(false), []);
  if (!d) return err ? <Note tone="warn" className={GOLD}>{err}</Note> : <Shimmer n={4} h="h-20" />;
  const shown = d.items.filter(i => i.shown), list = d.items.filter(i => (hidden || i.shown) && norm(i.name).includes(norm(q))), gaps = shown.filter(i => i.problem);
  const show = async (i: PriceItem) => { const r = await api("/api/orders/settings", { method: "PUT", body: { item: i.id, shown: !i.shown } }); if (!r.ok) undo({ text: r.error }); await load(); };
  const qty = async (i: PriceItem, v: string) => { if (Number(v) === i.min_qty) return; const r = await api("/api/orders/settings", { method: "PUT", body: { item: i.id, min_qty: Number(v) } }); undo({ text: r.ok ? "حُفظت الكمية" : r.error }); await load(); };
  const copy = () => void navigator.clipboard.writeText(`أسعار eliteSkin بالريال قبل الضريبة\n${shown.map(i => `${i.name.trim()}: ${money(i.price)}، أقل سعر: ${i.min ? `${money(i.min)}${i.min_qty > 1 ? ` من ${i.min_qty} فأكثر` : ""}` : "أي خصم يحتاج اعتماد"}`).join("\n")}`).then(() => undo({ text: "نُسخت قائمة الأسعار" }), () => undo({ text: "تعذر النسخ" }));
  return <div className="space-y-4 pb-24 lg:pb-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><OrdersTabs on="prices" /><div className="flex gap-2"><button type="button" onClick={copy} className="es-btn-soft min-h-11">نسخ للواتساب</button>{owner && <button type="button" onClick={() => setSet(true)} className="es-btn-soft min-h-11">الإعدادات</button>}</div></div>
    <div><h1 className="text-[24px] font-bold text-[var(--ink)]">مرجع الأسعار</h1><p className="mt-1 text-[15px] leading-7 text-[var(--ink-soft)]">ابدأ دائمًا بالسعر الأساسي. الأسعار من دفترة بالريال قبل الضريبة، والأقل من الحد يحتاج سببًا واعتمادًا.</p></div>
    {owner && gaps.length > 0 && <Note tone="warn" className={`!text-[14px] ${GOLD}`}>{gaps.length === shown.length ? "أقل سعر غير مكتوب في دفترة لأي منتج" : `${gaps.length} من ${shown.length} منتجًا بلا أقل سعر صالح في دفترة`}. اكتبه في خانة «أقل سعر» ببطاقة المنتج، وحتى ذلك الحين أي سعر أقل من الأساسي يحتاج اعتمادك.</Note>}
    <label className="block"><span className="sr-only">بحث في المنتجات</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث عن منتج" className={fieldCls} /></label>
    {owner && <label className="flex min-h-11 items-center gap-2 text-[14.5px] text-[var(--ink-soft)]"><input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} className="h-5 w-5 accent-[var(--accent-strong)]" />اعرض المنتجات المخفية عن المندوبين</label>}
    <section className="es-card !py-1">{list.length ? <ul className="divide-y divide-[var(--border)]">{list.map(i => <li key={i.id} className={`grid grid-cols-2 items-center gap-x-4 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_120px_170px${owner ? "_92px" : ""}] ${i.shown ? "" : "opacity-60"}`}>
      <h2 className="col-span-2 text-[16px] font-semibold leading-6 text-[var(--ink)] sm:col-span-1" dir="auto">{i.name}</h2>
      <div><span className="block text-[13px] text-[var(--muted)]">السعر</span><b className="text-[20px] tabular-nums text-[var(--ink)]">{money(i.price)}</b></div>
      <div><span className="block text-[13px] text-[var(--muted)]">أقل سعر</span>{i.min ? <b className="text-[18px] tabular-nums text-[var(--accent-text)]">{money(i.min)}</b> : <Pill tone={owner ? "warn" : "mute"} className={`!text-[13px] ${owner ? GOLD : ""}`}>{!owner ? "أي خصم يحتاج اعتماد" : i.problem === "above" ? "أعلى من السعر في دفترة" : "غير مكتوب في دفترة"}</Pill>}{owner ? <label className="mt-1 flex items-center gap-2 text-[13px] text-[var(--muted)]">من كمية<input key={i.min_qty} type="number" inputMode="numeric" min={1} defaultValue={i.min_qty} onBlur={e => void qty(i, e.target.value)} aria-label={`الكمية التي يبدأ منها أقل سعر ${i.name}`} className="h-10 w-16 rounded-xl bg-[var(--field)] px-2 text-center text-[15px] tabular-nums text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent-strong)]" /></label> : i.min && i.min_qty > 1 ? <span className="block text-[13px] text-[var(--muted)]">من {num(i.min_qty)} فأكثر</span> : null}</div>
      {owner && <button type="button" onClick={() => void show(i)} className="col-span-2 min-h-11 text-start text-[14px] font-medium text-[var(--accent-text)] sm:col-span-1 sm:text-center">{i.shown ? "إخفاء" : "إظهار"}</button>}
    </li>)}</ul> : <Empty icon="products" title={q ? "لا يوجد منتج بهذا الاسم" : "لا توجد منتجات معروضة"} />}</section>
    {set && d.settings && <SettingsSheet s={d.settings} people={d.people ?? []} onClose={close} onSaved={() => { setSet(false); undo({ text: "حُفظت الإعدادات" }); void load(); }} />}
  </div>;
}

const ROWS: Array<[keyof Hours, string]> = [["returned", "تعديل المندوب"], ["manager", "المدير"], ["approval", "الاعتماد"], ["print", "الطباعة"], ["deliver", "التسليم"], ["supply", "زيادة للتسليم عند نقص المخزون"]];
function SettingsSheet({ s, people, onClose, onSaved }: { s: { hours: Hours; printers: string[] }; people: Array<{ id: string; name: string }>; onClose: () => void; onSaved: () => void }) {
  const [h, setH] = useState(s.hours); const [p, setP] = useState(s.printers); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); const r = await api("/api/orders/settings", { method: "PUT", body: { hours: h, printers: p } }); setBusy(false); if (r.ok) onSaved(); else setErr(r.error); };
  return <Sheet title="إعدادات الأوردرات" onClose={onClose} footer={<><button type="button" disabled={busy} onClick={() => void save()} className={`${btnPrimary} flex-1`}>حفظ</button><button type="button" onClick={onClose} className={btnGhost}>رجوع</button></>}>
    <h3 className="text-[15px] font-semibold text-[var(--ink)]">الوقت المسموح لكل خطوة</h3><p className="mb-3 text-[13.5px] text-[var(--muted)]">بساعات العمل، من الأحد إلى الخميس 9 صباحًا إلى 5 مساءً. ما زاد عنه يظهر في الرئيسية متأخرًا.</p>
    <div className="grid grid-cols-2 gap-3">{ROWS.map(([k, n]) => <Field key={k} label={n}><input type="number" inputMode="numeric" min={k === "supply" ? 0 : 1} max={200} value={h[k]} onChange={e => setH({ ...h, [k]: Number(e.target.value) })} className={fieldCls} /></Field>)}</div>
    <fieldset className="mt-5"><legend className="text-[15px] font-semibold text-[var(--ink)]">من يطبع الفواتير؟</legend><p className="text-[13.5px] text-[var(--muted)]">بلا اختيار، الطباعة عندك.</p>{people.map(x => <label key={x.id} className="flex min-h-11 items-center gap-2.5 text-[15px] text-[var(--ink)]"><input type="checkbox" checked={p.includes(x.id)} onChange={e => setP(e.target.checked ? [...p, x.id] : p.filter(i => i !== x.id))} className="h-5 w-5 accent-[var(--accent-strong)]" />{x.name}</label>)}</fieldset>
    {err && <Note tone="warn" className={`mt-4 ${GOLD}`}>{err}</Note>}
  </Sheet>;
}
