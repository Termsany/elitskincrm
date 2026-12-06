"use client";
import { useMemo, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, FIELD_SM, SOFT_SM } from "@/components/ui";
import { riyadhToday } from "@/lib/fmt";
import { addMonth, mName } from "../../sales/sales-ui";

/** The owner's monthly executive report: built on the 1st into «التقارير التنفيذية»; any closed month on demand. */
export default function ExecReportCard() {
  const toast = useToast();
  const months = useMemo(() => { const cur = riyadhToday().slice(0, 7); return Array.from({ length: 24 }, (_, i) => addMonth(cur, -1 - i)); }, []);
  const [month, setMonth] = useState(months[0]);
  const [busy, setBusy] = useState<"" | "save" | "pdf">("");
  async function save() {
    setBusy("save");
    const r = await fetch(`/api/admin/reports/executive?month=${month}`, { method: "POST" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy("");
    if (r?.ok) toast(`حُفظ تقرير ${mName(month)} في «التقارير التنفيذية»`, "success"); else toast(j?.error || "تعذّر إنشاء التقرير", "error");
  }
  async function download() {
    setBusy("pdf");
    try {
      const r = await fetch(`/api/admin/reports/executive/pdf?month=${month}`, { cache: "no-store" });
      if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "تعذّر إنشاء ملف PDF", "error"); return; }
      const name = decodeURIComponent((r.headers.get("content-disposition") || "").split("filename*=UTF-8''")[1] || "") || "التقرير التنفيذي.pdf";
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch { toast("تعذّر إنشاء ملف PDF", "error"); } finally { setBusy(""); }
  }
  return <section className="es-card flex flex-wrap items-center gap-3 !p-4">
    <div className="min-w-0 flex-1 basis-64">
      <div className="flex items-center gap-2"><h3 className="es-card-title">التقرير التنفيذي الشهري</h3><a href={`/library?folder=${encodeURIComponent("التقارير التنفيذية")}`} className="text-xs font-medium text-[var(--accent-text)]">«التقارير التنفيذية»</a></div>
      <div className="es-card-sub mt-0.5">المبيعات والنمو وحركة العملاء والمناديب للشركة كاملة. يُنشأ أول كل شهر للشهر السابق ويُحفظ في المكتبة.</div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="الشهر" value={month} onChange={e => setMonth(e.target.value)} className={FIELD_SM}>{months.map(m => <option key={m} value={m}>{mName(m)}</option>)}</select>
      <button type="button" disabled={!!busy} onClick={() => void save()} className={ACCENT_SM}><Icon name="library" size={15} />{busy === "save" ? "جارٍ الإنشاء…" : "إنشاء وحفظ الآن"}</button>
      <button type="button" disabled={!!busy} onClick={() => void download()} className={SOFT_SM}><Icon name="download" size={15} />{busy === "pdf" ? "جارٍ التجهيز…" : "PDF"}</button>
    </div>
  </section>;
}
