"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { L, num } from "@/lib/fmt";
import { hoursAr, isLow, isOpen, STAGE_AR, STAGES, type Action, type Order, type Viewer } from "@/lib/orders-core";
import Sheet, { Field, btnGhost, btnPrimary, btnSoft, fieldCls } from "@/components/Sheet";
import { useUndo } from "@/components/UndoToast";
import { INK, Note, Pill } from "@/components/ui";

/** The building blocks of «الأوردرات»: calm on purpose, a late step is gold and never red (owner's request, 31 Dec 2026). */
export const money = (n: number) => num(n, 2);
export const dayAr = (iso: string) => new Date(iso).toLocaleDateString(L, { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Riyadh" });
const timeAr = (iso: string) => new Date(iso).toLocaleString(L, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" });
export const MAIN: Partial<Record<Action, string>> = { approve: "موافقة", print: "تمت الطباعة", deliver: "تم التسليم", resubmit: "تعديل وإعادة إرسال" };

/** A calm gold for what is late or under the lowest price. */
export const GOLD = "!bg-[color-mix(in_oklab,var(--gold)_16%,var(--surface))]";

/** The five steps in one line. */
export function Steps({ o }: { o: Pick<Order, "stage" | "late"> }) {
  const at = isOpen(o.stage) ? STAGES.indexOf(o.stage) : o.stage === "done" ? 5 : -1;
  return <ol className="isolate mt-3 grid grid-cols-5" aria-label={`الخطوة الحالية: ${STAGE_AR[o.stage]}`}>
    {STAGES.map((s, i) => <li key={s} className={`relative flex flex-col items-center gap-1 text-center text-[13px] ${i === at ? `font-bold ${o.late > 0 ? "text-[var(--warn)]" : "text-[var(--ink)]"}` : "text-[var(--muted)]"}`}>
      {i > 0 && <span aria-hidden="true" className={`absolute -start-1/2 top-[9px] h-[3px] w-full ${i <= at ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"}`} />}
      <span aria-hidden="true" className={`relative z-[1] h-[21px] w-[21px] rounded-full ${i < at ? "bg-[var(--accent)]" : i === at ? `border-[6px] bg-[var(--surface)] ${o.late > 0 ? "border-[var(--warn)]" : "border-[var(--accent-strong)]"}` : "border-[3px] border-[var(--border-strong)] bg-[var(--surface-2)]"}`} />
      {STAGE_AR[s]}</li>)}
  </ol>;
}
export function StateLine({ o }: { o: Order }) {
  return <div className="mt-2 flex flex-wrap gap-1.5">
    {o.stage === "done" ? <Pill tone="ok" className="!text-[13px]">تم التسليم</Pill> : !isOpen(o.stage) ? <Pill className="!text-[13px]">{STAGE_AR[o.stage]}</Pill>
      : o.late > 0 ? <Pill tone="warn" className={`!text-[13px] ${GOLD}`}>متأخر {hoursAr(o.late)} عند {o.holder}</Pill>
      : <Pill className="!text-[13px]">{o.stage === "returned" ? "راجع للتعديل" : "الآن"} عند {o.holder}</Pill>}
    {o.low && o.stage !== "done" && <Pill tone="ok" className="!text-[13px]">يحتاج اعتماد السعر</Pill>}
    {o.short && isOpen(o.stage) && <Pill className="!text-[13px]">بانتظار المورد</Pill>}
    {o.is_new && <Pill className="!text-[13px]">عميل جديد</Pill>}
  </div>;
}

/** One order: opens its details, with the step that waits on the viewer one tap away. */
export function OrderCard({ o, onOpen, onAct, busy }: { o: Order; onOpen: (o: Order) => void; onAct: (o: Order, a: Action) => void; busy: boolean }) {
  const main = o.mine ? o.can.find(a => MAIN[a]) : undefined, review = o.stage === "approval" && o.low;
  return <article className="es-card min-w-0">
    <button type="button" onClick={() => onOpen(o)} className="block w-full text-start">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="min-w-0 text-[16px] font-semibold text-[var(--ink)]" dir="auto">{o.client}</b><span className="whitespace-nowrap text-[16px] font-bold tabular-nums text-[var(--ink)]">{money(o.total)} <small className="font-medium text-[var(--muted)]">ر.س</small></span></span>
      <span className="mt-0.5 block text-[14px] leading-6 text-[var(--muted)]"><bdi className="tabular-nums">#{o.no}</bdi>، {o.rep}، {o.lines.map(l => `${l.name.trim()} × ${num(l.quantity)}`).join("، ")}</span>
      <StateLine o={o} />
      {isOpen(o.stage) && <Steps o={o} />}
      {o.eta && <span className="mt-2.5 block text-[13.5px] text-[var(--muted)]">التسليم المتوقع: {dayAr(o.eta)}</span>}
    </button>
    {main && <div className="mt-3 flex gap-2">
      <button type="button" disabled={busy} onClick={() => review ? onOpen(o) : onAct(o, main)} className={`${btnPrimary} flex-1`}>{review ? "راجع السعر" : main === "approve" && o.stage === "approval" ? "اعتماد" : MAIN[main]}</button>
      {o.can.includes("return") && <button type="button" disabled={busy} onClick={() => onAct(o, "return")} className={btnSoft}>إرجاع</button>}
    </div>}
  </article>;
}

const ASK: Partial<Record<Action, { title: string; label: string; field: string; go: string }>> = {
  return: { title: "إرجاع للتعديل", label: "ما المطلوب تعديله؟", field: "note", go: "إرجاع للمندوب" },
  reject: { title: "رفض الأوردر", label: "سبب الرفض", field: "note", go: "رفض الأوردر" },
  print: { title: "تأكيد الطباعة", label: "رقم الفاتورة في دفترة", field: "invoice_no", go: "إرسال للتسليم" },
  deliver: { title: "تأكيد التسليم", label: "اسم المستلم", field: "received_by", go: "تم التسليم" },
  cancel: { title: "إلغاء الأوردر", label: "سبب الإلغاء", field: "note", go: "إلغاء الأوردر" },
};
/** Moves an order from anywhere: asks for what the step needs in a popup, sends it, and offers «تراجع» for a few seconds. */
export function useMoves(reload: () => Promise<void> | void, edit: (o: Order) => void) {
  const undo = useUndo(); const [ask, setAsk] = useState<{ o: Order; a: Action } | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function send(o: Order, a: Action, body: Record<string, string> = {}) {
    setBusy(true); setErr("");
    const r = await api<{ stage: Order["stage"] }>(`/api/orders/${o.id}`, { method: "PATCH", body: { ...body, action: a, stage: o.stage } });
    setBusy(false);
    if (!r.ok) { if (ask) setErr(r.error); else undo({ text: r.error }); if (r.status === 409) await reload(); return false; }
    setAsk(null); await reload();
    if (a === "nudge") undo({ text: `وصل التذكير إلى ${o.holder}` });
    else undo({ text: isOpen(r.data.stage) ? `أوردر ${o.no} الآن في خطوة ${STAGE_AR[r.data.stage]}` : `أوردر ${o.no}: ${STAGE_AR[r.data.stage]}`,
      undo: async () => { const b = await api(`/api/orders/${o.id}`, { method: "PATCH", body: { action: "undo" } }); undo({ text: b.ok ? "تم التراجع" : b.error }); await reload(); } });
    return true;
  }
  const act = (o: Order, a: Action) => { if (a === "resubmit") return edit(o); if (ASK[a]) { setErr(""); setAsk({ o, a }); return; } void send(o, a); };
  const q = ask && ASK[ask.a];
  const sheet = ask && q ? <Sheet title={`${q.title}: ${ask.o.client}`} onClose={() => setAsk(null)} footer={<><button type="submit" form="order-ask" disabled={busy} className={`${btnPrimary} flex-1`}>{busy ? "جارٍ الحفظ…" : q.go}</button><button type="button" onClick={() => setAsk(null)} className={btnGhost}>رجوع</button></>}>
    <form id="order-ask" className="space-y-4 pt-1" onSubmit={e => { e.preventDefault(); void send(ask.o, ask.a, Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]))); }}>
      <Field label={q.label}><input name={q.field} required={ask.a !== "cancel"} maxLength={300} autoComplete="off" className={fieldCls} /></Field>
      {ask.a === "print" && <Field label="الفاتورة باسم" hint="فاتورة الموزع تحتاج كتابة اسم العميل في ملاحظتها"><select name="bill_to" className={fieldCls}><option value="client">العميل مباشرة</option><option value="distributor">الموزع (أجاويد)</option></select></Field>}
      {err && <Note tone="warn" className={GOLD}>{err}</Note>}
    </form>
  </Sheet> : null;
  return { act, busy, sheet, send };
}

