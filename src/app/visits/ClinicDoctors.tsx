"use client";
/* «أطباء العيادة»: the other doctors of a clinic the rep visited — record a visit for each, or say why not. */
import { useCallback, useEffect, useState } from "react";
import Sheet, { btnGhost, btnPrimary, FailBox, Field, fieldCls } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { ClassMark, Head, Pill, SOFT_SM, ACCENT_SM } from "@/components/ui";
import { currentAccount } from "@/lib/offline-account";
import { addDays, counted, riyadhToday } from "@/lib/fmt";
import { SKIP_REASONS, skipText, type ClinicDoctor, type SkipReason } from "@/lib/clinic-doctors-core";

const DOCTORS = ["طبيب", "طبيبان", "أطباء", "طبيبًا"] as const;
const SHOWN = 4;
const dayName = (d: string) => { const t = riyadhToday(); return d === t ? "اليوم" : d === addDays(t, -1) ? "أمس" : new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)); };
const lastSeen = (n: number | null) => n === null ? "لم تزره من قبل" : n === 1 ? "آخر زيارة قبل يوم" : n === 2 ? "آخر زيارة قبل يومين" : n <= 10 ? `آخر زيارة قبل ${n} أيام` : `آخر زيارة قبل ${n} يومًا`;

/** One tap on a reason saves it; «سبب آخر» asks for a line. */
function ReasonSheet({ of, onClose, onSaved }: { of: ClinicDoctor[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), [other, setOther] = useState(false), [note, setNote] = useState("");
  async function save(reason: SkipReason) {
    if (busy) return;
    setBusy(true); setErr("");
    const me = currentAccount()?.id;
    const r = await fetch("/api/visits/clinic-doctors", { method: "POST", headers: { "content-type": "application/json", ...(me ? { "x-es-account": me } : {}) },
      body: JSON.stringify({ day: of[0].day, doctorIds: of.map(d => d.doctor_id), reason, note: reason === "other" ? note : "" }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { const j = await r?.json().catch(() => null); setErr(typeof j?.error === "string" ? j.error : "تعذر الحفظ. تأكد من الاتصال ثم أعد المحاولة؛ تبقى القائمة في صفحة «زياراتي»."); return; }
    toast("سُجّل السبب", "success"); onSaved();
  }
  return <Sheet title={of.length === 1 ? `سبب عدم زيارة ${of[0].doctor_name}` : `سبب واحد لـ ${counted(of.length, DOCTORS)}`} onClose={onClose} footer={<>
    {other && <button type="button" disabled={busy || note.trim().length < 3} onClick={() => void save("other")} className={`${btnPrimary} flex-1`}>حفظ السبب</button>}
    <button type="button" onClick={onClose} className={`${btnGhost} ${other ? "" : "flex-1"}`}>إلغاء</button></>}>
    <div className="grid grid-cols-2 gap-2">{(Object.entries(SKIP_REASONS) as Array<[SkipReason, string]>).map(([k, l]) =>
      <button key={k} type="button" disabled={busy} aria-pressed={k === "other" ? other : undefined} onClick={() => { if (k === "other") setOther(true); else void save(k); }}
        className="min-h-14 rounded-2xl bg-[var(--surface-2)] px-3 text-[14.5px] font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)] disabled:opacity-60 aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-ink)]">{l}</button>)}</div>
    {other && <div className="mt-3"><Field label="السبب"><input autoFocus value={note} maxLength={300} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && note.trim().length >= 3) void save("other"); }} className={fieldCls} dir="auto" /></Field></div>}
    <FailBox text={err} />
  </Sheet>;
}

/** The doctors of one clinic and day. */
function ClinicList({ rows, reload }: { rows: ClinicDoctor[]; reload: () => void }) {
  const [ask, setAsk] = useState<ClinicDoctor[] | null>(null), [all, setAll] = useState(false);
  const close = useCallback(() => setAsk(null), []);
  const open = rows.filter(r => r.state === "open"), today = rows[0].day === riyadhToday(), shown = all ? rows : rows.slice(0, SHOWN);
  return <>
    <ul className="space-y-2">{shown.map(r => <li key={r.doctor_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
      <ClassMark cls={r.cls || null} />
      <span className="min-w-[8rem] flex-1"><span className="block truncate text-[15px] font-medium text-[var(--ink)]" dir="auto">{r.doctor_name}</span>
        <span className="block truncate text-[13px] text-[var(--muted)]">{[r.specialty, lastSeen(r.days_since)].filter(Boolean).join(" · ")}</span></span>
      {r.state === "open" ? <span className="flex gap-2">
        {today && <a href={`/visits/new?doctorId=${r.doctor_id}&clinic=${r.clinic_id}`} className={`${ACCENT_SM} !h-11`}>سجّل زيارة</a>}
        <button type="button" onClick={() => setAsk([r])} className={`${SOFT_SM} !h-11 !bg-[var(--surface)]`}>{today ? "لم أزره" : "اختر السبب"}</button></span>
        : <span className="flex items-center gap-1"><Pill tone="mute">{skipText(r)}</Pill>{r.state === "explained" && <button type="button" onClick={() => setAsk([r])} className="min-h-11 px-2 text-[13px] font-medium text-[var(--accent-text)]">تغيير</button>}</span>}
    </li>)}</ul>
    {(rows.length > SHOWN || open.length > 1) && <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      {rows.length > SHOWN ? <button type="button" onClick={() => setAll(x => !x)} className="min-h-11 text-[13.5px] font-medium text-[var(--accent-text)]">{all ? "عرض أقل" : `عرض الكل (${rows.length})`}</button> : <span />}
      {open.length > 1 && <button type="button" onClick={() => setAsk(open)} className={`${SOFT_SM} !h-11`}>{`سبب واحد للباقين (${open.length})`}</button>}
    </div>}
    {ask && <ReasonSheet of={ask} onClose={close} onSaved={() => { setAsk(null); reload(); }} />}
  </>;
}

const get = (qs: string) => fetch(`/api/visits/clinic-doctors${qs}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => (j?.doctors ?? null) as ClinicDoctor[] | null).catch(() => null);

/** After saving a visit: who else is in this clinic. Nothing is shown when he has seen them all. */
export function VisitClinicDoctors({ visitId }: { visitId: string }) {
  const [rows, setRows] = useState<ClinicDoctor[]>([]);
  const load = useCallback(() => { void get(`?visitId=${visitId}`).then(r => r && setRows(r)); }, [visitId]);
  useEffect(load, [load]);
  if (!rows.length) return null;
  const left = rows.filter(r => r.state === "open").length;
  return <section className="es-card text-right" aria-labelledby="clinic-docs-h">
    <h2 id="clinic-docs-h" className="es-card-title">بقية أطباء العيادة</h2>
    <p className="mb-3 mt-0.5 text-[13px] text-[var(--muted)]"><span dir="auto">{rows[0].clinic_name}</span> · {left ? `بقي ${counted(left, DOCTORS)}` : "اكتملت العيادة"}</p>
    <ClinicList rows={rows} reload={load} />
  </section>;
}

/** On «زياراتي»: the clinics of the last days with a doctor neither seen nor explained (also after an offline visit is sent). */
export function OwedClinicDoctors() {
  const [rows, setRows] = useState<ClinicDoctor[]>([]);
  const load = useCallback(() => { void get("").then(r => r && setRows(r)); }, []);
  useEffect(load, [load]);
  if (!rows.length) return null;
  const groups = new Map<string, ClinicDoctor[]>();
  for (const r of rows) groups.set(`${r.day}|${r.clinic_id}`, [...(groups.get(`${r.day}|${r.clinic_id}`) ?? []), r]);
  return <details className="es-card group" id="clinic-doctors">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
      <Head title="أطباء لم تزرهم في عيادات زرتها" as="h2" className="min-w-0 flex-1" /><Pill tone="warn">{rows.length}</Pill>
      <span className="text-[13px] font-medium text-[var(--accent-text)]"><span className="group-open:hidden">عرض</span><span className="hidden group-open:inline">إخفاء</span></span>
    </summary>
    <div className="mt-3 gap-4 md:columns-2">{[...groups].map(([k, g]) => <div key={k} className="mb-4 min-w-0 break-inside-avoid">
      <h3 className="mb-2 truncate text-[14px] font-semibold text-[var(--ink)]"><span dir="auto">{g[0].clinic_name}</span> <span className="font-normal text-[var(--muted)]">· {dayName(g[0].day)}</span></h3>
      <ClinicList rows={g} reload={load} />
    </div>)}</div>
  </details>;
}
