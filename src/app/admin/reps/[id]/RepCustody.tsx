"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";
import { riyadhToday, sarExact as sar } from "@/lib/fmt";
import type { Asset, CustodyView as Data } from "@/lib/custody";
import CustodyView, { CATEGORY, CONDITION, CONDITIONS } from "@/app/custody/CustodyView";
import { AREA, FIELD, FIELD_SM, LABEL, Note, SEG, SEG_BTN, SOFT_SM, ACCENT_SM } from "@/components/ui";

type Kind = "cash" | "product" | "asset";
type Action = "issue" | "return" | "adjust" | "settle";
const KINDS: Array<[Kind, string]> = [["cash", "نقدية"], ["product", "عينات ومنتجات"], ["asset", "أصول"]];
const ACTIONS: Record<Kind, Array<[Action, string]>> = {
  cash: [["issue", "تسليم"], ["return", "إرجاع"], ["settle", "تسوية"]],
  product: [["issue", "تسليم"], ["return", "إرجاع"], ["adjust", "تعديل"], ["settle", "تسوية"]],
  asset: [["issue", "تسليم"]],
};
const blank = () => ({ amount: "", productId: "", qty: "", date: riyadhToday(), note: "", name: "", category: "device", serial: "", condition: "good" });

/** Owner: record custody for one rep (issue, return, adjust, settle) and see everything he holds. */
export default function RepCustody({ repId, active, data, products }: { repId: string; active: boolean; data: Data; products: Array<{ id: string; name: string }> }) {
  const toast = useToast(); const router = useRouter();
  const [kind, setKind] = useState<Kind>("cash"), [action, setAction] = useState<Action>("issue");
  const [f, setF] = useState(blank()), [busy, setBusy] = useState(false), [fileName, setFileName] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const set = (k: keyof ReturnType<typeof blank>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const pickKind = (k: Kind) => { setKind(k); setAction("issue"); };

  async function send(fields: Record<string, string>, done: string) {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ repId, ...fields })) fd.append(k, v);
    const picked = file.current?.files?.[0];
    if (picked && fields.kind !== "asset" && fields.action !== "settle") fd.append("file", picked);
    setBusy(true); const r = await api("/api/admin/custody", { body: fd }); setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return false; }
    toast(done, "success"); setF(blank()); setFileName(""); if (file.current) file.current.value = ""; router.refresh(); return true;
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (action === "settle") {
      const what = kind === "cash" ? `يُسجَّل المتبقي ${sar(data.cash.balance)} مُستردًا وتبدأ فترة جديدة` : "يُسجَّل رصيد كل منتج كما هو وتبدأ فترة جديدة";
      if (!window.confirm(`تسوية وإقفال العهدة؟ ${what}.`)) return;
    }
    const fields: Record<string, string> = { kind, action, date: f.date, note: f.note };
    if (kind === "cash" && action !== "settle") fields.amount = f.amount;
    if (kind === "product" && action !== "settle") Object.assign(fields, { productId: f.productId, qty: f.qty });
    if (kind === "asset") Object.assign(fields, { name: f.name, category: f.category, serial: f.serial, condition: f.condition });
    await send(fields, action === "issue" ? "سُلّمت العهدة وأُشعر المندوب" : action === "settle" ? "سُوّيت العهدة" : "حُفظت الحركة");
  }

  const productLine = data.products.find(p => p.product_id === f.productId);
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
    <form onSubmit={submit} className="es-card es-card-in h-fit space-y-3">
      <h2 className="es-card-title">تسجيل حركة</h2>
      <div className={SEG} role="group" aria-label="نوع العهدة">{KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => pickKind(k)} className={SEG_BTN}>{l}</button>)}</div>
      {ACTIONS[kind].length > 1 && <div className={SEG} role="group" aria-label="الإجراء">{ACTIONS[kind].map(([a, l]) => <button key={a} type="button" aria-pressed={action === a} onClick={() => setAction(a)} className={SEG_BTN}>{l}</button>)}</div>}
      {!active && action === "issue" && <Note tone="warn">حساب المندوب موقوف، ولا تُسلَّم له عهدة جديدة</Note>}

      {kind === "cash" && action === "settle" && <Note>الرصيد {sar(data.cash.balance)}{data.cash.pending > 0 ? ` · معلّق ${sar(data.cash.pending)}: اعتمد مصروفاته أو ارفضها أولًا` : ""}</Note>}
      {kind === "product" && action === "settle" && <Note>{data.products.length ? data.products.map(p => `${p.product_name}: ${p.balance}`).join(" · ") : "لا توجد عهدة عينات مفتوحة"}</Note>}

      {kind === "cash" && action !== "settle" && <label className="block"><span className={LABEL}>المبلغ (ر.س){action === "return" ? ` · المتاح ${sar(data.cash.available)}` : ""}</span>
        <input required inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} dir="ltr" className={`${FIELD} tabular-nums`} /></label>}
      {kind === "product" && action !== "settle" && <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2.5">
        <label className="min-w-0"><span className={LABEL}>المنتج</span><select required value={f.productId} onChange={set("productId")} className={FIELD}><option value="" disabled>اختر</option>
          {(action === "issue" ? products : [...new Map([...data.products.map(p => [p.product_id, { id: p.product_id, name: p.product_name }] as const), ...products.map(p => [p.id, p] as const)]).values()]).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="min-w-0"><span className={LABEL}>{action === "adjust" ? "الكمية (+ / −)" : "الكمية"}{productLine && action !== "issue" ? ` · الرصيد ${productLine.balance}` : ""}</span>
          <input required inputMode="numeric" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value.replace(action === "adjust" ? /[^\d-]/g : /\D/g, "") })} dir="ltr" className={`${FIELD} tabular-nums`} /></label>
      </div>}
      {kind === "asset" && <>
        <label className="block"><span className={LABEL}>اسم الأصل</span><input required minLength={2} value={f.name} onChange={set("name")} className={FIELD} /></label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="min-w-0"><span className={LABEL}>الفئة</span><select value={f.category} onChange={set("category")} className={FIELD}>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="min-w-0"><span className={LABEL}>الحالة</span><select value={f.condition} onChange={set("condition")} className={FIELD}>{CONDITIONS.map(k => <option key={k} value={k}>{CONDITION[k]}</option>)}</select></label>
        </div>
        <label className="block"><span className={LABEL}>الرقم التسلسلي أو المعرّف</span><input value={f.serial} onChange={set("serial")} dir="auto" className={FIELD} /></label>
      </>}
      {action !== "settle" && <label className="block"><span className={LABEL}>التاريخ</span><input type="date" required max={riyadhToday()} value={f.date} onChange={set("date")} className={FIELD} /></label>}
      <label className="block"><span className={LABEL}>{action === "adjust" ? "سبب التعديل" : "ملاحظة"}</span><textarea rows={2} required={action === "adjust"} minLength={action === "adjust" ? 3 : undefined} value={f.note} onChange={set("note")} className={AREA} /></label>
      {kind !== "asset" && action !== "settle" && <div>
        <input ref={file} type="file" accept="image/*,application/pdf" hidden aria-label="الإيصال أو سند التسليم" onChange={e => setFileName(e.target.files?.[0]?.name || "")} />
        <button type="button" onClick={() => file.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border)] py-3 text-[13px] font-medium text-[var(--ink)] transition hover:border-[var(--accent-strong)]">
          <Icon name="file" size={18} /><span className="truncate" dir="auto">{fileName || "إرفاق الإيصال أو سند التسليم"}</span></button>
      </div>}
      <button type="submit" disabled={busy || (!active && action === "issue")} className="es-btn-accent w-full">{busy ? "جارٍ الحفظ…" : action === "settle" ? "تسوية وإقفال" : "حفظ"}</button>
    </form>
    <CustodyView data={data} owner onReturnAsset={a => <AssetReturn asset={a} onSend={send} busy={busy} />} />
  </div>;
}