const DID: Record<string, string> = { create: "أدخل الأوردر", approve: "وافق", return: "أرجعه للتعديل", reject: "رفضه", print: "طبعه", deliver: "سلّمه", cancel: "ألغاه", resubmit: "عدّله وأعاد إرساله", undo: "تراجع عن آخر خطوة" };
/** The whole order: its prices against the list and the lowest price, every step with who and when, and what the viewer may do. */
export function OrderSheet({ o, me, busy, onClose, onAct }: { o: Order; me: Viewer; busy: boolean; onClose: () => void; onAct: (o: Order, a: Action) => void }) {
  const owner = me.kind === "owner", ok = o.can.find(a => MAIN[a]);
  const label = ok === "approve" ? o.stage === "manager" ? o.low ? "موافقة ورفع السعر للاعتماد" : "موافقة" : o.low ? "أعتمد السعر الاستثنائي" : "اعتماد" : ok ? MAIN[ok] : "";
  return <Sheet title={o.client} wide onClose={onClose} footer={<div className="flex w-full flex-wrap gap-2">
    {ok && <button type="button" disabled={busy} onClick={() => onAct(o, ok)} className={`${btnPrimary} flex-1`}>{label}</button>}
    {o.can.includes("return") && <button type="button" disabled={busy} onClick={() => onAct(o, "return")} className={btnSoft}>إرجاع</button>}
    {o.can.includes("reject") && <button type="button" disabled={busy} onClick={() => onAct(o, "reject")} className={btnGhost}>رفض</button>}
    {o.can.includes("nudge") && !o.mine && <button type="button" disabled={busy || o.nudged} onClick={() => onAct(o, "nudge")} className={btnSoft}>{o.nudged ? "تم التذكير" : `تذكير ${o.holder}`}</button>}
    {o.can.includes("cancel") && <button type="button" disabled={busy} onClick={() => onAct(o, "cancel")} className={btnGhost}>إلغاء الأوردر</button>}
    {!o.can.length && <button type="button" onClick={onClose} className={`${btnSoft} flex-1`}>إغلاق</button>}
  </div>}>
    <p className="text-[14px] text-[var(--muted)]"><bdi className="tabular-nums">#{o.no}</bdi>، {o.rep}{o.city && `، ${o.city}`}</p>
    <StateLine o={o} />
    {o.note && <Note tone="warn" className={`mt-3 !text-[14px] ${GOLD}`}>{o.note}</Note>}
    <ul className="mt-4 divide-y divide-[var(--border)]">{o.lines.map(l => <li key={l.product_id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-3">
      <b className="text-[15px] font-semibold text-[var(--ink)]" dir="auto">{l.name} × {num(l.quantity)}</b><b className="text-[15px] tabular-nums text-[var(--ink)]">{money(l.price)}</b>
      <span className="text-[13.5px] text-[var(--muted)]">الأساسي {money(l.list)}، الأقل {money(l.floor)}{owner && l.stock != null && <b className="font-semibold text-[var(--ink-soft)]">، المخزون {num(l.stock)}</b>}</span>
      <span className={`text-end text-[13.5px] font-medium ${isLow(l) ? INK.warn : INK.ok}`}>{isLow(l) ? `أقل بـ ${money(l.floor - l.price)}` : "سعر مقبول"}</span></li>)}</ul>
    <div className="flex items-baseline justify-between border-t border-[var(--border)] pt-3"><span className="text-[14px] text-[var(--muted)]">الإجمالي قبل الضريبة</span><b className="text-[20px] tabular-nums text-[var(--ink)]">{money(o.total)} ر.س</b></div>
    {o.reason && <p className="mt-2 text-[14px] leading-6 text-[var(--ink-soft)]">سبب السعر: {o.reason}</p>}
    {o.invoice_no && <p className="mt-1 text-[14px] text-[var(--ink-soft)]">فاتورة <bdi>{o.invoice_no}</bdi> باسم {o.bill_to === "distributor" ? "الموزع" : "العميل"}{o.received_by && `، استلمها ${o.received_by}`}</p>}
    {isOpen(o.stage) && <Steps o={o} />}
    <h3 className="mt-5 text-[15px] font-semibold text-[var(--ink)]">ما تم حتى الآن</h3>
    <ol className="mt-1 divide-y divide-[var(--border)]">{o.events.map((e, i) => <li key={i} className="flex flex-wrap justify-between gap-x-3 py-2.5 text-[14px]"><span className="text-[var(--ink)]"><b className="font-semibold">{e.by}</b> {DID[e.action] ?? e.action}{e.note && <span className="text-[var(--ink-soft)]">: {e.note}</span>}</span><span className="text-[13px] tabular-nums text-[var(--muted)]">{timeAr(e.at)}</span></li>)}</ol>
  </Sheet>;
}

export function OrdersTabs({ on }: { on: "orders" | "prices" }) {
  const c = (x: boolean) => `inline-flex min-h-11 items-center rounded-[14px] px-4 text-[15px] font-semibold ${x ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink-soft)]"}`;
  return <nav aria-label="الأوردرات والأسعار" className="flex gap-2"><Link href="/orders" aria-current={on === "orders" ? "page" : undefined} className={c(on === "orders")}>الأوردرات</Link><Link href="/orders/prices" aria-current={on === "prices" ? "page" : undefined} className={c(on === "prices")}>الأسعار</Link></nav>;
}
