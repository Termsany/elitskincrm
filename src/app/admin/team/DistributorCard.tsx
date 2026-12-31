"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { num } from "@/lib/fmt";
import { useToast } from "@/components/Toast";
import { fieldCls } from "@/components/Sheet";
import type { DistInvoice } from "@/lib/distributor";

type Data = { distributors: string[]; unknown: number; invoices: DistInvoice[]; parties: Array<{ key: string; name: string }> };
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

/**
 * «فواتير الموزّع»: an invoice to the distributor is a sale to a clinic. The clinic comes from the invoice's note; when the
 * note does not name one customer the owner picks it here. Shown only when a distributor has invoices; nothing is written to Daftra.
 */
export default function DistributorCard({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null); const [all, setAll] = useState(false); const [busy, setBusy] = useState("");
  const load = useCallback(() => api<Data>("/api/admin/sales/distributor").then(r => { if (r.ok) setD(r.data); }), []);
  useEffect(() => { void load(); }, [load]);
  if (!d?.invoices.length) return null;
  async function pick(id: string, key: string) {
    setBusy(id);
    const r = await api("/api/admin/sales/distributor", { body: { invoice_id: id, key: key || null } });
    setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(key ? "نُسبت الفاتورة للعميل" : "رجعت الفاتورة لما تقوله ملاحظتها", "success");
    await load(); onChange();
  }
  const rows = all ? d.invoices : d.invoices.filter(i => !i.end_key);
  return <section aria-labelledby="dist-h" className="rounded-[24px] bg-[var(--surface)] p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="dist-h" className="font-[family-name:var(--font-display)] text-[19px] font-semibold">فواتير {d.distributors.join(" و")}: لأي عميل؟</h2>
      <button type="button" onClick={() => setAll(x => !x)} className="min-h-11 text-[14px] font-medium text-[var(--accent-text)] underline-offset-4 hover:underline">{all ? "أظهر غير المعروفة فقط" : `أظهر الكل (${d.invoices.length})`}</button>
    </div>
    <p className="mt-1 text-[14px] leading-6 text-[var(--ink-soft)]">{d.unknown ? `${d.unknown === 1 ? "فاتورة واحدة" : d.unknown === 2 ? "فاتورتان" : `${d.unknown} فواتير`} لا يُعرف عميلها، فمبيعاتها لا تُحسب لأي عيادة.` : "كل الفواتير معروف عميلها."} اكتب في ملاحظة الفاتورة في دفترة «العميل: اسم العميل كما هو في دفترة» فتُنسب تلقائيًا بعد المزامنة، أو اختر العميل هنا.</p>
    {!rows.length ? null : <ul className="mt-2">{rows.map(i => <li key={i.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--border)] py-3.5">
      <div className="min-w-0 flex-[2_1_260px]">
        <p className="text-[15.5px] font-semibold">فاتورة <span dir="ltr">{i.no}</span> بتاريخ {dm(i.date)}، {num(i.net)} ريال</p>
        <p className="text-[13.5px] text-[var(--ink-soft)]" dir="auto">{i.items || "بلا بنود"}</p>
        <p className="text-[13.5px] text-[var(--ink-soft)]" dir="auto">{i.note ? `الملاحظة: ${i.note.replace(/\n/g, " · ").slice(0, 140)}` : "بلا ملاحظة"}</p>
      </div>
      <label className="flex min-w-0 flex-[1_1_260px] flex-col gap-1 text-[13.5px] text-[var(--ink-soft)]">
        {i.source === "auto" ? "العميل، من الملاحظة" : i.source === "manual" ? "العميل، باختيارك" : "العميل"}
        <select className={fieldCls} disabled={busy === i.id} value={i.end_key ?? ""} onChange={e => void pick(i.id, e.target.value)}>
          <option value="">{i.source === "manual" ? "ارجع لما تقوله الملاحظة" : "اختر العميل"}</option>
          {d.parties.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
        </select>
      </label>
    </li>)}</ul>}
  </section>;
}
