"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { PART_AR, PARTS, type Weights } from "@/lib/rep-score-core";

/** Reps report: the weights behind the monthly rep score (one place to evaluate reps). */
export default function ScoreWeights({ onSaved }: { onSaved?: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false); const [w, setW] = useState<Weights | null>(null);
  useEffect(() => {
    if (!open || w) return;
    fetch("/api/plans/score").then(r => r.ok ? r.json() : null).then(j => j?.weights ? setW(j.weights) : toast("تعذر تحميل الأوزان", "error")).catch(() => toast("تعذر تحميل الأوزان", "error"));
  }, [open, w, toast]);
  const sum = w ? PARTS.reduce((a, k) => a + (w[k] || 0), 0) : 0;
  async function save() {
    const r = await fetch("/api/plans/score", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(w) });
    const j = await r.json().catch(() => null); if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("اتحفظت الأوزان ✓", "success"); setOpen(false); onSaved?.();
  }
  return <div>
    <button type="button" onClick={() => setOpen(x => !x)} aria-expanded={open} className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-xs font-bold text-[var(--navy)]">⚖ أوزان التقييم</button>
    {open && <section className="es-pop mt-2 rounded-[22px] border border-[var(--border)] bg-white p-4 shadow-sm">
      {!w ? <div className="es-shimmer h-16 rounded-xl" /> : <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{PARTS.map(k => <label key={k} className="text-xs font-bold text-[var(--navy)]">{PART_AR[k]}
          <input type="number" min={0} max={100} value={w[k]} onChange={e => setW({ ...w, [k]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} className="mt-1 h-10 w-full rounded-xl border border-[var(--border)] px-3 text-sm" /></label>)}</div>
        <div className="mt-3 flex items-center gap-2"><span className={`text-xs font-bold ${sum === 100 ? "text-emerald-700" : "text-amber-700"}`}>المجموع {sum}</span>
          <button type="button" onClick={() => void save()} disabled={!sum} className="mr-auto h-10 rounded-xl bg-[var(--navy)] px-4 text-sm font-bold text-white disabled:opacity-40">حفظ</button></div>
      </>}
    </section>}
  </div>;
}
