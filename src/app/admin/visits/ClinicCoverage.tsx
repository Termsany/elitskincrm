"use client";
/* «تغطية أطباء العيادات»: of the doctors in the clinics each rep visited, who was seen, explained, or left without a reason. */
import { useCallback, useEffect, useState } from "react";
import Sheet, { btnGhost } from "@/components/Sheet";
import { ClassMark, Pill, TD, TH } from "@/components/ui";
import { skipText, type ClinicDoctor, type RepClinicCoverage } from "@/lib/clinic-doctors-core";
import { fd } from "./viz";

type Data = { from: string; start: string; clamped: boolean; reps: RepClinicCoverage[]; missed: ClinicDoctor[] };

export default function ClinicCoverage({ period, from, to, repId }: { period: string; from: string; to: string; repId: string }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(false), [rep, setRep] = useState<RepClinicCoverage | null>(null);
  const load = useCallback((live: () => boolean = () => true) => {
    const p = new URLSearchParams({ period }); if (period === "custom") { if (!from || !to) return; p.set("from", from); p.set("to", to); } if (repId) p.set("repId", repId);
    setErr(false);
    fetch(`/api/admin/visits/clinic-coverage?${p}`, { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject()).then(j => { if (live()) setD(j); }).catch(() => { if (live()) setErr(true); });
  }, [period, from, to, repId]);
  useEffect(() => { let on = true; load(() => on); return () => { on = false; }; }, [load]);
  const close = useCallback(() => setRep(null), []);
  const mine = rep && d ? d.missed.filter(m => m.rep_id === rep.rep_id).sort((a, b) => Number(b.state === "open") - Number(a.state === "open")) : [];
  return <section className="es-card" aria-labelledby="clinic-cov-h">
    <h3 id="clinic-cov-h" className="es-card-title">تغطية أطباء العيادات</h3>
    <p className="mb-3 mt-1 text-[13px] text-[var(--muted)]">من أطباء العيادات التي زارها المندوب: كم طبيبًا زار في اليوم نفسه. العيادة ذات الطبيب الواحد لا تُحسب، ولا الطبيب الذي لم يحن موعد زيارته حسب فئته.{d?.clamped && ` الحساب من ${fd(d.start)}.`}</p>
    {err ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-2)] p-4 text-sm text-[var(--ink-soft)]">تعذر تحميل التغطية<button type="button" onClick={() => load()} className="es-btn-soft !bg-[var(--surface)]">إعادة المحاولة</button></div>
      : !d ? <div className="es-shimmer h-28 rounded-2xl" />
      : !d.reps.length ? <p className="rounded-2xl bg-[var(--surface-2)] p-4 text-sm text-[var(--ink-soft)]">لا توجد زيارات لعيادات بها أكثر من طبيب في هذه الفترة</p>
      : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm tabular-nums">
        <thead><tr>{["المندوب", "زيارات العيادات", "أطباؤها", "زارهم", "بسبب", "بلا سبب", "التغطية"].map((h, i) => <th key={h} className={`${TH} !text-[13px] ${i ? "text-center" : "text-right"}`}>{h}</th>)}</tr></thead>
        <tbody>{d.reps.map(r => <tr key={r.rep_id} className="border-t border-[var(--border)] text-center text-[var(--ink)]">
          <td className={`${TD} text-right`}><button type="button" onClick={() => setRep(r)} className="min-h-11 text-right font-medium text-[var(--accent-text)] hover:underline" dir="auto">{r.rep_name}</button></td>
          <td className={TD}>{r.clinics}</td><td className={TD}>{r.expected}</td><td className={TD}>{r.visited}</td><td className={TD}>{r.explained}</td>
          <td className={`${TD} ${r.open ? "font-semibold text-[var(--danger)]" : "text-[var(--muted)]"}`}>{r.open}</td><td className={`${TD} font-semibold`}>{Math.round(r.visited / r.expected * 100)}%</td></tr>)}</tbody>
      </table></div>}
    {rep && <Sheet wide title={`أطباء لم يزرهم ${rep.rep_name}`} onClose={close} footer={<button type="button" onClick={close} className={`${btnGhost} flex-1`}>إغلاق</button>}>
      {!mine.length ? <p className="py-6 text-center text-sm text-[var(--muted)]">زار كل أطباء العيادات</p> : <ul className="space-y-2">{mine.map(m => <li key={`${m.day}${m.doctor_id}`} className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3">
        <ClassMark cls={m.cls || null} /><span className="min-w-[8rem] flex-1"><span className="block truncate font-medium text-[var(--ink)]" dir="auto">{m.doctor_name}</span><span className="block truncate text-[13px] text-[var(--muted)]"><span dir="auto">{m.clinic_name}</span> · {fd(m.day, { day: "numeric", month: "short" })}</span></span>
        <Pill tone={m.state === "open" ? "bad" : "mute"}>{m.state === "open" ? "بلا سبب" : skipText(m)}</Pill></li>)}</ul>}
    </Sheet>}
  </section>;
}
