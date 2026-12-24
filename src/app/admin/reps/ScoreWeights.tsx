"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { PART_AR, PARTS, type Weights } from "@/lib/rep-score-core";
import { FIELD } from "@/components/ui";

type Version = Weights & { id: string; from: string; set_at: string; by: string | null };
const monthAr = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const dayAr = (at: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" }).format(new Date(at));

/** The owner's weights behind the monthly rep score. The server refuses the sales manager. */
export default function ScoreWeights() {
  const toast = useToast();
  const [w, setW] = useState<Weights | null>(null); const [saved, setSaved] = useState<Weights | null>(null); const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Version[]>([]); const [from, setFrom] = useState(""); const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    fetch("/api/plans/score?history=1").then(r => r.ok ? r.json() : null).then(j => { if (j?.weights) { setW(j.weights); setSaved(j.weights); setHistory(j.history || []); setFrom(j.applies_from || ""); } else toast("تعذر تحميل الأوزان", "error"); }).catch(() => toast("تعذر تحميل الأوزان", "error"));
  }, [toast]);
  const sum = w ? PARTS.reduce((a, k) => a + (w[k] || 0), 0) : 0;
  const dirty = !!w && !!saved && PARTS.some(k => w[k] !== saved[k]);
  async function save() {
    setBusy(true);
    const r = await fetch("/api/plans/score", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(w) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    setSaved(w); if (j?.history) setHistory(j.history); toast(j?.from ? `تم حفظ الأوزان، وتسري من ${monthAr(j.from)}` : "تم حفظ الأوزان", "success");
  }
  return <section className="es-card es-card-in">
    <h2 className="es-card-title">أوزان التقييم السابق</h2>
    <p className="es-card-sub">نصيب كل جزء من تقييم المندوب الشهري. أي تغيير يسري من {from ? monthAr(from) : "الشهر الحالي"}، والشهور السابقة تبقى بأوزانها.</p>
    {!w ? <div className="es-shimmer mt-4 h-24 rounded-2xl" /> : <>
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">{PARTS.map(k => <label key={k} className="min-w-0 text-[12px] text-[var(--muted)]">{PART_AR[k]}
        <input type="number" inputMode="numeric" min={0} max={100} value={w[k]} onChange={e => setW({ ...w, [k]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} className={`${FIELD} mt-1 tabular-nums`} /></label>)}</div>
      <div className="mt-4 flex items-center gap-3">
        <span className={`text-[12.5px] tabular-nums ${sum === 100 ? "text-[var(--muted)]" : "text-[var(--warn)]"}`}>المجموع {sum}{sum !== 100 && " (يُوزَّع على 100 عند الحساب)"}</span>
        <button type="button" onClick={() => void save()} disabled={!sum || !dirty || busy} className="es-btn-accent mr-auto disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
      </div>
      {history.length > 1 && <div className="mt-4 border-t border-[var(--border)] pt-3">
        <div className="mb-1 text-[12px] font-semibold text-[var(--ink)]">سجل التغييرات</div>
        <ul className="space-y-1">{(showAll ? history : history.slice(0, 3)).map(v => <li key={v.id} className="text-[11.5px] leading-6 text-[var(--muted)]">
          <b className="font-medium text-[var(--ink)]">{v.from <= "2000-01" ? "الأوزان الأولى" : `من ${monthAr(v.from)}`}</b>
          {v.from > "2000-01" && <> · عُدّلت {dayAr(v.set_at)}{v.by ? ` · ${v.by}` : ""}</>}
          <span className="tabular-nums"> · {PARTS.map(k => `${PART_AR[k]} ${v[k]}`).join("، ")}</span>
        </li>)}</ul>
        {history.length > 3 && <button type="button" onClick={() => setShowAll(x => !x)} className="mt-1 min-h-11 text-[12px] font-semibold text-[var(--accent-text)]">{showAll ? "إخفاء الأقدم" : `عرض الكل (${history.length})`}</button>}
      </div>}
    </>}
  </section>;
}
