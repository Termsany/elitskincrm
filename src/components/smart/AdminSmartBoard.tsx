"use client";
import { num } from "@/lib/fmt";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import type { DiscountLine, Pace, ReorderDue } from "@/lib/smart";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { Icon } from "@/components/Icon";
import { TONE, Head } from "@/components/ui";

type D = { today: string; reorder: ReorderDue[]; pace: Pace[]; discounts: { max: number; lines: DiscountLine[]; lost: number } | null; nextWeek: { start: string; withPlan: number } };
type Tab = "pace" | "reorder" | "discounts";
/** Rows per tab on the home before «عرض الكل». */
const CAP = 3;
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

/** Admin home "ذكاء المبيعات": reps behind their target pace, clinics about to reorder, discounts above the limit; the first few of each, then «عرض الكل». */
export default function AdminSmartBoard() {
  const toast = useToast();
  const [d, setD] = useState<D | null>(null); const [tab, setTab] = useState<Tab>("pace");
  const [max, setMax] = useState(""); const [all, setAll] = useState(false);
  const load = () => fetch("/api/smart", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => { if (j) { setD(j); setMax(String(j.discounts?.max ?? "")); } }).catch(() => null);
  useEffect(() => { void load(); }, []);
  if (!d) return <div className="es-shimmer h-48 rounded-[24px]" />;
  const behind = d.pace.filter(p => p.behind);
  async function saveMax() {
    const r = await fetch("/api/smart", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ max_discount_pct: Number(max) }) });
    const j = await r.json().catch(() => null); if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { toast("تم حفظ الحد", "success"); void load(); }
  }
  const tabs: Array<[Tab, string, number]> = [
    ["pace", "سرعة الأهداف", behind.length], ["reorder", "طلب قريب", d.reorder.length],
    ...(d.discounts ? [["discounts", "خصومات زائدة", d.discounts.lines.length] as [Tab, string, number]] : []),
  ];
  const list = <T,>(rows: T[]) => all ? rows : rows.slice(0, CAP);
  const hasTargets = d.pace.some(p => p.target > 0 || p.mtd > 0);
  const rows = tab === "pace" ? behind.length : tab === "reorder" ? d.reorder.length : d.discounts?.lines.length || 0;
  return <section className="es-card es-card-in" aria-labelledby="smart-h">
    <div id="smart-h"><Head className="mb-3" title={<span className="inline-flex items-center gap-2"><Icon name="sparkle" size={18} className="text-[var(--accent-text)]" />ذكاء المبيعات</span>} /></div>
    <div className="es-tabs mb-3 overflow-x-auto">{tabs.map(([t, l, n]) => <button key={t} type="button" onClick={() => { setTab(t); setAll(false); }} aria-pressed={tab === t}
      className={`es-tabpill shrink-0 !h-9 !px-3.5 !text-[13px] ${tab === t ? "" : "!bg-[var(--surface-2)]"}`}>
      {l}{n > 0 && <span className={`mr-1.5 rounded-full px-1.5 text-[10px] ${tab === t ? "bg-[var(--surface)]/40" : TONE.bad}`}>{n}</span>}</button>)}</div>
    <div className="overflow-hidden rounded-2xl bg-[var(--surface-2)]">
      {tab === "pace" && <ul className="divide-y divide-[var(--border)]">{list(behind).map(p => { const c = PACE_COLOR[paceStatus(p.pct)];
        return <li key={p.rep_id} className="px-4 py-3"><div className="flex flex-wrap items-baseline justify-between gap-2 text-sm"><b className="font-semibold text-[var(--ink)]">{p.name}</b>
          <span className="text-[12px] text-[var(--muted)]">{num(p.mtd)} من {p.target ? num(p.target) : "—"} · متوقع <b style={{ color: c }}>{num(p.projected)}{p.pct !== null ? ` (${p.pct}%)` : ""}</b></span></div>
          <div className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="absolute inset-y-0 right-0 rounded-full opacity-30" style={{ width: `${Math.min(100, p.target ? p.projected / p.target * 100 : 0)}%`, background: c }} />
            <div className="absolute inset-y-0 right-0 rounded-full transition-all duration-1000" style={{ width: `${Math.min(100, p.target ? p.mtd / p.target * 100 : 0)}%`, background: c }} /></div>
          <div className="mt-1 text-[11px] font-medium text-[var(--danger)]">متأخر عن الهدف. {d.reorder.length ? "توجد عيادات اقترب موعد طلبها في «طلب قريب»" : "يحتاج متابعة"}</div></li>; })}
        {!behind.length && <li className="p-6 text-center text-sm text-[var(--muted)]">{hasTargets ? "جميع المناديب يسيرون بوتيرة تحقق أهدافهم" : "لا توجد أهداف شهرية للمناديب"}</li>}
        <li className="px-4 py-2 text-[10.5px] text-[var(--muted)]">يوم العمل {d.pace[0]?.day || 0} من {d.pace[0]?.days || 22}. المتوقع = المحقق ÷ أيام العمل الماضية × أيام العمل في الشهر</li></ul>}
      {tab === "reorder" && <ul className="divide-y divide-[var(--border)]">{list(d.reorder).map(r => <li key={r.clinic_id} className="flex items-center gap-3 px-4 py-3">
        <span className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium ${r.days_to < 0 ? TONE.bad : TONE.ok}`}>{r.days_to < 0 ? `متأخر ${-r.days_to}` : r.days_to === 0 ? "اليوم" : `بعد ${r.days_to}`} يوم</span>
        <div className="min-w-0 flex-1"><b className="block truncate text-sm font-semibold text-[var(--ink)]">{r.clinic_name}</b><span className="block truncate text-[11px] text-[var(--muted)]">كل {r.usual_gap} يوم · متوسط {num(r.monthly_avg)} ر.س/شهر{r.branches?.length ? ` · ${r.branches.length} فروع` : ""}{r.top.length ? ` · ${r.top.join("، ")}` : ""}</span></div>
        {r.doctors[0] && <Link href={`/doctors/${r.doctors[0].id}`} className="shrink-0 text-xs font-semibold text-[var(--accent-text)]">الطبيب</Link>}</li>)}
        {!d.reorder.length && <li className="p-6 text-center text-sm text-[var(--muted)]">لا توجد عيادات اقترب موعد طلبها هذا الأسبوع</li>}</ul>}
      {tab === "discounts" && d.discounts && <div>
        <div className="flex flex-wrap items-center gap-2 bg-[var(--surface-3)] px-4 py-2.5 text-xs text-[var(--ink-soft)]"><span>أقصى خصم مسموح</span><input value={max} onChange={e => setMax(e.target.value.replace(/[^\d.]/g, ""))} className="w-16 rounded-lg bg-[var(--field)] px-2 py-1 text-center text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent-strong)]" dir="ltr" />%
          {Number(max) !== d.discounts.max && <button type="button" onClick={() => void saveMax()} className="rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-ink)]">حفظ</button>}
          <span className="mr-auto text-[var(--muted)]">آخر 60 يوم · فُقد {num(d.discounts.lost)} ر.س في خصومات فوق الحد</span></div>
        <ul className="divide-y divide-[var(--border)]">{list(d.discounts.lines).map((l, i) => <li key={`${l.invoice_id}-${i}`} className="flex items-center gap-3 px-4 py-2.5">
          <span className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium ${TONE.warn}`}>{l.discount_pct >= 99.5 ? "مجاني" : `${l.discount_pct}%`}</span>
          <div className="min-w-0 flex-1"><b className="block truncate text-sm font-semibold text-[var(--ink)]" dir="auto">{l.item}</b><span className="block truncate text-[11px] text-[var(--muted)]">{l.customer} · فاتورة {l.invoice_no} · {dm(l.date)}{l.reps ? ` · ${l.reps}` : ""}</span></div>
          <span className="shrink-0 text-xs font-semibold text-[var(--danger)]">−{num(l.lost)}</span></li>)}
          {!d.discounts.lines.length && <li className="p-6 text-center text-sm text-[var(--muted)]">لا توجد خصومات فوق {d.discounts.max}%</li>}</ul></div>}
      {rows > CAP && <button type="button" onClick={() => setAll(!all)} className="w-full py-2.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{all ? "أقل" : `عرض الكل (${rows})`}</button>}
    </div>
  </section>;
}
