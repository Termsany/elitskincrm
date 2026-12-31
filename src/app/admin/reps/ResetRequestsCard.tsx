"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { TONE } from "@/components/ui";

type Req = { id: string; requested_at: string; name: string; email: string; role: string };

/** The owner's pending "forgot password" requests: one tap sets a new password to hand over. Hidden when there are none. */
export default function ResetRequestsCard() {
  const toast = useToast();
  const [rows, setRows] = useState<Req[]>([]);
  const [done, setDone] = useState<Record<string, { name: string; password: string }>>({});
  const [busy, setBusy] = useState("");
  const load = useCallback(() => { fetch("/api/admin/password-resets", { cache: "no-store" }).then(r => r.json()).then(j => setRows(j.requests || [])).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  async function act(r: Req, action: "reset" | "dismiss") {
    setBusy(r.id);
    const res = await fetch("/api/admin/password-resets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, action }) }).catch(() => null);
    const j = res ? await res.json().catch(() => null) : null; setBusy("");
    if (!res?.ok) { toast(j?.error || "تعذر التنفيذ", "error"); load(); return; }
    if (action === "reset") setDone(d => ({ ...d, [r.id]: { name: r.name, password: j.password } }));
    setRows(x => x.filter(y => y.id !== r.id));
  }
  const doneList = Object.entries(done);
  if (!rows.length && !doneList.length) return null;
  return <section className="es-card es-card-in">
    <h2 className="es-card-title">طلبات نسيان كلمة المرور</h2>
    <ul className="mt-3 space-y-2">
      {rows.map(r => <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-3">
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.name}</div><div className="truncate text-[11.5px] text-[var(--muted)]" dir="ltr">{r.email}</div></div>
        <button type="button" disabled={busy === r.id} onClick={() => void act(r, "reset")} className="es-btn-accent !min-h-10 !px-3.5 text-[13px]">كلمة مرور جديدة</button>
        <button type="button" disabled={busy === r.id} onClick={() => void act(r, "dismiss")} className="es-btn-soft !min-h-10 !bg-[var(--surface)] !px-3.5 text-[13px]">تجاهل</button>
      </li>)}
      {doneList.map(([id, d]) => <li key={id} className={`rounded-2xl p-3 text-[13px] ${TONE.ok}`}>
        كلمة المرور الجديدة لـ <b>{d.name}</b>، أرسلها له الآن فلن تظهر مرة أخرى، وتنتهي صلاحيتها إن لم يدخل بها خلال 24 ساعة
        <div className="mt-2 flex items-center gap-2"><code dir="ltr" className="rounded-lg bg-[var(--surface)] px-2.5 py-1 text-base font-semibold tracking-wide text-[var(--ink)]">{d.password}</code>
          <button type="button" className="es-btn-soft !min-h-9 !bg-[var(--surface)] !px-3 text-[12.5px]" onClick={() => void navigator.clipboard?.writeText(d.password)}>نسخ</button></div>
      </li>)}
    </ul>
  </section>;
}
