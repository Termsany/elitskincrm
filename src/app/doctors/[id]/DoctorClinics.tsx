"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { FIELD, Head, Pill } from "@/components/ui";
import type { DoctorClinic } from "@/lib/visit-clinic";

type Option = { id: string; name: string; city: string };

/** The clinics a doctor works in: the main one and the others. The owner and the sales manager add or remove the others. */
export default function DoctorClinics({ doctorId, clinics, canEdit, hasMain }: { doctorId: string; clinics: DoctorClinic[]; canEdit: boolean; hasMain: boolean }) {
  const toast = useToast(), router = useRouter();
  const [open, setOpen] = useState(false), [options, setOptions] = useState<Option[] | null>(null);
  const [q, setQ] = useState(""), [city, setCity] = useState(""), [busy, setBusy] = useState(false), [ask, setAsk] = useState("");
  const url = `/api/admin/doctors/${doctorId}/clinics`;
  const key = q.trim().toLowerCase();
  const found = useMemo(() => key ? (options ?? []).filter(o => `${o.name} ${o.city}`.toLowerCase().includes(key)).slice(0, 6) : [], [options, key]);
  const exact = found.some(o => o.name.trim().toLowerCase() === key);

  async function start() {
    setOpen(true);
    const j = await fetch(url).then(r => r.ok ? r.json() : null).catch(() => null) as { options: Option[] } | null;
    if (j) setOptions(j.options); else toast("تعذر تحميل العيادات", "error");
  }
  async function run(method: "POST" | "DELETE", target: string, body?: unknown) {
    setBusy(true);
    const r = await fetch(target, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
    const j = await r?.json().catch(() => null) as { error?: string } | null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(method === "POST" ? "أُضيفت العيادة" : "أُزيلت العيادة من الطبيب", "success");
    setOpen(false); setQ(""); setCity(""); setAsk(""); router.refresh();
  }

  return <section className="es-card"><Head className="mb-3" title="العيادات">
    {canEdit && hasMain && !open && <button type="button" onClick={() => void start()} className="es-btn-soft !min-h-11">إضافة عيادة</button>}</Head>
    {clinics.length ? <ul className="space-y-2">{clinics.map(c => <li key={c.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">
      <div className="flex min-h-9 items-center gap-2"><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-[var(--ink)]" dir="auto">{c.name}</span>{c.city && <span className="block truncate text-[11.5px] text-[var(--muted)]" dir="auto">{c.city}</span>}</span>
        {c.main ? <Pill>الأساسية</Pill> : canEdit && <button type="button" onClick={() => setAsk(ask === c.id ? "" : c.id)} aria-label={`إزالة ${c.name}`} className="es-iconbtn"><Icon name="x" size={16} /></button>}</div>
      {ask === c.id && <div className="mt-2 space-y-2 text-[12.5px] text-[var(--ink-soft)]"><p>لن تظهر للمندوب في الزيارات الجديدة، وتبقى الزيارات السابقة محسوبة على هذه العيادة.</p>
        <button type="button" disabled={busy} onClick={() => void run("DELETE", `${url}?clinicId=${c.id}`)} className="es-btn-soft !min-h-11 !text-[var(--danger)]">إزالة العيادة</button></div>}
    </li>)}</ul> : !open && <p className="text-sm text-[var(--muted)]">{hasMain ? "يعمل في عيادة واحدة." : "حدّد العيادة الأساسية أولًا من «تعديل البيانات» في قائمة الأطباء."}</p>}
    {open && <div className="es-pop mt-3 space-y-2">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="اسم العيادة" aria-label="اسم العيادة" className={FIELD} dir="auto" autoFocus />
      {!options && <p className="text-xs text-[var(--muted)]">جارٍ التحميل…</p>}
      {found.map(o => <button key={o.id} type="button" disabled={busy} onClick={() => void run("POST", url, { clinicId: o.id })} className="flex min-h-11 w-full items-center gap-2 rounded-2xl bg-[var(--surface-2)] px-3 text-right text-sm text-[var(--ink)] hover:bg-[var(--surface-3)]">
        <Icon name="clinic" size={15} className="shrink-0" /><span className="min-w-0 truncate" dir="auto">{[o.name, o.city].filter(Boolean).join(" · ")}</span></button>)}
      {options && key.length > 1 && !exact && <div className="space-y-2 rounded-2xl bg-[var(--accent-soft)] p-3">
        <p className="text-[12.5px] text-[var(--ink)]">عيادة جديدة باسم «{q.trim()}»</p>
        <input value={city} onChange={e => setCity(e.target.value)} placeholder="المدينة" aria-label="المدينة" className={`${FIELD} !bg-[var(--surface)]`} dir="auto" />
        <button type="button" disabled={busy || !city.trim()} onClick={() => void run("POST", url, { name: q.trim(), city: city.trim() })} className="es-btn-accent w-full">إضافة عيادة جديدة</button></div>}
      <button type="button" onClick={() => { setOpen(false); setQ(""); }} className="es-btn-soft w-full !min-h-11">إلغاء</button>
    </div>}
  </section>;
}
