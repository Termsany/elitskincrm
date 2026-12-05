"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import type { Balance, PayLine } from "@/lib/hr";
import { sar } from "@/lib/fmt";
import { fdate } from "@/app/plans/PlanParts";
import { FIELD, Stat } from "@/components/ui";
import RepLifecycle from "./RepLifecycle";

export type Account = { name: string; email: string; job_title: string; assigned_product_id: string | null; product_ids: string[]; university: string; hire_date: string | null; iqama_expiry: string | null; salary: number };

/** Owner only: the rep's sign-in, job and HR file, his leave balance and this month's pay, and stopping the account. */
export default function RepAccount({ id, name, active, account, products, leave, pay, month }: {
  id: string; name: string; active: boolean; account: Account; products: Array<{ id: string; name: string }>; leave: Balance | null; pay: PayLine | null; month: string;
}) {
  const toast = useToast(); const router = useRouter();
  const [f, setF] = useState({ ...account, hire_date: account.hire_date || "", iqama_expiry: account.iqama_expiry || "", assigned_product_id: account.assigned_product_id || "", password: "" });
  const [busy, setBusy] = useState(false), [show, setShow] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const toggle = (pid: string) => setF({ ...f, product_ids: f.product_ids.includes(pid) ? f.product_ids.filter(x => x !== pid) : [...f.product_ids, pid] });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const body: Record<string, unknown> = { name: f.name, email: f.email, job_title: f.job_title, product_ids: f.product_ids, university: f.university, hire_date: f.hire_date, iqama_expiry: f.iqama_expiry, salary: Number(f.salary) || 0 };
    if (f.assigned_product_id) body.assigned_product_id = f.assigned_product_id;
    if (f.password) body.password = f.password;
    const r = await fetch(`/api/admin/reps/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(typeof j?.error === "string" ? j.error : "تعذر الحفظ", "error"); return; }
    toast(f.password ? "حُفظ الحساب، وعلى المندوب الدخول بكلمة المرور الجديدة" : "حُفظ الحساب", "success"); setF({ ...f, password: "" }); router.refresh();
  }
  const gen = () => { const c = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"; const a = new Uint32Array(12); crypto.getRandomValues(a); setF({ ...f, password: Array.from(a, x => c[x % c.length]).join("") }); setShow(true); };
  const L = "min-w-0 text-[12px] text-[var(--muted)]";
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
    <form onSubmit={save} className="es-card es-card-in">
      <h2 className="es-card-title">الحساب والملف الوظيفي</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className={L}>الاسم<input required minLength={2} value={f.name} onChange={set("name")} className={`${FIELD} mt-1`} /></label>
        <label className={L}>البريد<input required type="email" value={f.email} onChange={set("email")} dir="ltr" className={`${FIELD} mt-1`} /></label>
        <label className={L}>المسمى الوظيفي<input value={f.job_title} onChange={set("job_title")} className={`${FIELD} mt-1`} /></label>
        <label className={L}>المنتج الأساسي<select value={f.assigned_product_id} onChange={set("assigned_product_id")} className={`${FIELD} mt-1`}><option value="" disabled>اختر</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className={L}>الجامعة<input value={f.university} onChange={set("university")} className={`${FIELD} mt-1`} /></label>
        <label className={L}>الراتب<input type="number" inputMode="decimal" min={0} value={f.salary} onChange={set("salary")} dir="ltr" className={`${FIELD} mt-1 tabular-nums`} /></label>
        <label className={L}>تاريخ التعيين<input type="date" value={f.hire_date} onChange={set("hire_date")} className={`${FIELD} mt-1`} /></label>
        <label className={L}>انتهاء الإقامة<input type="date" value={f.iqama_expiry} onChange={set("iqama_expiry")} className={`${FIELD} mt-1`} /></label>
      </div>
      <fieldset className="mt-4"><legend className="text-[12px] text-[var(--muted)]">المنتجات التي يعمل عليها</legend>
        <div className="mt-2 flex flex-wrap gap-1.5">{products.map(p => { const on = f.product_ids.includes(p.id); return <button key={p.id} type="button" aria-pressed={on} onClick={() => toggle(p.id)}
          className={`rounded-full px-3 py-1.5 text-[12.5px] transition ${on ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{p.name}</button>; })}</div></fieldset>
      <label className={`${L} mt-4 block`}>كلمة مرور جديدة (اتركها فارغة لإبقائها)
        <div className="mt-1 flex gap-2"><input value={f.password} onChange={set("password")} type={show ? "text" : "password"} minLength={8} dir="ltr" autoComplete="new-password" className={FIELD} />
          <button type="button" onClick={() => setShow(x => !x)} className="es-btn-soft shrink-0 !px-3">{show ? "إخفاء" : "عرض"}</button>
          <button type="button" onClick={gen} className="es-btn-soft shrink-0 !px-3">توليد</button></div></label>
      <button type="submit" disabled={busy} className="es-btn-accent mt-4 w-full sm:w-auto">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
    </form>
    <div className="space-y-4">
      <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
        <h2 className="es-card-title">رصيد الإجازة السنوية {leave?.year}</h2>
        {leave ? <div className="mt-3 grid grid-cols-3 gap-3">
          <Stat label="المتبقي" value={leave.remaining} unit="يوم" />
          <Stat label="المستحق" value={leave.entitled + leave.carryover} unit="يوم" sub={leave.carryover ? `منها ${leave.carryover} مرحّلة` : undefined} />
          <Stat label="المستخدم" value={leave.used} unit="يوم" sub={leave.pending ? `${leave.pending} بانتظار الاعتماد` : undefined} />
        </div> : <p className="mt-3 text-[13px] text-[var(--muted)]">أضف تاريخ التعيين لحساب الرصيد</p>}
      </section>
      <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
        <h2 className="es-card-title">راتب {fdate(`${month}-01`, { month: "long" })}</h2>
        {pay ? <>
          <div className="mt-3 grid grid-cols-2 gap-3"><Stat label="الراتب" value={sar(pay.salary).replace(" ر.س", "")} unit="ر.س" /><Stat label="الصافي" value={sar(pay.net).replace(" ر.س", "")} unit="ر.س" /></div>
          {pay.items.length > 0 && <ul className="mt-3 space-y-1.5 border-t border-[var(--border)] pt-3">{pay.items.map(i => <li key={i.id} className="flex justify-between gap-2 text-[12.5px]"><span className="text-[var(--ink-soft)]">{i.label}</span><span className="tabular-nums text-[var(--danger)]">-{sar(i.amount)}</span></li>)}</ul>}
        </> : <p className="mt-3 text-[13px] text-[var(--muted)]">لا راتب لهذا الشهر</p>}
      </section>
      <RepLifecycle repId={id} name={name} active={active} />
    </div>
  </div>;
}
