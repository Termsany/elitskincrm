"use client";
import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import Sheet, { btnPrimary, btnGhost } from "@/components/Sheet";
import type { Gap } from "@/lib/data-gaps";

/** "بيانات ناقصة": setup gaps with a link to fix each, and one-tap deactivate for unused admin accounts. */
export function GapsCard({ gaps, onDone }: { gaps: Gap[]; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<{ id: string; name: string } | null>(null);
  if (!gaps.length) return null;
  const tone = { red: "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] text-[var(--danger)]", amber: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]", blue: "bg-[var(--accent-soft)] text-[var(--accent-text)]" };
  const shown = open ? gaps : gaps.slice(0, 2); // the home shows the first two, titles only; «أخرى» opens the details
  async function off(id: string, name: string) {
    setBusy(id);
    const r = await fetch(`/api/admin/users/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ active: false }) });
    const j = await r.json().catch(() => null); setBusy("");
    if (!r.ok) toast(j?.error || "تعذر الإيقاف", "error"); else { setAsk(null); toast(`تم إيقاف حساب ${name}`, "success"); onDone(); }
  }
  return <section className="es-card-in rounded-[28px] bg-[var(--surface)] p-4 sm:p-5" aria-labelledby="gaps-h">
    {ask && <Sheet title={`إيقاف حساب ${ask.name}`} onClose={() => setAsk(null)} footer={<><button type="button" disabled={!!busy} className={`${btnPrimary} flex-1`} onClick={() => void off(ask.id, ask.name)}>{busy ? "جارٍ الإيقاف…" : "إيقاف الحساب"}</button><button type="button" className={btnGhost} onClick={() => setAsk(null)}>إلغاء</button></>}>
      <p className="text-[14px] leading-7 text-[var(--ink-soft)]">لن يتمكن من الدخول إلى البرنامج، وستبقى جميع سجلاته محفوظة. يمكنك إعادة تفعيله في أي وقت من صفحة المناديب.</p></Sheet>}
    <div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2"><h2 id="gaps-h" className="text-lg font-semibold text-[var(--ink)]">بيانات ناقصة</h2><span className="rounded-full bg-[var(--danger)] px-2 py-0.5 text-xs font-semibold text-[var(--surface)]">{gaps.length}</span></div>
      <span className="text-[11px] text-[var(--muted)]">أكملها لتكون الأرقام دقيقة</span></div>
    <ul className="space-y-2">{shown.map((gp, i) => <li key={gp.key} style={{ animationDelay: `${i * 60}ms` }} className="es-card-in flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone[gp.tone]}`}><Icon name={gp.tone === "red" ? "alert" : gp.tone === "amber" ? "warn" : "sparkle"} size={17} /></span>
      <div className="min-w-0 flex-1"><b className="text-sm text-[var(--ink)]">{gp.title}</b>{open && <div className="text-[11.5px] text-[var(--muted)]">{gp.text}{gp.names?.length ? ` — ${gp.names.join("، ")}` : ""}</div>}
        {gp.deactivate && <div className="mt-1.5 flex flex-wrap gap-1.5">{gp.deactivate.map(u => <button key={u.id} type="button" disabled={busy === u.id} onClick={() => setAsk({ id: u.id, name: u.name })} className="rounded-lg bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--danger)] hover:bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] disabled:opacity-60" title={u.email}>إيقاف {u.name}</button>)}</div>}</div>
      {!gp.deactivate && <Link href={gp.href} className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition ">إكمال ‹</Link>}
    </li>)}</ul>
    <button type="button" onClick={() => setOpen(!open)} className="mt-2 w-full text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{open ? "أقل" : gaps.length > 2 ? `التفاصيل و${gaps.length - 2} أخرى` : "التفاصيل"}</button>
  </section>;
}
