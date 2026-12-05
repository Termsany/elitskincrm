"use client";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { FIELD_SM, LABEL } from "@/components/office/kit";

/** Screen-only bar of the monthly report: rep (admin) and month pickers, print / save as PDF. Hidden when printing. */
export default function ReportToolbar({ reps, repId, month, maxMonth, back }: { reps: Array<{ id: string; name: string }> | null; repId: string; month: string; maxMonth: string; back: string }) {
  const router = useRouter();
  const go = (r: string, m: string) => router.push(`/reports/monthly?${reps ? `rep=${r}&` : ""}month=${m}`);
  return <div className="mr-bar no-print" role="toolbar" aria-label="خيارات التقرير">
    <a href={back} className="es-btn-soft !min-h-9 !px-4 text-[13px]">رجوع</a>
    {reps && <label className="mr-field"><span className={LABEL}>المندوب</span>
      <select className={FIELD_SM} value={repId} onChange={e => go(e.target.value, month)}>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    <label className="mr-field"><span className={LABEL}>الشهر</span>
      <input className={FIELD_SM} type="month" value={month} max={maxMonth} onChange={e => { if (/^20\d\d-\d\d$/.test(e.target.value) && e.target.value <= maxMonth) go(repId, e.target.value); }} /></label>
    <button type="button" onClick={() => window.print()} className="es-btn-accent ms-auto !min-h-9 !px-4 text-[13px]"><Icon name="file" size={16} />تحميل PDF أو طباعة</button>
  </div>;
}
