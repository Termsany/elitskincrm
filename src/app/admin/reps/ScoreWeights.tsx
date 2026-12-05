"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { PART_AR, PARTS, type Weights } from "@/lib/rep-score-core";
import { FIELD } from "@/components/ui";

/** The owner's weights behind the monthly rep score. The server refuses the sales manager. */
export default function ScoreWeights() {
  const toast = useToast();
  const [w, setW] = useState<Weights | null>(null); const [saved, setSaved] = useState<Weights | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/plans/score").then(r => r.ok ? r.json() : null).then(j => { if (j?.weights) { setW(j.weights); setSaved(j.weights); } else toast("تعذر تحميل الأوزان", "error"); }).catch(() => toast("تعذر تحميل الأوزان", "error"));
  }, [toast]);
  const sum = w ? PARTS.reduce((a, k) => a + (w[k] || 0), 0) : 0;
  const dirty = !!w && !!saved && PARTS.some(k => w[k] !== saved[k]);
  async function save() {
    setBusy(true);
    const r = await fetch("/api/plans/score", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(w) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    setSaved(w); toast("تم حفظ الأوزان", "success");
  }
  return <section className="es-card es-card-in">
    <h2 className="es-card-title">أوزان التقييم</h2>
    <p className="es-card-sub">نصيب كل جزء من تقييم المندوب الشهري</p>
    {!w ? <div className="es-shimmer mt-4 h-24 rounded-2xl" /> : <>
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">{PARTS.map(k => <label key={k} className="min-w-0 text-[12px] text-[var(--muted)]">{PART_AR[k]}
        <input type="number" inputMode="numeric" min={0} max={100} value={w[k]} onChange={e => setW({ ...w, [k]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} className={`${FIELD} mt-1 tabular-nums`} /></label>)}</div>
      <div className="mt-4 flex items-center gap-3">
        <span className={`text-[12.5px] tabular-nums ${sum === 100 ? "text-[var(--muted)]" : "text-[var(--warn)]"}`}>المجموع {sum}{sum !== 100 && " (يُوزَّع على 100 عند الحساب)"}</span>
        <button type="button" onClick={() => void save()} disabled={!sum || !dirty || busy} className="es-btn-accent mr-auto disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
      </div>
    </>}
  </section>;
}
