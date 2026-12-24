"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Empty, Note, Shimmer } from "@/components/ui";
import type { Compare } from "@/lib/sales-compare";

const money = (n: number) => `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(n))} ر.س`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.abs(Math.round(n)))}`;
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const TH = "px-3 py-2 text-start text-[11.5px] font-medium text-[var(--muted)]", TD = "px-3 py-2.5 text-[13px] tabular-nums text-[var(--ink)]";

export default function CompareView() {
  const [d, setD] = useState<Compare | null>(null); const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { setFailed(false); const r = await api<Compare>("/api/admin/sales/compare"); if (r.ok) setD(r.data); else setFailed(true); }, []);
  useEffect(() => { void load(); }, [load]);
  if (failed) return <Empty title="تعذر تحميل المقارنة"><button type="button" onClick={() => void load()} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer h="h-40" />;
  const gap = d.coverage.invoice_refunds - d.coverage.stored_returns;
  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <h2 className="text-[15px] font-semibold text-[var(--ink)]">1. المرتجع يُخصم في شهر الإشعار الدائن</h2>
      <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">اليوم يُخصم المرتجع من شهر الفاتورة الأصلية. القاعدة الجديدة تخصمه من شهر مستند المرتجع نفسه. إجمالي الاثني عشر شهرًا: الآن <b className="tabular-nums text-[var(--ink)]">{money(d.returns_total.now)}</b>، بعد التغيير <b className="tabular-nums text-[var(--ink)]">{money(d.returns_total.proposed)}</b> (الفرق <span dir="ltr" className="tabular-nums">{signed(d.returns_total.diff)}</span>).</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
        <thead><tr className="border-b border-[var(--border)]"><th className={TH}>الشهر</th><th className={TH}>المبيعات الآن</th><th className={TH}>المخصوم الآن</th><th className={TH}>مرتجعات سُجّلت في الشهر</th><th className={TH}>بعد التغيير</th><th className={TH}>الفرق</th></tr></thead>
        <tbody>{d.returns.map(r => <tr key={r.month} className="border-b border-[var(--border)] last:border-0">
          <td className={`${TD} !text-[var(--ink-soft)]`}>{mName(r.month)}</td><td className={TD}>{money(r.now)}</td><td className={TD}>{money(r.deducted_now)}</td>
          <td className={TD}>{money(r.returns_in_month)}{r.return_docs > 0 && <span className="text-[11.5px] text-[var(--muted)]"> · {r.return_docs} مستند</span>}</td>
          <td className={TD}>{money(r.proposed)}</td><td className={`${TD} ${Math.abs(r.diff) >= 1 ? "font-semibold" : "!text-[var(--muted)]"}`}><span dir="ltr">{signed(r.diff)}</span></td>
        </tr>)}</tbody>
      </table></div>
      {Math.abs(gap) >= 1 && <Note tone="warn" className="mt-3">مرتجعات الفواتير في دفترة لهذه الفترة <span className="tabular-nums">{money(d.coverage.invoice_refunds)}</span> شاملة الضريبة، والمستندات المحفوظة المرتبطة بها تغطي <span className="tabular-nums">{money(d.coverage.stored_returns)}</span>. الفرق (<span className="tabular-nums">{money(Math.abs(gap))}</span>) مرتجع لم يُجلب مستنده، فعمود «بعد التغيير» لا يخصمه والمقارنة تقريبية بهذا القدر.</Note>}
      {d.coverage.unlinked_docs > 0 && <Note className="mt-2">{d.coverage.unlinked_docs} مستند مرتجع بقيمة <span className="tabular-nums">{money(d.coverage.unlinked_value)}</span> غير مرتبط بفاتورة في دفترة. القاعدة الجديدة تخصمه في شهره، واليوم لا يُخصم إلا إن ظهر في مرتجع فاتورته.</Note>}
    </section>
    <section className="es-card es-card-in">
      <h2 className="text-[15px] font-semibold text-[var(--ink)]">2. الصنف غير المربوط بمنتج يظهر «غير منسوب»</h2>
      <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">اليوم يُحسب كل صنف لا يطابق اسم منتج {d.fallback_product ? <>على <b className="text-[var(--ink)]">{d.fallback_product}</b></> : "دون منتج"}. القاعدة الجديدة تُخرجه من مبيعات المنتج ومندوبه إلى خانة مستقلة. إجمالي الفترة: <b className="tabular-nums text-[var(--ink)]">{money(d.unattributed_total)}</b>.</p>
      {d.unattributed_total < 1 ? <p className="mt-3 text-[13px] text-[var(--ink-soft)]">لا توجد أصناف غير مربوطة في هذه الفترة، فلن يتغير شيء.</p> : <>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[480px] border-collapse">
          <thead><tr className="border-b border-[var(--border)]"><th className={TH}>الشهر</th><th className={TH}>يخرج من المبيعات المنسوبة</th><th className={TH}>من مبيعات مَن</th></tr></thead>
          <tbody>{d.unattributed.filter(u => u.total >= 1).map(u => <tr key={u.month} className="border-b border-[var(--border)] last:border-0">
            <td className={`${TD} !text-[var(--ink-soft)]`}>{mName(u.month)}</td><td className={TD}>{money(u.total)}</td>
            <td className={`${TD} !text-[12.5px]`}>{u.reps.map(r => `${r.name} ${money(r.value)}`).join(" · ")}</td>
          </tr>)}</tbody>
        </table></div>
        <h3 className="mt-4 text-[13px] font-semibold text-[var(--ink)]">الأصناف غير المربوطة (الأعلى قيمة)</h3>
        <p className="text-[12px] leading-6 text-[var(--muted)]">ربط الصنف بمنتجه من تبويب «الربط» في المبيعات يعيده إلى مبيعات المنتج، فلا يبقى في «غير منسوب» إلا ما لا منتج له فعلًا.</p>
        <ul className="mt-2 divide-y divide-[var(--border)]">{d.items.map(i => <li key={i.item} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-[13px]">
          <span dir="auto" className="min-w-0 flex-1 text-[var(--ink)]">{i.item}</span><span className="tabular-nums text-[var(--muted)]">{i.lines} فاتورة · {new Intl.NumberFormat("en-US").format(i.units)} وحدة</span><b className="tabular-nums font-semibold text-[var(--ink)]">{money(i.value)}</b>
        </li>)}</ul>
      </>}
    </section>
  </div>;
}