/** Taking an asset back: date, its condition and a note. */
function AssetReturn({ asset, onSend, busy }: { asset: Asset; onSend: (fields: Record<string, string>, done: string) => Promise<boolean>; busy: boolean }) {
  const [open, setOpen] = useState(false), [r, setR] = useState({ date: riyadhToday(), condition: asset.condition as string, note: "" });
  if (!open) return <div className="mt-2 flex justify-end"><button type="button" onClick={() => setOpen(true)} className={SOFT_SM}><Icon name="repeat" size={14} />استرداد</button></div>;
  return <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border)] pt-3">
    <label className="min-w-0"><span className={LABEL}>تاريخ الاسترداد</span><input type="date" min={asset.issued_on} max={riyadhToday()} value={r.date} onChange={e => setR({ ...r, date: e.target.value })} className={`${FIELD_SM} w-full`} /></label>
    <label className="min-w-0"><span className={LABEL}>الحالة عند الاسترداد</span><select value={r.condition} onChange={e => setR({ ...r, condition: e.target.value })} className={`${FIELD_SM} w-full`}>{Object.entries(CONDITION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    <input aria-label="ملاحظة الاسترداد" placeholder="ملاحظة" value={r.note} onChange={e => setR({ ...r, note: e.target.value })} className={`${FIELD_SM} col-span-2 w-full`} />
    <div className="col-span-2 flex justify-end gap-2">
      <button type="button" onClick={() => setOpen(false)} className={SOFT_SM}>إلغاء</button>
      <button type="button" disabled={busy} onClick={async () => { if (await onSend({ kind: "asset", action: "return", assetId: asset.id, ...r }, "سُجّل استرداد الأصل")) setOpen(false); }} className={ACCENT_SM}>تأكيد الاسترداد</button>
    </div>
  </div>;
}
