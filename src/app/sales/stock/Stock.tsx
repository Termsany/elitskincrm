"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Empty, Note, Pill, Shimmer, Stat, type Tone } from "@/components/ui";
import { LOW_COVER_DAYS, STOCK_AR, type StockState } from "@/lib/stock-core";

type Row = { id: string; name: string; code: string; product: string | null; balance: number | null; low: number | null; sold30: number; sold90: number; state: StockState; cover: number | null };
type Data = { at: string | null; rows: Row[]; counts: Record<"out" | "low" | "ok" | "idle" | "unknown", number>; known: boolean };
const num = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n);
const TONE: Record<StockState, Tone> = { out: "bad", low: "warn", ok: "ok", idle: "mute", none: "mute", unknown: "mute" };
const stamp = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(d));
type Show = "attention" | "all";

export default function Stock() {
  const [d, setD] = useState<Data | null>(null); const [failed, setFailed] = useState(false); const [show, setShow] = useState<Show>("attention");
  const load = useCallback(() => { setFailed(false); fetch("/api/stock", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: Data | null) => { if (j?.rows) setD(j); else setFailed(true); }).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  const rows = useMemo(() => !d ? [] : show === "all" ? d.rows.filter(r => r.state !== "none") : d.rows.filter(r => r.state === "out" || r.state === "low"), [d, show]);
  if (failed) return <Empty title="تعذر تحميل المخزون"><button type="button" onClick={load} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer n={3} />;
  if (!d.rows.length) return <Empty title="لا توجد أصناف">تظهر الأصناف هنا بعد أول مزامنة مع دفترة.</Empty>;
  return <div className="space-y-3">
    {!d.known && <Note tone="warn">لم يصل رصيد المخزون من دفترة بعد. يظهر الرصيد بعد المزامنة التالية إذا كان تتبع المخزون مفعّلًا للأصناف في دفترة.</Note>}
    <section className="es-card es-card-in grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat label="نفد" value={String(d.counts.out)} sub="لا رصيد، وبيع خلال 90 يومًا" />
      <Stat label="يقارب النفاد" value={String(d.counts.low)} sub={`يكفي أقل من ${LOW_COVER_DAYS} يومًا`} />
      <Stat label="متوفر" value={String(d.counts.ok)} sub=" " />
      <Stat label="راكد" value={String(d.counts.idle)} sub="رصيد دون بيع منذ 90 يومًا" />
    </section>
    <div className="flex flex-wrap items-center gap-2">
      <div className="es-tabs" role="group" aria-label="عرض الأصناف">
        <button type="button" aria-pressed={show === "attention"} onClick={() => setShow("attention")} className="es-tabpill">يحتاج متابعة <span className="tabular-nums text-[var(--muted)]">{d.counts.out + d.counts.low}</span></button>
        <button type="button" aria-pressed={show === "all"} onClick={() => setShow("all")} className="es-tabpill">كل الأصناف</button>
      </div>
      <span className="mr-auto text-[11.5px] text-[var(--muted)]">{d.at ? `الرصيد من دفترة حتى ${stamp(d.at)}` : ""} · للقراءة فقط</span>
    </div>
    {!rows.length ? <Empty title="لا توجد أصناف تحتاج متابعة">كل الأصناف التي تُباع رصيدها يكفي {LOW_COVER_DAYS} يومًا أو أكثر.</Empty>
      : <div className="es-card overflow-x-auto"><table className="w-full min-w-[640px] text-[12.5px]">
        <thead><tr className="text-[var(--muted)]"><th className="p-3 text-right font-medium">الصنف</th><th className="p-3 text-right font-medium">الرصيد</th><th className="p-3 text-right font-medium">بيع 30 يومًا</th><th className="p-3 text-right font-medium">بيع 90 يومًا</th><th className="p-3 text-right font-medium">يكفي</th><th className="p-3 text-right font-medium">الحالة</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{rows.map(r => <tr key={r.id}>
          <td className="p-3"><div className="text-[var(--ink)]" dir="auto">{r.name}</div><div className="text-[11.5px] text-[var(--muted)]">{r.product ? <span dir="auto">{r.product}</span> : "لم يُبع بعد"}{r.code ? <> · <span dir="ltr">{r.code}</span></> : null}</div></td>
          <td className="p-3 tabular-nums text-[var(--ink)]">{r.balance === null ? "—" : num(r.balance)}</td>
          <td className="p-3 tabular-nums">{num(r.sold30)}</td><td className="p-3 tabular-nums">{num(r.sold90)}</td>
          <td className="p-3 tabular-nums">{r.cover === null ? "—" : `${num(r.cover)} يومًا`}</td>
          <td className="p-3"><Pill tone={TONE[r.state]}>{STOCK_AR[r.state]}</Pill></td></tr>)}</tbody>
      </table></div>}
    <p className="text-[11.5px] leading-6 text-[var(--muted)]">«يكفي» = الرصيد ÷ متوسط البيع اليومي في آخر 30 يومًا (بعد المرتجعات). لا يُحسب لصنف لم يُبع في هذه المدة.</p>
  </div>;
}
