"use client";
import { useState } from "react";
import { Icon } from "@/components/Icon";

/** «ملخص ذكي»: asks the configured AI for a short summary of this report, only when pressed. The text prints with the report. */
export default function AiSummary({ repId, month }: { repId: string; month: string }) {
  const [text, setText] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true); setErr("");
    const r = await fetch("/api/reports/monthly/summary", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rep: repId, month }) }).catch(() => null);
    const j = await r?.json().catch(() => null) as { text?: string; error?: string } | null;
    if (!r?.ok || !j?.text) setErr(j?.error || "تعذر إعداد الملخص"); else setText(j.text);
    setBusy(false);
  }
  if (!text) return <div className="no-print mr-ai-cta">
    <button type="button" onClick={() => void run()} disabled={busy} className="es-btn-accent !min-h-9 !px-4 text-[13px]"><Icon name="sparkle" size={16} />{busy ? "جارٍ إعداد الملخص…" : "ملخص ذكي"}</button>
    {err && <span className="mr-err">{err}</span>}
  </div>;
  return <section className="mr-sec mr-keep">
    <h2>الملخص التنفيذي</h2>
    <div className="mr-ai">{text.split("\n").map(l => l.trim()).filter(Boolean).map((l, i) => <p key={i}>{l}</p>)}</div>
    <button type="button" onClick={() => void run()} disabled={busy} className="es-btn-soft no-print mt-2 !min-h-9 !px-4 text-[13px]">{busy ? "جارٍ التحديث…" : "إعادة الإعداد"}</button>
  </section>;
}
