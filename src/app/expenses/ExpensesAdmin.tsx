"use client";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { type Cat, type Dest, type Exp, sar, StatusPill, CatIcon, CustodyMark, Receipts, Flags } from "./shared";
import { riyadhToday } from "@/lib/fmt";
import { isCountedExpense } from "@/lib/expense-rules";
import { ACCENT_SM, BTN_SM, DANGER_SM, Empty, FIELD_SM, INK, Shimmer, SOFT_SM, TH, TONE } from "@/components/ui";

type Tab = "review" | "all" | "settings";
type Rep = { id: string; name: string };
const today = () => riyadhToday();
const firstOfMonth = () => `${today().slice(0, 7)}-01`;

export default function ExpensesAdmin({ reps, initialTab }: { reps: Rep[]; initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [pendingCount, setPendingCount] = useState(0);
  const tabs: Array<[Tab, string, string]> = [["review", "للمراجعة", "plans"], ["all", "كل المصروفات", "file"], ["settings", "البنود والسقوف", "work"]];
  return <div className="space-y-4">
    <nav className="es-tabs" aria-label="أقسام المصروفات">{tabs.map(([k, l, i]) =>
      <button key={k} type="button" onClick={() => setTab(k)} aria-current={tab === k ? "true" : undefined} className="es-tabpill">
        <Icon name={i} size={16} />{l}{k === "review" && pendingCount > 0 && <span className="es-bellcount">{pendingCount}</span>}</button>)}</nav>
    {tab === "review" && <ExpenseList mode="review" reps={reps} onCount={setPendingCount} />}
    {tab === "all" && <ExpenseList mode="all" reps={reps} onCount={() => {}} />}
    {tab === "settings" && <Settings />}
  </div>;
}

function ExpenseList({ mode, reps, onCount }: { mode: "review" | "all"; reps: Rep[]; onCount: (n: number) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Exp[] | null>(null);
  const [capped, setCapped] = useState<number | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [f, setF] = useState({ repId: "", status: mode === "review" ? "pending" : "all", from: mode === "review" ? "" : firstOfMonth(), to: mode === "review" ? "" : today() });
  const [note, setNote] = useState(""); const [ref, setRef] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
    const j = await fetch(`/api/expenses?${p}`).then(r => r.json()).catch(() => null);
    const list: Exp[] = j?.expenses || []; setRows(list); setCapped(j?.capped ?? null); setSel([]); if (mode === "review") onCount(list.length);
  }, [f, mode, onCount]);
  useEffect(() => { void load(); }, [load]);
  const act = async (action: "approve" | "reject" | "reimburse", ids = sel) => {
    if (!ids.length) return;
    if (action === "reject" && note.trim().length < 3) { toast("اكتب سبب الرفض في خانة الملاحظة", "error"); return; }
    setBusy(true);
    const r = await fetch("/api/admin/expenses/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, action, note, payment_ref: ref }) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(action === "approve" ? `تم اعتماد ${ids.length}` : action === "reject" ? `تم رفض ${ids.length}` : `تم تسجيل صرف ${ids.length}`, "success"); setNote(""); setRef(""); await load();
  };
  const selRows = (rows || []).filter(r => sel.includes(r.id));
  const selSum = selRows.reduce((a, r) => a + r.amount, 0);
  const total = (rows || []).filter(r => isCountedExpense(r.status)).reduce((a, r) => a + r.amount, 0);
  const pendingSum = (rows || []).filter(r => r.status === "pending").reduce((a, r) => a + r.amount, 0);
  const canReimburse = selRows.length > 0 && selRows.every(r => r.status === "approved" && !r.paid_from_custody);
  const canDecide = selRows.length > 0 && selRows.every(r => r.status === "pending");
  const exportHref = f.from && f.to ? `/api/admin/expenses/export?${new URLSearchParams({ from: f.from, to: f.to, status: f.status, ...(f.repId ? { repId: f.repId } : {}) })}` : "";

  return <div className="space-y-3">
    <div className="es-card flex flex-wrap items-end gap-2 !p-3">
      <label className="min-w-0 text-[12px] text-[var(--muted)]">المندوب<select value={f.repId} onChange={e => setF({ ...f, repId: e.target.value })} className={`${FIELD_SM} mt-1 block !h-10`}><option value="">الكل</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      {mode === "all" && <>
        <label className="min-w-0 text-[12px] text-[var(--muted)]">الحالة<select value={f.status} onChange={e => setF({ ...f, status: e.target.value })} className={`${FIELD_SM} mt-1 block !h-10`}><option value="all">الكل</option><option value="pending">بانتظار الاعتماد</option><option value="approved">معتمد (لم يُصرف)</option><option value="reimbursed">تم الصرف</option><option value="rejected">مرفوض</option></select></label>
        <label className="min-w-0 text-[12px] text-[var(--muted)]">من<input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} className={`${FIELD_SM} mt-1 block !h-10`} /></label>
        <label className="min-w-0 text-[12px] text-[var(--muted)]">إلى<input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} className={`${FIELD_SM} mt-1 block !h-10`} /></label>
        {exportHref && <a href={exportHref} className={`${SOFT_SM} ms-auto !h-10`}><Icon name="reports" size={16} />تصدير Excel</a>}
      </>}
      <div className={`${mode === "all" ? "w-full" : "ms-auto"} text-left text-xs text-[var(--muted)]`}>{rows?.length ?? 0} مصروف · المعتمد <b className="font-semibold tabular-nums text-[var(--ink)]">{sar(total)}</b>{pendingSum > 0 && <> · بانتظار الاعتماد <b className={`font-semibold tabular-nums ${INK.warn}`}>{sar(pendingSum)}</b></>}</div>
    </div>

    {sel.length > 0 && <div className="es-hero sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-[22px] p-3 text-[var(--ink)]">
      <b className="text-sm font-semibold tabular-nums">{sel.length} محدد · {sar(selSum)}</b>
      {canDecide && <><input value={note} onChange={e => setNote(e.target.value)} placeholder="ملاحظة (مطلوبة للرفض)" aria-label="ملاحظة" className={`${FIELD_SM} min-w-40 flex-1 !bg-[var(--surface)]`} />
        <button type="button" disabled={busy} onClick={() => void act("approve")} className={ACCENT_SM}><Icon name="check" size={15} />اعتماد</button>
        <button type="button" disabled={busy} onClick={() => void act("reject")} className={DANGER_SM}>رفض</button></>}
      {canReimburse && <><input value={ref} onChange={e => setRef(e.target.value)} placeholder="مرجع التحويل أو سند الصرف" aria-label="مرجع الصرف" className={`${FIELD_SM} min-w-40 flex-1 !bg-[var(--surface)]`} />
        <button type="button" disabled={busy} onClick={() => void act("reimburse")} className={ACCENT_SM}><Icon name="wallet" size={15} />تسجيل الصرف</button></>}
      {!canDecide && !canReimburse && <span className="text-xs text-[var(--ink-soft)]">اختر مصروفات بالحالة نفسها: معلّقة للاعتماد، أو معتمدة للصرف وغير مدفوعة من العهدة</span>}
      <button type="button" onClick={() => setSel([])} className={`${BTN_SM} ms-auto text-[var(--ink-soft)] hover:bg-[var(--surface)]`}>إلغاء</button>
    </div>}

    {capped && <p role="status" className={`rounded-2xl px-4 py-3 text-xs leading-6 ${TONE.warn}`}>يعرض الجدول أحدث {capped} مصروف فقط. ضيّق الفترة أو اختر مندوبًا لرؤية البقية، أو صدّر ملف Excel للكل.</p>}
    {rows === null ? <Shimmer n={1} h="h-48" /> : !rows.length ? <section className="es-card"><Empty icon={mode === "review" ? "check" : "wallet"} title={mode === "review" ? "لا توجد مصروفات بانتظار الاعتماد" : "لا توجد مصروفات في هذه الفترة"} /></section>
      : <div className="overflow-hidden rounded-[24px] bg-[var(--surface)]">
        <label className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3 text-xs text-[var(--muted)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={sel.length === rows.length} onChange={e => setSel(e.target.checked ? rows.map(r => r.id) : [])} />تحديد الكل</label>
        <div className="divide-y divide-[var(--border)]">{rows.map(e => <div key={e.id} className={`flex gap-3 p-4 transition ${sel.includes(e.id) ? "bg-[var(--accent-soft)]" : ""}`}>
          <input type="checkbox" className="mt-3 h-4 w-4 shrink-0 accent-[var(--accent-strong)]" checked={sel.includes(e.id)} onChange={x => setSel(x.target.checked ? [...sel, e.id] : sel.filter(i => i !== e.id))} aria-label="تحديد" />
          <CatIcon code={e.category_code} icon={e.category_icon} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2"><b className="text-sm font-semibold text-[var(--ink)]">{e.rep_name}</b><span className="text-xs text-[var(--muted)]">{e.category_name} · {e.expense_date}{e.merchant ? ` · ${e.merchant}` : ""}</span><StatusPill s={e.status} /><CustodyMark e={e} /></div>
            <div className="text-sm text-[var(--ink)]">{e.description}{e.doctor_name && <span className="text-[var(--muted)]"> · د. {e.doctor_name}</span>}</div>
            <Flags flags={e.flags} /><Receipts e={e} />
            {e.review_note && <div className="text-[11px] text-[var(--muted)]">ملاحظة: {e.review_note}{e.reviewer_name ? ` (${e.reviewer_name})` : ""}</div>}
            {e.payment_ref && <div className="text-[11px] text-[var(--muted)]">مرجع الصرف: {e.payment_ref}</div>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2"><b className="text-base font-semibold tabular-nums text-[var(--ink)]">{sar(e.amount)}</b>{e.vat_amount > 0 && <span className="text-[10px] text-[var(--muted)]">ض.ق.م {sar(e.vat_amount)}</span>}
            {e.status === "pending" && <div className="flex gap-1"><button type="button" disabled={busy} title="اعتماد" aria-label="اعتماد" onClick={() => void act("approve", [e.id])} className={`es-iconbtn es-iconbtn-sm ${TONE.ok}`}><Icon name="check" size={16} /></button>
              <button type="button" disabled={busy} title="رفض (اكتب السبب بعد التحديد)" aria-label="رفض" onClick={() => setSel([e.id])} className={`es-iconbtn es-iconbtn-sm ${TONE.bad}`}><Icon name="x" size={16} /></button></div>}
          </div>
        </div>)}</div>
      </div>}
  </div>;
}

function Settings() {
  const toast = useToast();
  const [cats, setCats] = useState<Cat[] | null>(null);
  const load = useCallback(() => fetch("/api/admin/expenses/categories").then(r => r.json()).then(j => setCats(j.categories)).catch(() => setCats([])), []);
  useEffect(() => { void load(); }, [load]);
  const save = async (c: Cat) => { const r = await fetch("/api/admin/expenses/categories", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: c.id, monthly_cap: c.monthly_cap, receipt_required_above: c.receipt_required_above, active: c.active }) }); toast(r.ok ? `تم الحفظ: ${c.name}` : "تعذر الحفظ", r.ok ? "success" : "error"); };
  const set = (id: string, patch: Partial<Cat>) => setCats(cs => (cs || []).map(c => c.id === id ? { ...c, ...patch } : c));
  if (!cats) return <Shimmer n={1} h="h-48" />;
  return <div className="space-y-4"><div className="es-card !p-0 overflow-x-auto">
    <table className="w-full min-w-[640px] text-sm text-[var(--ink)]"><thead><tr className="border-b border-[var(--border)]"><th className={`${TH} p-3 text-right`}>البند</th><th className={`${TH} p-3`}>السقف الشهري للمندوب</th><th className={`${TH} p-3`}>الإيصال إلزامي فوق</th><th className={`${TH} p-3`}>مفعّل</th><th /></tr></thead>
      <tbody className="divide-y divide-[var(--border)]">{cats.map(c => <tr key={c.id}>
        <td className="px-3 py-2.5"><div className="flex items-center gap-2.5"><CatIcon code={c.code} icon={c.icon} size={34} /><b className="font-medium">{c.name}</b></div></td>
        <td className="px-3 py-2.5 text-center"><input inputMode="decimal" value={c.monthly_cap ?? ""} placeholder="بدون سقف" onChange={e => set(c.id, { monthly_cap: e.target.value === "" ? null : Number(e.target.value.replace(/[^\d.]/g, "")) })} aria-label={`السقف الشهري: ${c.name}`} className={`${FIELD_SM} w-28 text-center`} /></td>
        <td className="px-3 py-2.5 text-center"><input inputMode="decimal" value={c.receipt_required_above} onChange={e => set(c.id, { receipt_required_above: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} aria-label={`حد الإيصال: ${c.name}`} className={`${FIELD_SM} w-24 text-center`} /></td>
        <td className="px-3 py-2.5 text-center"><input type="checkbox" checked={c.active} onChange={e => set(c.id, { active: e.target.checked })} aria-label={`تفعيل ${c.name}`} className="h-5 w-5 accent-[var(--accent-strong)]" /></td>
        <td className="px-3 py-2.5"><button type="button" onClick={() => void save(c)} className={ACCENT_SM}>حفظ</button></td>
      </tr>)}</tbody></table>
    <p className="p-4 text-[11.5px] leading-5 text-[var(--muted)]">السقف يُحسب لكل مندوب في الشهر. عند تجاوزه يظهر المصروف للمراجعة مع تنبيه، ولا يُرفض تلقائيًا. الإيصال: إذا تجاوز المبلغ هذا الرقم تلزم صورة الإيصال (0 = دائمًا).</p>
  </div>
    {cats.filter(c => c.code === "travel").map(c => <Destinations key={c.id} cat={c} reload={load} />)}
  </div>;
}

/** Fixed trips: the rep picks the place and the amount is set; a changed amount applies to new expenses only. */
function Destinations({ cat, reload }: { cat: Cat; reload: () => Promise<unknown> }) {
  const toast = useToast();
  const [rows, setRows] = useState<Dest[]>(cat.destinations || []);
  const [fresh, setFresh] = useState({ name: "", amount: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(cat.destinations || []), [cat.destinations]);
  const send = async (method: "POST" | "PATCH", body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try {
      const r = await fetch("/api/admin/expenses/destinations", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
      const j = await r?.json().catch(() => null);
      toast(r?.ok ? ok : j?.error || "تعذر الحفظ", r?.ok ? "success" : "error");
      if (r?.ok) await reload();
      return !!r?.ok;
    } finally { setBusy(false); }
  };
  const set = (id: string, patch: Partial<Dest>) => setRows(rs => rs.map(d => d.id === id ? { ...d, ...patch } : d));
  const digits = (s: string) => s.replace(/[^\d.]/g, "");
  return <section className="es-card"><h2 className="text-[15px] font-semibold text-[var(--ink)]">وجهات «{cat.name}» الثابتة</h2>
    <p className="mt-1 text-[12px] leading-5 text-[var(--muted)]">يختار المندوب الوجهة فيُسجَّل مبلغها دون إيصال. تغيير المبلغ يسري على المصروفات الجديدة فقط.</p>
    <div className="mt-3 space-y-2">{rows.map(d => <div key={d.id} className="flex flex-wrap items-center gap-2">
      <input value={d.name} onChange={e => set(d.id, { name: e.target.value })} aria-label="اسم الوجهة" className={`${FIELD_SM} min-w-0 flex-1`} />
      <input inputMode="decimal" value={d.amount || ""} onChange={e => set(d.id, { amount: Number(digits(e.target.value)) || 0 })} aria-label={`مبلغ ${d.name}`} className={`${FIELD_SM} w-24 text-center`} />
      <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-soft)]"><input type="checkbox" checked={d.active} onChange={e => set(d.id, { active: e.target.checked })} className="h-5 w-5 accent-[var(--accent-strong)]" />مفعّلة</label>
      <button type="button" disabled={busy} onClick={() => void send("PATCH", { id: d.id, name: d.name, amount: d.amount, active: d.active }, `تم الحفظ: ${d.name}`)} className={ACCENT_SM}>حفظ</button>
    </div>)}
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
        <input value={fresh.name} onChange={e => setFresh({ ...fresh, name: e.target.value })} placeholder="وجهة جديدة" aria-label="وجهة جديدة" className={`${FIELD_SM} min-w-0 flex-1`} />
        <input inputMode="decimal" value={fresh.amount} onChange={e => setFresh({ ...fresh, amount: digits(e.target.value) })} placeholder="المبلغ" aria-label="مبلغ الوجهة الجديدة" className={`${FIELD_SM} w-24 text-center`} />
        <button type="button" disabled={busy || fresh.name.trim().length < 2 || !(Number(fresh.amount) > 0)} onClick={() => void send("POST", { category_id: cat.id, name: fresh.name, amount: Number(fresh.amount) }, "أُضيفت الوجهة").then(ok => ok && setFresh({ name: "", amount: "" }))} className={`${ACCENT_SM} disabled:opacity-40`}>إضافة</button>
      </div></div>
  </section>;
}
