"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { type Cat, type Exp, sar, StatusPill, CatIcon, CustodyMark, Receipts, Flags, tone } from "./shared";
import { riyadhToday } from "@/lib/fmt";
import { countsTowardCap, isCountedExpense } from "@/lib/expense-rules";
import { BTN_SM, DANGER_SM, Empty, FIELD, INK, Section, Shimmer, TONE } from "@/components/ui";
import { addToOutbox, isNetworkError, listOutbox, onOutboxChange, removeFromOutbox, type OutboxItem } from "@/lib/outbox";

type Doc = { id: string; name: string; clinic_name: string | null; city: string | null };
const today = () => riyadhToday();
const monthKey = (d: string) => d.slice(0, 7);
const monthLabel = (k: string) => new Date(`${k}-15T12:00:00Z`).toLocaleDateString("ar-EG-u-nu-latn", { month: "long", year: "numeric" });
type Form = { id?: string; category_id: string; amount: string; expense_date: string; merchant: string; description: string; tax_invoice: boolean; doctor_id: string; doctorQ: string; files: File[]; custody: boolean; /** a fixed trip’s id, "other" for another place, "" when not chosen */ dest: string };
const blank = (custody: boolean): Form => ({ category_id: "", amount: "", expense_date: today(), merchant: "", description: "", tax_invoice: false, doctor_id: "", doctorQ: "", files: [], custody, dest: "" });

