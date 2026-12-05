"use client";
import { useState } from "react";
import { useToast } from "@/components/Toast";
import { FIELD } from "@/components/ui";

type M = { id: string; name: string; email: string; active: boolean; last_login_at: string | null };

/** The owner's sales managers: they follow and approve all sales work, without the company's accounts, pay or expenses. */
export default function ManagersCard({ initial }: { initial: M[] }) {
  const toast = useToast();
  const [rows, setRows] = useState(initial), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", email: "", password: "" });
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await fetch("/api/admin/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), role: "sales_manager", job_title: "SALES MANAGER", assigned_product_id: null, password: f.password, active: true }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(typeof j?.error === "string" ? j.error : "تعذر إضافة المدير", "error"); return; }
    window.location.reload();
  }
  async function toggle(m: M) {
    const r = await fetch(`/api/admin/users/${m.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: !m.active }) }).catch(() => null);
    if (r?.ok) setRows(x => x.map(y => y.id === m.id ? { ...y, active: !m.active } : y)); else toast("تعذر تحديث الحساب", "error");
  }
  return <section className="es-card es-card-in" style={{ animationDelay: "60ms" }}>
    <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><h2 className="es-card-title">مديرو المبيعات</h2>
      <p className="es-card-sub">يتابعون المناديب ويعتمدون الخطط، بلا حسابات الشركة ولا الرواتب والمصروفات</p></div>
      <button type="button" onClick={() => setOpen(x => !x)} className="es-btn-soft shrink-0">{open ? "إلغاء" : "إضافة مدير"}</button></div>
    {open && <form onSubmit={add} className="es-fade mt-4 grid gap-2.5 sm:grid-cols-2">
      <input required minLength={2} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="الاسم" aria-label="الاسم" className={FIELD} />
      <input required type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} placeholder="البريد" aria-label="البريد" dir="ltr" className={FIELD} />
      <input required minLength={8} type="password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="كلمة المرور (8 أحرف أو أكثر)" aria-label="كلمة المرور" dir="ltr" autoComplete="new-password" className={FIELD} />
      <button type="submit" disabled={busy} className="es-btn-accent">{busy ? "جارٍ الإضافة…" : "إضافة"}</button>
    </form>}
    {rows.length ? <ul className="mt-3 divide-y divide-[var(--border)]">{rows.map(m => <li key={m.id} className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{m.name}{!m.active && <span className="mr-2 text-[11.5px] font-normal text-[var(--muted)]">موقوف</span>}</div>
        <div className="truncate text-[11.5px] text-[var(--muted)]" dir="ltr">{m.email}</div></div>
      <button type="button" onClick={() => void toggle(m)} className="shrink-0 text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)]">{m.active ? "إيقاف" : "تفعيل"}</button>
    </li>)}</ul> : <p className="mt-3 text-[12.5px] text-[var(--muted)]">لا يوجد مدير مبيعات بعد</p>}
  </section>;
}
