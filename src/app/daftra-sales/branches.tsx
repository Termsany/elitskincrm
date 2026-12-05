"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, FIELD, FIELD_SM, Head, INK, Pill, Shimmer } from "@/components/office/kit";
import type { BranchClient } from "@/lib/clinic-groups";

type D = { clients: BranchClient[]; clinics: Array<{ id: string; name: string; city: string; docs: number; client_id: number | null }> };
type C = { id: string; name: string; city: string; docs: number };

/** One Daftra customer = several branches (HOSN yarmouk, HOSN Dahran…). Sales stay per customer, doctors and visits per branch. */
export function BranchLinks() {
  const toast = useToast();
  const [d, setD] = useState<D | null>(null); const [q, setQ] = useState(""); const [adding, setAdding] = useState<number | null>(null); const [find, setFind] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(() => fetch("/api/admin/finance/branches", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setD(j)).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  const sugg = useMemo(() => d?.clients.reduce((s, c) => s + c.suggestions.filter(x => !x.weak).length, 0) || 0, [d]);
  const none = useMemo(() => d?.clients.filter(c => !c.branches.length).length || 0, [d]);
  async function toggle(c: BranchClient, k: C, on: boolean) {
    const r = await fetch("/api/admin/finance/branches", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: c.client_id, clinic_id: k.id, on }) });
    if (!r.ok) { toast("تعذر الحفظ", "error"); return; } toast(on ? `تمت إضافة فرع ${k.name}` : `تمت إزالة ${k.name}`, "success"); await load();
  }
  async function accept(client_id?: number) {
    setBusy(true); const r = await fetch("/api/admin/finance/branches", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "accept", client_id }) });
    const j = await r.json().catch(() => null); setBusy(false); if (!r.ok) { toast(j?.error || "تعذر", "error"); return; } toast(`تم ربط ${j.linked} فرع`, "success"); await load();
  }
  if (!d) return <Shimmer n={1} h="h-40" />;
  const shown = d.clients.filter(c => !q.trim() || `${c.name} ${c.branches.map(b => b.name).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const chip = (k: C, cls: string) => <span className="min-w-0 truncate" dir="auto">{k.name}<span className={`me-1 text-[10.5px] ${cls}`}>{k.city ? ` · ${k.city}` : ""} · {k.docs} طبيب</span></span>;
  return <section id="branches" className="es-card scroll-mt-24">
    <Head title="فروع العملاء" sub={`${d.clients.length} عميل`}>
      {none > 0 && <Pill tone="warn">{none} بلا فروع</Pill>}
      {sugg > 0 && <button type="button" disabled={busy} onClick={() => void accept()} className={ACCENT_SM}><Icon name="check" size={15} />قبول كل الاقتراحات ({sugg})</button>}
    </Head>
    <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="بحث" aria-label="بحث في الفروع" className={`${FIELD} mt-4`} />
    <ul className="mt-2 divide-y divide-[var(--border)]">{shown.map(c => <li key={c.client_id} className="py-3">
      <div className="flex flex-wrap items-center gap-2"><b className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{c.name}</b>
        <Pill tone={c.branches.length ? "ok" : "warn"}>{c.branches.length ? `${c.branches.length} فرع` : "بلا فروع"}</Pill></div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {c.branches.map(k => <span key={k.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--accent-soft)] py-1 pe-1 ps-2.5 text-[12px] font-medium text-[var(--accent-text)]">{chip(k, "opacity-70")}
          <button type="button" onClick={() => void toggle(c, k, false)} className="grid h-6 w-6 place-items-center rounded-full hover:bg-[var(--surface)]" aria-label={`إزالة ${k.name}`}><Icon name="x" size={13} /></button></span>)}
        {c.suggestions.map(k => <button key={k.id} type="button" onClick={() => void toggle(c, k, true)} className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium outline-dashed outline-1 -outline-offset-1 ${k.weak ? "bg-[color-mix(in_oklab,var(--warn)_10%,var(--surface))] text-[var(--warn)]" : "bg-[var(--surface-2)] text-[var(--accent-text)]"}`} title={k.weak ? "تشابه في النطق فقط، تحقّق قبل الإضافة" : "اقتراح، اضغط للإضافة"}><Icon name={k.weak ? "warn" : "new-visit"} size={13} />{chip(k, "opacity-70")}</button>)}
        <button type="button" onClick={() => { setAdding(adding === c.client_id ? null : c.client_id); setFind(""); }} aria-expanded={adding === c.client_id} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]">{adding === c.client_id ? "إغلاق" : <><Icon name="new-visit" size={13} />فرع</>}</button>
      </div>
      {adding === c.client_id && <div className="es-fade mt-2 rounded-2xl bg-[var(--surface-2)] p-2">
        <input autoFocus value={find} onChange={e => setFind(e.target.value)} placeholder="اكتب اسم الفرع" aria-label="اسم الفرع" className={`${FIELD_SM} w-full`} />
        <div className="mt-1.5 max-h-48 overflow-auto">{d.clinics.filter(k => k.client_id !== c.client_id && (!find.trim() || k.name.toLowerCase().includes(find.trim().toLowerCase()))).slice(0, 30).map(k =>
          <button key={k.id} type="button" onClick={() => void toggle(c, k, true)} className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-right text-[13px] text-[var(--ink)] hover:bg-[var(--surface-3)]">
            <span className="truncate" dir="auto">{k.name} <span className="text-[11px] text-[var(--muted)]">{k.city} · {k.docs} طبيب</span></span>
            {k.client_id && <span className={`shrink-0 text-[10.5px] ${INK.warn}`}>مرتبط بعميل آخر</span>}</button>)}</div>
      </div>}
    </li>)}</ul>
  </section>;
}
