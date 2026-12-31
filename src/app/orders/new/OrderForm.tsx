"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { num } from "@/lib/fmt";
import { floorOf, isLow, norm, type OrderClient, type OrdersData, type PriceItem, type Viewer } from "@/lib/orders-core";
import Sheet, { Field, btnGhost, btnPrimary, fieldCls } from "@/components/Sheet";
import { Note, Shimmer } from "@/components/ui";
import { GOLD, money } from "../OrderParts";

type Line = { id: number; q: string; p: string };
type Draft = { client: OrderClient | null; lines: Line[]; reason: string; key: string };
type Last = { product_id: number; price: number; at: string };
const blank = (): Draft => ({ client: null, lines: [], reason: "", key: crypto.randomUUID() });
const chip = "min-h-11 rounded-full bg-[var(--accent-soft)] px-3.5 text-[14px] font-semibold text-[var(--accent-text)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-ink)]";

/** Entering an order: the customer, then the items with their price, their lowest price and what this customer last paid. */
export default function OrderForm({ user, edit }: { user: string; edit: string | null }) {
  const router = useRouter(), KEY = `order-draft:${user}`;
  const [o, setO] = useState<{ me: Viewer; items: PriceItem[]; clients: OrderClient[] } | null>(null); const [d, setD] = useState<Draft | null>(null); const [stage, setStage] = useState("");
  const [last, setLast] = useState<Last[]>([]); const [q, setQ] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [add, setAdd] = useState(false); const [note, setNote] = useState("");
  const sending = useRef(false);
  useEffect(() => { void (async () => {
    const r = await api<{ me: Viewer; items: PriceItem[]; clients: OrderClient[] }>("/api/orders/options");
    if (!r.ok) return setErr(r.error);
    if (edit) {
      const a = await api<OrdersData>("/api/orders"), x = a.ok ? a.data.orders.find(z => z.id === edit) : null;
      if (!x || !x.can.includes("resubmit")) return setErr("هذا الأوردر ليس في خطوة التعديل الآن");
      setD({ client: { key: x.client_key, name: x.client, city: x.city, is_new: x.is_new }, lines: x.lines.map(l => ({ id: l.product_id, q: String(l.quantity), p: String(l.price) })), reason: x.reason, key: "" }); setStage(x.stage); setNote(x.note);
    } else {
      let s: Draft | null = null; try { s = JSON.parse(localStorage.getItem(KEY) || "null") as Draft | null; } catch { /* no saved draft */ }
      setD(s?.lines && s.key ? s : blank());
    }
    setO(r.data);
  })(); }, [edit, KEY]);
  useEffect(() => { if (d && !edit) try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* the draft is a convenience */ } }, [d, edit, KEY]);
  const ckey = d?.client?.key;
  useEffect(() => { setLast([]); if (!ckey) return; let on = true; void api<{ last: Last[] }>(`/api/orders/options?client=${encodeURIComponent(ckey)}`).then(r => { if (on && r.ok) setLast(r.data.last); }); return () => { on = false; }; }, [ckey]);
  const found = useMemo(() => { const w = norm(q); return w && o ? o.clients.filter(c => norm(`${c.name} ${c.city}`).includes(w)).slice(0, 8) : []; }, [q, o]);
  const closeAdd = useCallback(() => setAdd(false), []);
  if (!o || !d) return err ? <Note tone="warn" className={GOLD}>{err}</Note> : <Shimmer n={3} h="h-28" />;

  const item = (id: number) => o.items.find(i => i.id === id), prev = (id: number) => last.find(l => l.product_id === id)?.price;
  const put = (id: number, price?: number) => setD(x => x && ({ ...x, lines: x.lines.some(l => l.id === id) ? x.lines.map(l => l.id === id && price ? { ...l, p: String(price) } : l) : [...x.lines, { id, q: "1", p: String(price ?? item(id)?.price ?? "") }] }));
  const change = (id: number, v: Partial<Line>) => setD({ ...d, lines: d.lines.map(l => l.id === id ? { ...l, ...v } : l) });
  const low = d.lines.some(l => { const i = item(l.id); return i && Number(l.p) > 0 && isLow({ price: Number(l.p), floor: floorOf(i.price, i.min, i.min_qty, Number(l.q)) }); });
  const total = d.lines.reduce((s, l) => s + Number(l.q) * Number(l.p) || s, 0);
  const missing = !d.client ? "اختر العميل أولًا" : !d.lines.length ? "أضف منتجًا" : d.lines.some(l => !item(l.id)) ? "احذف المنتج الذي لم يعد في القائمة" : d.lines.some(l => !(Number.isInteger(Number(l.q)) && Number(l.q) > 0)) ? "راجع الكمية" : d.lines.some(l => !(Number(l.p) > 0)) ? "راجع السعر" : low && d.reason.trim().length < 3 ? "اكتب سبب السعر المنخفض" : "";
  async function send() {
    if (missing || sending.current || !d) return;
    sending.current = true; setBusy(true); setErr("");
    const body = { lines: d.lines.map(l => ({ product_id: l.id, quantity: Number(l.q), price: Number(l.p) })), reason: low ? d.reason : "" };
    const r = edit ? await api<{ id?: string }>(`/api/orders/${edit}`, { method: "PATCH", body: { ...body, action: "resubmit", stage } }) : await api<{ id?: string }>("/api/orders", { body: { ...body, client: d.client!.key, client_key: d.key } });
    sending.current = false; setBusy(false);
    if (!r.ok) return setErr(r.error);
    if (!edit) try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
    router.push(`/orders?order=${edit ?? r.data.id}`);
  }
  const rest = o.items.filter(i => !d.lines.some(l => l.id === i.id)), offers = last.filter(l => item(l.product_id) && !d.lines.some(x => x.id === l.product_id));
  return <div className="mx-auto max-w-3xl space-y-4 pb-24 lg:pb-6">
    <h1 className="text-[24px] font-bold text-[var(--ink)]">{edit ? "تعديل الأوردر" : "أوردر جديد"}</h1>
    {note && <Note tone="warn" className={`!text-[14px] ${GOLD}`}>المطلوب: {note}</Note>}
    <section className="es-card"><h2 className="es-card-title">العميل</h2>
      {d.client ? <><div className="mt-2 flex items-center justify-between gap-3"><b className="min-w-0 text-[17px] font-semibold text-[var(--ink)]" dir="auto">{d.client.name}</b>{!edit && <button type="button" onClick={() => { setD({ ...d, client: null }); setQ(""); }} className="es-btn-soft min-h-11 shrink-0">تغيير</button>}</div>
        {offers.length > 0 && <div className="mt-3"><p className="mb-2 text-[13.5px] text-[var(--muted)]">اشترى من قبل، اضغط لإضافته بآخر سعر</p><div className="flex flex-wrap gap-2">{offers.slice(0, 6).map(l => <button key={l.product_id} type="button" onClick={() => put(l.product_id, l.price)} className={chip}><bdi>{item(l.product_id)!.name.trim().slice(0, 34)}</bdi> {money(l.price)}</button>)}</div></div>}</>
        : <><label className="mt-2 block"><span className="sr-only">ابحث عن العميل</span><input value={q} onChange={e => setQ(e.target.value)} placeholder={`ابحث في ${num(o.clients.length)} عميل من دفترة`} autoComplete="off" className={fieldCls} /></label>
          {q.trim() && <ul className="mt-2 divide-y divide-[var(--border)]">{found.map(c => <li key={c.key}><button type="button" onClick={() => setD({ ...d, client: c })} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-start text-[15px] text-[var(--ink)]"><bdi>{c.name}</bdi><span className="shrink-0 text-[13px] text-[var(--muted)]">{c.is_new ? "جديد" : c.city}</span></button></li>)}
            {!found.length && <li className="py-3 text-[14px] text-[var(--muted)]">لا يوجد عميل بهذا الاسم.</li>}</ul>}
          <button type="button" onClick={() => setAdd(true)} className="mt-2 min-h-11 text-[15px] font-semibold text-[var(--accent-text)]">إضافة عميل جديد</button></>}
    </section>
    <section className="es-card"><h2 className="es-card-title">المنتجات</h2>
      {d.lines.map(l => { const i = item(l.id), p = Number(l.p), was = prev(l.id), floor = i ? floorOf(i.price, i.min, i.min_qty, Number(l.q)) : 0, under = i && p > 0 && isLow({ price: p, floor });
        const picks = i ? ([["السعر الأساسي", i.price], ["آخر سعر للعميل", was], [i.min_qty > 1 ? `أقل سعر من ${num(i.min_qty)} فأكثر` : "أقل سعر", i.min ?? undefined]] as Array<[string, number | undefined]>).filter((x, n, a): x is [string, number] => !!x[1] && a.findIndex(y => y[1] === x[1]) === n) : [];
        return <div key={l.id} className="border-b border-[var(--border)] py-4">
          <div className="flex items-center justify-between gap-3"><b className="min-w-0 text-[16px] font-semibold text-[var(--ink)]" dir="auto">{i?.name ?? "منتج لم يعد في القائمة"}</b><button type="button" onClick={() => setD({ ...d, lines: d.lines.filter(x => x.id !== l.id) })} className={btnGhost}>حذف</button></div>
          <div className="mt-2 grid grid-cols-2 gap-3"><Field label="الكمية"><input type="number" inputMode="numeric" min={1} value={l.q} onChange={e => change(l.id, { q: e.target.value })} className={fieldCls} /></Field><Field label="السعر المتفق عليه"><input type="number" inputMode="decimal" min={0} step="any" value={l.p} onChange={e => change(l.id, { p: e.target.value })} className={fieldCls} /></Field></div>
          <div className="mt-3 flex flex-wrap items-center gap-2">{picks.map(([n, v]) => <button key={n} type="button" aria-pressed={p === v} onClick={() => change(l.id, { p: String(v) })} className={chip}>{n} {money(v)}</button>)}{i && p > 0 && p < i.price && <span className="text-[13.5px] text-[var(--muted)]">خصم {num((1 - p / i.price) * 100, 1)}%</span>}</div>
          {under && <Note tone="warn" className={`mt-3 !text-[14px] ${GOLD}`}>{i.min && p >= i.min && Number(l.q) < i.min_qty ? `هذا السعر للكميات من ${num(i.min_qty)} فأكثر.` : `أقل من المسموح بـ ${money(floor - p)} ريال للوحدة.`} لا يُطبع إلا بعد اعتماد السعر.</Note>}
        </div>; })}
      {rest.length > 0 && <label className="mt-4 block"><span className="mb-1.5 block text-[13.5px] text-[var(--muted)]">{d.lines.length ? "أضف منتجًا آخر" : "اختر المنتج"}</span><select value="" onChange={e => put(Number(e.target.value), prev(Number(e.target.value)))} className={fieldCls}><option value="" disabled>اختر من القائمة</option>{rest.map(i => <option key={i.id} value={i.id}>{i.name.trim()} ({money(i.price)})</option>)}</select></label>}
    </section>
    <section className="es-card">{low && <Field label="سبب السعر المنخفض"><textarea rows={2} value={d.reason} onChange={e => setD({ ...d, reason: e.target.value })} className={fieldCls} /></Field>}
      <div className={`flex items-baseline justify-between ${low ? "mt-4" : ""}`}><span className="text-[14px] text-[var(--muted)]">الإجمالي قبل الضريبة</span><b className="text-[24px] tabular-nums text-[var(--ink)]">{money(total)} ر.س</b></div>
      {err && <Note tone="warn" className={`mt-3 ${GOLD}`}>{err}</Note>}
      <button type="button" disabled={!!missing || busy} onClick={() => void send()} className="es-btn-accent mt-4 min-h-14 w-full !text-[16px] disabled:opacity-50">{busy ? "جارٍ الإرسال…" : "إرسال للمدير"}</button>
      {missing && <p role="status" className="mt-2 text-center text-[14px] text-[var(--muted)]">{missing}</p>}</section>
    {add && <NewClient name={q} onClose={closeAdd} onDone={c => { setO({ ...o, clients: [c, ...o.clients.filter(x => x.key !== c.key)] }); setD({ ...d, client: c }); setAdd(false); }} />}
  </div>;
}

function NewClient({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: (c: OrderClient) => void }) {
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  return <Sheet title="عميل جديد" onClose={onClose} footer={<><button type="submit" form="new-client" disabled={busy} className={`${btnPrimary} flex-1`}>إضافة</button><button type="button" onClick={onClose} className={btnGhost}>رجوع</button></>}>
    <form id="new-client" className="space-y-4 pt-1" onSubmit={async e => { e.preventDefault(); setBusy(true); const r = await api<OrderClient>("/api/orders/clients", { body: Object.fromEntries(new FormData(e.currentTarget)) }); setBusy(false); if (r.ok) onDone(r.data); else setErr(r.error); }}>
      <Field label="اسم العميل كما في السجل"><input name="name" required minLength={3} maxLength={160} defaultValue={name.trim()} className={fieldCls} /></Field>
      <Field label="المدينة"><input name="city" required maxLength={80} className={fieldCls} /></Field>
      <Field label="جوال المسؤول (اختياري)"><input name="phone" inputMode="tel" maxLength={30} className={fieldCls} /></Field>
      <Field label="الرقم الضريبي (اختياري)" hint="العميل يُضاف في دفترة قبل الطباعة"><input name="vat_no" inputMode="numeric" maxLength={20} className={fieldCls} /></Field>
      {err && <Note tone="warn" className={GOLD}>{err}</Note>}
    </form></Sheet>;
}