export default function ExpensesRep({ doctors }: { doctors: Doc[] }) {
  const toast = useToast();
  const [items, setItems] = useState<Exp[] | null>(null);
  const [cats, setCats] = useState<Cat[]>([]);
  const [custody, setCustody] = useState<number | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/expenses").then(r => r.json()).catch(() => null);
    if (j?.expenses) { setItems(j.expenses); setCats(j.categories); setCustody(typeof j.custody === "number" ? j.custody : null); } else setItems([]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // expenses saved on this device with no connection, waiting to be sent (lib/outbox)
  const [waiting, setWaiting] = useState<OutboxItem[]>([]);
  useEffect(() => { const f = () => { void listOutbox("expense").then(setWaiting); }; f(); return onOutboxChange(() => { f(); void load(); }); }, [load]);

  const cur = today().slice(0, 7);
  const month = useMemo(() => (items || []).filter(e => monthKey(e.expense_date) === cur), [items, cur]);
  const sum = (keep: (s: Exp["status"]) => boolean) => month.filter(e => keep(e.status)).reduce((a, e) => a + e.amount, 0);
  const caps = useMemo(() => cats.filter(c => c.monthly_cap).map(c => ({ c, used: month.filter(e => e.category_id === c.id && countsTowardCap(e.status)).reduce((a, e) => a + e.amount, 0) })).filter(x => x.used > 0), [cats, month]);
  const groups = useMemo(() => { const g = new Map<string, Exp[]>(); for (const e of items || []) { const k = monthKey(e.expense_date); g.set(k, [...(g.get(k) || []), e]); } return [...g.entries()]; }, [items]);

  const cat = cats.find(c => c.id === form?.category_id);
  const amountNum = Number(form?.amount || 0);
  const vat = form?.tax_invoice && amountNum > 0 ? Math.round(amountNum * 15 / 115 * 100) / 100 : 0;
  const dests = cat?.destinations || [];
  const fixed = dests.find(d => d.id === form?.dest) || null;
  const needsReceipt = !!cat && !fixed && amountNum > cat.receipt_required_above;
  const docMatches = useMemo(() => { const q = (form?.doctorQ || "").trim().toLowerCase(); if (!q || form?.doctor_id) return []; return doctors.filter(d => `${d.name} ${d.clinic_name || ""}`.toLowerCase().includes(q)).slice(0, 6); }, [form?.doctorQ, form?.doctor_id, doctors]);

  async function save() {
    if (!form) return;
    if (needsReceipt && !form.files.length && !form.id) { toast("أرفق صورة الإيصال، فهي مطلوبة لهذا المبلغ", "error"); return; }
    setBusy(true);
    try {
      const body = { category_id: form.category_id, amount: Number(form.amount), expense_date: form.expense_date, merchant: form.merchant, description: form.description, tax_invoice: form.tax_invoice, doctor_id: cat?.allows_doctor && form.doctor_id ? form.doctor_id : null, paid_from_custody: form.custody, destination_id: fixed ? fixed.id : null };
      // no connection: a new expense waits on the device (with its receipt photos) and is sent when the connection is back
      const keep = async () => {
        await addToOutbox({ kind: "expense", label: `${form.description} · ${sar(Number(form.amount))}`, payload: body, files: form.files.map(f => ({ name: f.name, type: f.type, blob: f })) });
        toast("لا يوجد اتصال — حُفظ المصروف على الجهاز ويُرسل للاعتماد عند عودة الاتصال", "success"); setForm(null);
      };
      if (!form.id && !navigator.onLine) { await keep(); return; }
      let r: Response;
      try { r = await fetch(form.id ? `/api/expenses/${form.id}` : "/api/expenses", { method: form.id ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }
      catch (e) { if (!form.id && isNetworkError(e)) { await keep(); return; } toast("لا يوجد اتصال — التعديل يحتاج إلى الإنترنت", "error"); return; }
      const j = await r.json().catch(() => null);
      if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
      const id = form.id || j.id;
      let failed = 0;
      for (const f of form.files) { const fd = new FormData(); fd.append("file", f); const u = await fetch(`/api/expenses/${id}/receipts`, { method: "POST", body: fd }); if (!u.ok) failed++; }
      toast(failed ? `تم تسجيل المصروف، لكن تعذّر رفع ${failed} إيصال` : form.id ? "تم تعديل المصروف" : "تم تسجيل المصروف وإرساله للاعتماد", failed ? "error" : "success");
      setForm(null); await load();
    } finally { setBusy(false); }
  }
  async function remove(e: Exp) {
    if (!window.confirm(`حذف مصروف ${sar(e.amount)}؟`)) return;
    const r = await fetch(`/api/expenses/${e.id}`, { method: "DELETE" }); const j = await r.json().catch(() => null);
    if (!r.ok) toast(j?.error || "تعذر الحذف", "error"); else { toast("تم الحذف", "success"); setOpen(null); await load(); }
  }
  const edit = (e: Exp) => setForm({ id: e.id, category_id: e.category_id, amount: String(e.amount), expense_date: e.expense_date, merchant: e.merchant, description: e.description, tax_invoice: e.vat_amount > 0, doctor_id: e.doctor_id || "", doctorQ: e.doctor_name || "", files: [], custody: e.paid_from_custody, dest: e.destination_id || (cats.find(c => c.id === e.category_id)?.destinations?.length ? "other" : "") });

  return <div className="space-y-4">
    <section className="grid grid-cols-3 gap-2.5">
      {([["المعتمد هذا الشهر", sum(isCountedExpense), "text-[var(--ink)]"], ["بانتظار الاعتماد", sum(s => s === "pending"), INK.warn], ["تم صرفه", sum(s => s === "reimbursed"), INK.ok]] as const).map(([l, v, c]) =>
        <div key={l} className="es-card min-w-0 !p-3.5"><div className="truncate text-[11.5px] text-[var(--muted)]">{l}</div><div className={`mt-1 truncate text-[17px] font-semibold tabular-nums sm:text-2xl ${c}`}>{sar(v)}</div></div>)}
    </section>
    {caps.length > 0 && <Section title="سقف البنود هذا الشهر">
      <div className="space-y-3">{caps.map(({ c, used }) => { const pct = Math.min(100, used / (c.monthly_cap || 1) * 100), over = used > (c.monthly_cap || 0); return <div key={c.id}>
        <div className="mb-1.5 flex justify-between gap-2 text-xs"><span className="font-medium text-[var(--ink)]">{c.name}</span><span className={over ? `font-medium ${INK.bad}` : "text-[var(--muted)]"}>{sar(used)} من {sar(c.monthly_cap || 0)}</span></div>
        <div className="es-track"><i style={{ width: `${pct}%`, background: over ? "var(--danger)" : pct > 80 ? "var(--warn)" : tone(c.code) }} /></div>
      </div>; })}</div>
    </Section>}

    {custody !== null && <Link href="/custody" className="es-card flex items-center gap-3 !p-3.5 transition hover:bg-[var(--surface-2)]">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${TONE.ok}`}><Icon name="receipt" size={19} /></span>
      <span className="min-w-0 flex-1"><b className="block text-sm font-semibold text-[var(--ink)]">عهدتي</b><span className="text-[11.5px] text-[var(--muted)]">المتاح للصرف من العهدة</span></span>
      <b className="text-[15px] font-semibold tabular-nums text-[var(--ink)]">{sar(custody)}</b><Icon name="chevron-left" size={16} />
    </Link>}

    {waiting.length > 0 && <Section title="محفوظ على الجهاز بانتظار الإرسال">
      <div className="space-y-2">{waiting.map(w => <div key={w.key} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
        <Icon name={w.failed ? "alert" : "clock"} size={18} />
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]">{w.label}</div>
          <div className={`truncate text-[11.5px] ${w.failed ? INK.bad : "text-[var(--muted)]"}`}>{w.failed ? `لم يُقبل: ${w.failed.reason}` : w.serverId ? `وصل المصروف، وتبقى ${w.files.length} إيصال للرفع` : "يُرسل تلقائيًا عند عودة الاتصال"}</div></div>
        {w.failed && <button type="button" onClick={() => { if (window.confirm("حذف هذا المصروف من الجهاز؟")) void removeFromOutbox(w.key); }} className={DANGER_SM}><Icon name="trash" size={14} />حذف</button>}
      </div>)}</div>
    </Section>}

    <button type="button" onClick={() => setForm(blank((custody ?? 0) > 0))} className="es-btn-accent w-full !min-h-14 text-base active:scale-[.98]"><Icon name="new-visit" size={22} />تسجيل مصروف جديد</button>

    {items === null ? <Shimmer n={1} h="h-40" /> : !items.length ? <section className="es-card"><Empty icon="wallet" title="لا توجد مصروفات مسجلة" /></section>
      : groups.map(([k, list]) => <section key={k}>
        <div className="mb-2 flex items-baseline justify-between px-1"><h2 className="text-[14px] font-semibold text-[var(--ink)]">{monthLabel(k)}</h2><span className="text-xs text-[var(--muted)]">{sar(list.filter(e => e.status !== "rejected").reduce((a, e) => a + e.amount, 0))}</span></div>
        <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[24px] bg-[var(--surface)]">{list.map(e => <div key={e.id}>
          <button type="button" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id} className="flex w-full items-center gap-3 p-3 text-right transition hover:bg-[var(--surface-2)]">
            <CatIcon code={e.category_code} icon={e.category_icon} />
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]">{e.description}</div><div className="truncate text-[11px] text-[var(--muted)]">{e.category_name}{e.merchant ? ` · ${e.merchant}` : ""} · {e.expense_date}</div></div>
            <div className="flex flex-col items-end gap-1"><b className="text-sm font-semibold tabular-nums text-[var(--ink)]">{sar(e.amount)}</b><StatusPill s={e.status} /><CustodyMark e={e} /></div>
          </button>
          {open === e.id && <div className="space-y-2 bg-[var(--surface-2)] px-4 pb-4 pt-3 text-xs text-[var(--ink-soft)]">
            {e.doctor_name && <div>الطبيب: <b>{e.doctor_name}</b></div>}
            {e.vat_amount > 0 && <div>منها ضريبة: <b>{sar(e.vat_amount)}</b></div>}
            {e.review_note && <div className="rounded-xl bg-[var(--surface)] p-2.5">ملاحظة المدير: <b>{e.review_note}</b></div>}
            {e.payment_ref && <div>مرجع الصرف: <b>{e.payment_ref}</b></div>}
            <Flags flags={e.flags} /><Receipts e={e} />
            {e.status === "pending" && <div className="flex gap-2 pt-1"><button type="button" onClick={() => edit(e)} className={`${BTN_SM} bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-3)]`}><Icon name="edit" size={14} />تعديل</button><button type="button" onClick={() => remove(e)} className={DANGER_SM}><Icon name="trash" size={14} />حذف</button></div>}
          </div>}
        </div>)}</div>
      </section>)}

    {form && <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <button type="button" aria-label="إغلاق" className="es-fade absolute inset-0 bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] backdrop-blur-[2px]" onClick={() => !busy && setForm(null)} />
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-[var(--page)] p-5 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[28px]" style={{ animation: "es-up .3s var(--es-ease)" }}>
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[var(--border)] sm:hidden" />
        <div className="mb-4 flex items-center justify-between"><h2 className="text-[18px] font-semibold text-[var(--ink)]">{form.id ? "تعديل مصروف" : "مصروف جديد"}</h2><button type="button" onClick={() => setForm(null)} className="es-iconbtn es-iconbtn-sm" aria-label="إغلاق"><Icon name="x" size={18} /></button></div>
        <label className="block text-center"><span className="text-[12px] text-[var(--muted)]">المبلغ (شامل الضريبة)</span>
          <div className="mt-1 flex items-baseline justify-center gap-2"><input inputMode="decimal" autoFocus readOnly={!!fixed} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, "") })} placeholder="0" className="es-num w-44 !bg-transparent text-center !text-4xl text-[var(--ink)] !outline-none" dir="ltr" /><span className="es-unit">ر.س</span></div>
        </label>
        <div className="mt-4 text-[12px] text-[var(--muted)]">البند</div>
        <div className="mt-2 grid grid-cols-3 gap-2">{cats.map(c => { const on = form.category_id === c.id; return <button key={c.id} type="button" onClick={() => c.id !== form.category_id && setForm({ ...form, category_id: c.id, dest: "", ...(fixed ? { amount: "", description: "" } : {}), doctor_id: c.allows_doctor ? form.doctor_id : "", doctorQ: c.allows_doctor ? form.doctorQ : "" })}
          aria-pressed={on} className={`flex flex-col items-center gap-1.5 rounded-2xl p-2.5 text-[11.5px] font-medium transition ${on ? "bg-[var(--accent-soft)] text-[var(--accent-text)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)] text-[var(--ink-soft)] hover:bg-[var(--surface-2)]"}`}><CatIcon code={c.code} icon={c.icon} size={34} /><span className="leading-tight">{c.name}</span></button>; })}</div>
        {dests.length > 0 && <div className="mt-4"><div className="text-[12px] text-[var(--muted)]">الوجهة</div>
          <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="الوجهة">
            {[...dests.map(d => ({ id: d.id, name: d.name, sub: sar(d.amount) })), { id: "other", name: "وجهة أخرى", sub: "اكتب المبلغ وأرفق الإيصال" }].map(d => { const on = form.dest === d.id, hit = dests.find(x => x.id === d.id);
              return <button key={d.id} type="button" aria-pressed={on} onClick={() => !on && setForm({ ...form, dest: d.id, ...(hit ? { amount: String(hit.amount), description: `سفر إلى ${hit.name}`, tax_invoice: false } : fixed ? { amount: "", description: "" } : {}) })}
                className={`min-h-14 rounded-2xl px-3 py-2 text-right transition ${on ? "bg-[var(--accent-soft)] text-[var(--accent-text)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]"}`}><span className="block text-sm font-medium">{d.name}</span><span className="block text-[11.5px] text-[var(--muted)]">{d.sub}</span></button>; })}
          </div>
          {fixed && <p className="mt-2 text-[11.5px] text-[var(--muted)]">مبلغ ثابت لهذه الوجهة، ولا يحتاج إلى إيصال.</p>}
        </div>}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <label className="min-w-0 text-[12px] text-[var(--muted)]">التاريخ<input type="date" max={today()} value={form.expense_date} onChange={e => setForm({ ...form, expense_date: e.target.value })} className={`${FIELD} mt-1`} /></label>
          <label className="min-w-0 text-[12px] text-[var(--muted)]">الجهة أو المحل<input value={form.merchant} onChange={e => setForm({ ...form, merchant: e.target.value })} placeholder="مثل: محطة ساسكو" className={`${FIELD} mt-1`} /></label>
        </div>
        <label className="mt-2.5 block text-[12px] text-[var(--muted)]">الوصف<input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="مثل: غداء مع د. أحمد لشرح المنتج" className={`${FIELD} mt-1`} /></label>
        {cat?.allows_doctor && <div className="relative mt-2.5"><label className="block text-[12px] text-[var(--muted)]">الطبيب (اختياري، لاحتساب العائد على الطبيب)
          <input value={form.doctorQ} onChange={e => setForm({ ...form, doctorQ: e.target.value, doctor_id: "" })} placeholder="ابحث باسم الطبيب أو العيادة" className={`${FIELD} mt-1`} /></label>
          {docMatches.length > 0 && <div className="absolute inset-x-0 z-10 mt-1 overflow-hidden rounded-2xl bg-[var(--surface)] p-1 shadow-[0_12px_32px_-16px_color-mix(in_oklab,var(--ink)_40%,transparent)] ring-1 ring-[var(--border)]">{docMatches.map(d => <button key={d.id} type="button" onClick={() => setForm({ ...form, doctor_id: d.id, doctorQ: d.name })} className="block w-full rounded-xl px-3 py-2 text-right text-sm hover:bg-[var(--surface-2)]"><b className="font-medium text-[var(--ink)]">{d.name}</b><span className="text-[11px] text-[var(--muted)]"> · {d.clinic_name || ""} {d.city || ""}</span></button>)}</div>}
        </div>}
        {!fixed && <label className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-[var(--surface)] px-3 py-3 text-[13px] font-medium text-[var(--ink)]"><span>فاتورة ضريبية (تتضمن رقمًا ضريبيًا)</span><input type="checkbox" checked={form.tax_invoice} onChange={e => setForm({ ...form, tax_invoice: e.target.checked })} className="h-5 w-5 accent-[var(--accent-strong)]" /></label>}
        {(custody !== null && (custody > 0 || form.custody)) && <label className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-[var(--surface)] px-3 py-3 text-[13px] font-medium text-[var(--ink)]"><span>مدفوع من العهدة <span className="font-normal text-[var(--muted)]">· المتاح {sar(custody)}</span></span><input type="checkbox" checked={form.custody} onChange={e => setForm({ ...form, custody: e.target.checked })} className="h-5 w-5 accent-[var(--accent-strong)]" /></label>}
        {vat > 0 && <div className="mt-1 px-1 text-[11px] text-[var(--muted)]">الضريبة 15%: <b>{sar(vat)}</b> · قبل الضريبة: <b>{sar(Math.round((amountNum - vat) * 100) / 100)}</b></div>}
        <ReceiptPicker files={form.files} onChange={files => setForm({ ...form, files })} required={needsReceipt} editing={!!form.id} />
        <button type="button" disabled={busy || !form.category_id || (dests.length > 0 && !form.dest) || !(amountNum > 0) || form.description.trim().length < 3} onClick={() => void save()} className="es-btn-accent mt-4 w-full !min-h-12 text-base active:scale-[.98] disabled:opacity-40">{busy ? "جارٍ الحفظ…" : form.id ? "حفظ التعديل" : "إرسال للاعتماد"}</button>
      </div>
    </div>}
  </div>;
}

function ReceiptPicker({ files, onChange, required, editing }: { files: File[]; onChange: (f: File[]) => void; required: boolean; editing: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="mt-3">
    <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" multiple hidden onChange={e => { onChange([...files, ...Array.from(e.target.files || [])].slice(0, 5)); e.target.value = ""; }} />
    <button type="button" onClick={() => input.current?.click()} className={`flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed py-4 text-sm font-medium transition ${required && !files.length ? `border-[color-mix(in_oklab,var(--warn)_45%,transparent)] ${TONE.warn}` : "border-[var(--border)] text-[var(--ink)] hover:border-[var(--accent-strong)]"}`}>
      <Icon name="file" size={20} />{files.length ? `${files.length} إيصال، أضف المزيد` : editing ? "إضافة إيصال" : required ? "صوّر الإيصال (مطلوب)" : "صوّر الإيصال"}
    </button>
    {files.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{files.map((f, i) => <span key={i} className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface)] px-2 py-1 text-[11.5px] text-[var(--ink)]">{f.name.slice(0, 22)}<button type="button" aria-label={`إزالة ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></span>)}</div>}
  </div>;
}
