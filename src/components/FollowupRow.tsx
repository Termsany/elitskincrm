"use client";
import { addDays } from "@/lib/fmt";
import { useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import type { OpenFollowup } from "@/lib/followups";
import { Icon } from "@/components/Icon";
import { Pill } from "@/components/ui";

const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const when = (d: string, today: string) => d < today ? `متأخرة منذ ${dm(d)}` : d === today ? "اليوم" : d === addDays(today, 1) ? "غدًا" : dm(d);

/** One open follow-up with its next steps: visit now, done, or move it (tomorrow / a week / a date). */
export function FollowupRow({ f, today, onChanged, showDoctor = false }: { f: Pick<OpenFollowup, "id" | "source" | "due" | "note"> & Partial<OpenFollowup>; today: string; onChanged: () => void; showDoctor?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false); const [snooze, setSnooze] = useState(false);
  async function act(action: "done" | "snooze", date?: string) {
    setBusy(true);
    const r = await fetch("/api/my/followups", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: f.source, id: f.id, action, date }) });
    setBusy(false); setSnooze(false);
    if (!r.ok) { toast((await r.json().catch(() => null))?.error || "تعذر", "error"); return; }
    toast(action === "done" ? "تم الإغلاق ✓" : `تم التأجيل إلى ${dm(date!)}`, "success"); onChanged();
  }
  const late = f.due < today;
  return <li className="rounded-2xl bg-[var(--surface-2)] p-3">
    <div className="flex items-start gap-2.5">
      <Pill tone={late ? "bad" : f.due === today ? "warn" : "ok"} className="mt-0.5">{when(f.due, today)}</Pill>
      <div className="min-w-0 flex-1">
        {showDoctor && f.doctor_id && <Link href={`/doctors/${f.doctor_id}`} className="block truncate text-sm font-medium text-[var(--ink)] hover:underline" dir="auto">{f.doctor}{f.clinic ? <span className="font-normal text-[var(--muted)]"> · {f.clinic}</span> : null}</Link>}
        <p className="text-[13px] leading-6 text-[var(--ink-soft)]" dir="auto">{f.note || "متابعة"}</p>
      </div>
    </div>
    <div className="mt-2 flex flex-wrap gap-1.5">
      {showDoctor && f.doctor_id && <Link href={`/visits/new?doctorId=${f.doctor_id}${f.product_id ? `&productId=${f.product_id}` : ""}`} className="es-btn-accent !min-h-9 !rounded-xl !px-3 !text-xs">تسجيل زيارة</Link>}
      <button type="button" disabled={busy} onClick={() => void act("done")} className="es-btn-soft !min-h-9 !rounded-xl !bg-[var(--surface)] !px-3 !text-xs"><Icon name="check" size={14} />تمت</button>
      <button type="button" disabled={busy} aria-expanded={snooze} onClick={() => setSnooze(x => !x)} className="es-btn-soft !min-h-9 !rounded-xl !bg-[var(--surface)] !px-3 !text-xs"><Icon name="clock" size={14} />تأجيل</button>
    </div>
    {snooze && <div className="es-pop mt-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-[var(--surface)] p-2">
      {[[1, "غدًا"], [7, "أسبوع"], [14, "أسبوعين"], [30, "شهر"]].map(([n, l]) => <button key={n} type="button" disabled={busy} onClick={() => void act("snooze", addDays(today, n as number))} className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]">{l}</button>)}
      <input type="date" min={addDays(today, 1)} onChange={e => e.target.value && void act("snooze", e.target.value)} className="h-9 rounded-xl bg-[var(--field)] px-2 text-xs text-[var(--ink)]" aria-label="تاريخ" />
    </div>}
  </li>;
}
