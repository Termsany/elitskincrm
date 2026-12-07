import Link from "next/link";
import { STALE_DAYS } from "@/lib/coaching-core";
import type { Coverage } from "@/lib/coaching";
import { INK, Pill, Section, TD, TH } from "@/components/ui";

/** Coaching coverage per rep: the last shared ride (overdue after STALE_DAYS), rides this month, the average score and the open agreed actions. */
export default function CoverageCard({ rows }: { rows: Coverage }) {
  const stale = rows.filter(r => r.stale).length;
  return <Section title="تغطية المرافقة الميدانية" actions={stale ? <Pill tone="warn">{stale} بلا مرافقة منذ أكثر من {STALE_DAYS} يومًا</Pill> : <Pill tone="ok">الجميع ضمن {STALE_DAYS} يومًا</Pill>}>
    <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[520px] text-[13px] text-[var(--ink)]">
      <thead><tr className="border-b border-[var(--border)]"><th className={`${TH} text-right`}>المندوب</th><th className={TH}>آخر مرافقة</th><th className={TH}>هذا الشهر</th><th className={TH}>متوسط الكفاءات</th><th className={TH}>إجراءات مفتوحة</th></tr></thead>
      <tbody className="divide-y divide-[var(--border)]">{rows.map(r => <tr key={r.id} className="transition-colors hover:bg-[var(--surface-2)]">
        <td className={TD}><Link href={`/admin/reps/${r.id}?tab=coaching`} className="font-medium hover:underline" dir="auto">{r.name}</Link></td>
        <td className={`${TD} text-center tabular-nums ${r.stale ? `font-medium ${INK.warn}` : ""}`}>{r.days === null ? "لم يُرافَق بعد" : r.days === 0 ? "اليوم" : `منذ ${r.days} يومًا`}</td>
        <td className={`${TD} text-center tabular-nums ${r.month ? "" : INK.mute}`}>{r.month}</td>
        <td className={`${TD} text-center tabular-nums ${r.avg === null ? INK.mute : ""}`}>{r.avg === null ? "—" : `${r.avg} من 4`}</td>
        <td className={`${TD} text-center tabular-nums ${r.open ? "" : INK.mute}`}>{r.open}</td>
      </tr>)}</tbody>
    </table></div>
  </Section>;
}
