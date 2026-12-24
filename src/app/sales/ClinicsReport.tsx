"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Empty, FIELD, Shimmer } from "@/components/ui";
import { addMonth, Bar, mName, money } from "./sales-ui";

type Clinic = {
  clinic_id: string; clinic_name: string; target: number; total_sales: number; total_units_sold: number; total_samples: number; unpaid: number; overdue: number;
  sales_by_rep: Array<{ rep: string; product: string; sales: number; units: number }>; samples_by_rep: Array<{ rep: string; product: string; units: number }>;
};
type Data = { month: string; clinics: Clinic[]; totals: { sales: number; target: number; samples: number; unpaid: number; overdue: number }; receivables: boolean };

function Mini({ l, v, tone }: { l: string; v: string; tone?: string }) {
  return <div className="es-card !p-3"><div className="text-[11px] text-[var(--muted)]">{l}</div><div className={`mt-1 text-[16px] font-semibold tabular-nums ${tone || "text-[var(--ink)]"}`}>{v}</div></div>;
}

/** Clinics report: per clinic this month's target (the reps' split), Daftra sales, samples and — for the owner — open balance. */
/** A clinic's units per product: different products are never added into one number. */
function unitsByProduct(c: { total_units_sold: number; sales_by_rep: Array<{ product: string; units: number }> }) {
  const m = new Map<string, number>();
  for (const x of c.sales_by_rep) m.set(x.product, (m.get(x.product) ?? 0) + x.units);
  const by = [...m].filter(([, u]) => u !== 0);
  return by.length > 1 ? by.map(([name, u]) => `${name} ${u}`).join(" · ") : `${c.total_units_sold} وحدة`;
}

export default function ClinicsReport({ today }: { today: string }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { setD(null); void api<Data>(`/api/admin/sales/clinics-report?month=${month}`).then(r => { if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error); }); }, [month]);
  const rows = d?.clinics.filter(c => !q.trim() || c.clinic_name.toLowerCase().includes(q.trim().toLowerCase())) || [];
  return <div className="space-y-3">
    <div className="flex items-center justify-center gap-1.5">
      <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(addMonth(month, -1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">›</button>
      <b className="min-w-[7rem] text-center text-[13.5px] font-semibold text-[var(--ink)]">{mName(month)}</b>
      <button type="button" aria-label="الشهر التالي" onClick={() => setMonth(addMonth(month, 1))} className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-2)]">‹</button>
    </div>
    {err ? <Empty icon="alert" title={err} /> : !d ? <Shimmer n={2} h="h-24" /> : <>
      <div className={`grid grid-cols-2 gap-2 ${d.receivables ? "lg:grid-cols-5" : "lg:grid-cols-3"}`}>
        <Mini l="هدف العيادات" v={money(d.totals.target)} />
        <Mini l="المبيعات" v={money(d.totals.sales)} />
        <Mini l="عينات موزّعة" v={`${d.totals.samples.toLocaleString("en-US")} وحدة`} />
        {d.receivables && <><Mini l="رصيد مستحق" v={money(d.totals.unpaid)} tone={d.totals.unpaid > 0 ? "text-[var(--warn)]" : undefined} /><Mini l="متأخر" v={money(d.totals.overdue)} tone={d.totals.overdue > 0 ? "text-[var(--danger)]" : undefined} /></>}
      </div>
      <section className="es-card !p-4">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث عن عيادة" aria-label="ابحث عن عيادة" className={`${FIELD} mb-3`} />
        {!rows.length ? <Empty icon="clinic" title="لا توجد عيادات" /> : <div className="space-y-1.5">{rows.map(c => { const on = open === c.clinic_id, pct = c.target ? Math.round(c.total_sales / c.target * 100) : null; return <div key={c.clinic_id} className="rounded-2xl bg-[var(--surface-2)]">
          <button type="button" onClick={() => setOpen(on ? null : c.clinic_id)} aria-expanded={on} className="w-full p-3 text-right">
            <div className="flex items-center justify-between gap-2"><b className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{c.clinic_name}</b><span className="shrink-0 text-[12.5px] tabular-nums text-[var(--ink)]">{money(c.total_sales)}{c.target ? <span className="text-[var(--muted)]"> / {money(c.target)}</span> : null}</span></div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-[var(--muted)]"><span dir="auto">{unitsByProduct(c)}</span><span>عينات {c.total_samples}</span>{c.unpaid > 0 && <span className="text-[var(--warn)]">مستحق {money(c.unpaid)}</span>}{c.overdue > 0 && <span className="text-[var(--danger)]">متأخر {money(c.overdue)}</span>}</div>
            {c.target > 0 && <div className="mt-1.5"><Bar pct={pct} /></div>}
          </button>
          {on && <div className="es-fade grid gap-3 border-t border-[var(--border)] p-3 text-[12px] lg:grid-cols-2">
            <div><div className="mb-1 font-medium text-[var(--muted)]">المبيعات حسب المندوب</div>{c.sales_by_rep.length ? c.sales_by_rep.map((s, i) => <div key={i} className="flex justify-between gap-2 py-0.5"><span className="truncate"><b className="font-medium">{s.rep}</b> · {s.product}</span><span className="tabular-nums">{money(s.sales)} · {s.units} وحدة</span></div>) : <span className="text-[var(--muted)]">لا توجد مبيعات</span>}</div>
            <div><div className="mb-1 font-medium text-[var(--muted)]">العينات</div>{c.samples_by_rep.length ? c.samples_by_rep.map((s, i) => <div key={i} className="flex justify-between gap-2 py-0.5"><span className="truncate"><b className="font-medium">{s.rep}</b> · {s.product}</span><span className="tabular-nums">{s.units} وحدة</span></div>) : <span className="text-[var(--muted)]">لا توجد عينات</span>}</div>
          </div>}
        </div>; })}</div>}
      </section>
    </>}
  </div>;
}
