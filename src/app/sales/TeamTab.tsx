"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { Empty, Note, Pill, Shimmer, SOFT_SM } from "@/components/ui";
import { num } from "@/lib/fmt";
import { Bar, type Both, money, Pair, type Period, PeriodSwitch, periodLabel, periodQuery, toneOf } from "./sales-ui";
import ClinicsReport from "./ClinicsReport";

type Row = {
  rep_id: string; name: string; house: boolean; products: string[]; target: Both; target_to_date: Both; sales: Both; shortfall: number; pct: number | null;
  status: "good" | "warn" | "bad" | "none"; projected: Both | null; projected_pct: number | null;
  split: { complete: boolean; missing: string[]; targeted: boolean };
};
type Team = { today: string; reps: Row[]; total: { target: Both; due: Both; sales: Both }; unassigned: number; former: number; company: number };
/** Several products in one row: units are never added up, so each product gets its own short figure under the row. */
const mixOf = ({ sales: { by: sold }, target_to_date: { by: due } }: Row) => [...new Set([...(due ?? []), ...(sold ?? [])].map(x => x.name))].map(name => {
  const u = (list: Both["by"]) => num(Math.round(list?.find(x => x.name === name)?.units ?? 0));
  return { name, text: sold && due ? `${u(sold)} من ${u(due)} وحدة` : sold ? `${u(sold)} وحدة` : `المطلوب ${u(due)} وحدة` };
});
const STATUS: Record<Row["status"], [string, "ok" | "warn" | "bad" | "mute"]> = { good: ["على المسار", "ok"], warn: ["متأخر قليلًا", "warn"], bad: ["متأخر", "bad"], none: ["بلا هدف", "mute"] };

/** «الفريق»: one row per rep, then the eliteSkin line (no account, so no reminder) — target to date, sales, shortfall, %, split status. Tap a rep to open his view. */
export default function TeamTab({ today, owner, onOpen }: { today: string; owner: boolean; onOpen: (r: { id: string; name: string }) => void }) {
  const toast = useToast();
  const [period, setPeriod] = useState<Period>({ kind: "month", month: today.slice(0, 7) });
  const [d, setD] = useState<Team | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<"reps" | "clinics">("reps");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const r = await api<Team>(`/api/sales?view=team&${periodQuery(period)}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [period]);
  useEffect(() => { void load(); }, [load]);

  async function nudge(r: Row) {
    setBusy(r.rep_id);
    const msg = `📊 ${periodLabel(period)}: مبيعاتك ${money(r.sales.amount)} والمطلوب حتى اليوم ${money(r.target_to_date.amount)} (${r.pct ?? 0}%). النقص ${money(r.shortfall)} — راجع «المتابعة» في صفحة المبيعات.`;
    const res = await api("/api/admin/sales/pace-notify", { body: { rep_id: r.rep_id, message: msg } });
    setBusy("");
    toast(res.ok ? `أُرسل التنبيه إلى ${r.name}` : res.error, res.ok ? "success" : "error");
  }
  const t = d?.total, pct = t && t.due.amount ? Math.round((t.sales.amount ?? 0) / t.due.amount * 100) : null;

  return <div className="space-y-3">
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <div className="flex h-9 rounded-xl bg-[var(--surface-2)] p-0.5 text-[12.5px] font-medium">
        <button type="button" aria-pressed={view === "reps"} onClick={() => setView("reps")} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">المناديب</button>
        <button type="button" aria-pressed={view === "clinics"} onClick={() => setView("clinics")} className="rounded-[10px] px-3 text-[var(--muted)] aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]">تقرير العيادات</button>
      </div>
      {view === "reps" && <PeriodSwitch p={period} set={setPeriod} today={today} />}
    </div>
    {view === "clinics" ? <ClinicsReport today={today} /> : <>
      {err && <Note tone="bad">{err}</Note>}
      {!d ? <Shimmer n={3} h="h-20" /> : <>
        <section className="es-card es-hero !p-4">
          <div className="grid grid-cols-3 gap-3">
            <div><div className="text-[11px] text-[var(--muted)]">المطلوب حتى اليوم</div><Pair v={t!.due} strong /></div>
            <div><div className="text-[11px] text-[var(--muted)]">المبيعات</div><Pair v={t!.sales} strong tone={toneOf(pct)} /></div>
            <div><div className="text-[11px] text-[var(--muted)]">هدف الفترة</div><Pair v={t!.target} /></div>
          </div>
          <div className="mt-3"><Bar pct={pct} /></div>
        </section>
        {d.former > 0 && <p className="text-[12px] leading-6 text-[var(--muted)]">مبيعات الفريق تشمل {money(d.former)} لمناديب سابقين (تبقى منسوبة إليهم ولا تظهر في الصفوف أدناه).</p>}
        {d.unassigned > 0 && <Note tone="warn">مبيعات بلا مندوب {money(d.unassigned)} غير محسوبة في مبيعات الفريق (منتج بلا مسؤول أو صنف غير مربوط — راجع «الربط»). إجمالي مبيعات الشركة في الفترة {money(d.company)}.</Note>}
        {!d.reps.length ? <Empty icon="reps" title="لا يوجد مناديب نشطون" /> : <div className="space-y-2">{d.reps.map(r => { const [sl, st] = STATUS[r.status]; return <div key={r.rep_id} className="es-card !p-0">
          <button type="button" onClick={() => onOpen({ id: r.rep_id, name: r.name })} className="flex w-full items-center gap-3 p-3.5 text-right">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5"><b className="truncate text-[14px] font-semibold text-[var(--ink)]">{r.name}</b>{r.house && <Pill>مبيعات الشركة</Pill>}<Pill tone={st}>{sl}</Pill>
                {r.split.targeted ? (r.split.complete ? <Pill tone="ok">التوزيع مكتمل</Pill> : <Pill tone="warn">التوزيع ناقص</Pill>) : <Pill>بلا هدف سنوي</Pill>}</div>
              <div className="mt-0.5 truncate text-[11px] text-[var(--muted)]" >{r.products.length ? r.products.map((x, k) => <span key={x}>{k ? " · " : ""}<bdi>{x}</bdi></span>) : "لا منتج"}{r.split.missing.length ? <> — ناقص: {r.split.missing.slice(0, 2).map((x, k) => <span key={x}>{k ? "، " : ""}<bdi>{x}</bdi></span>)}</> : null}</div>
              <div className="mt-2"><Bar pct={r.pct} /></div>
            </div>
            <div className="grid shrink-0 grid-cols-2 gap-3 text-[12.5px] sm:grid-cols-4">
              <div className="text-left"><div className="text-[10.5px] text-[var(--muted)]">المبيعات</div><Pair v={r.sales} tone={toneOf(r.pct)} bare={!!r.sales.by} /></div>
              <div className="text-left"><div className="text-[10.5px] text-[var(--muted)]">حتى اليوم</div><Pair v={r.target_to_date} bare={!!r.target_to_date.by} /></div>
              <div className="hidden text-left sm:block"><div className="text-[10.5px] text-[var(--muted)]">النقص</div><b className={`font-semibold tabular-nums ${r.shortfall > 0 ? "text-[var(--danger)]" : "text-[var(--accent-text)]"}`}>{money(r.shortfall)}</b></div>
              <div className="hidden text-left sm:block"><div className="text-[10.5px] text-[var(--muted)]">الإنجاز</div><b className="text-[16px] font-semibold tabular-nums text-[var(--ink)]">{r.pct === null ? "—" : `${r.pct}%`}</b></div>
            </div>
          </button>
          {mixOf(r).length > 0 && <p className="flex flex-wrap gap-x-4 gap-y-1 px-3.5 pb-3 text-[11.5px] tabular-nums text-[var(--muted)]">{mixOf(r).map(x => <span key={x.name}><bdi>{x.name}</bdi>: {x.text}</span>)}</p>}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-3.5 py-2 text-[11.5px] text-[var(--muted)] sm:hidden">
            <span>النقص <b className={`font-semibold tabular-nums ${r.shortfall > 0 ? "text-[var(--danger)]" : "text-[var(--accent-text)]"}`}>{money(r.shortfall)}</b> · {r.pct === null ? "—" : `${r.pct}%`}</span>
            {owner && !r.house && r.shortfall > 0 && <button type="button" disabled={busy === r.rep_id} onClick={() => void nudge(r)} className={SOFT_SM}>نبّهه</button>}
          </div>
          {owner && !r.house && r.shortfall > 0 && <div className="hidden justify-end border-t border-[var(--border)] px-3.5 py-2 sm:flex"><button type="button" disabled={busy === r.rep_id} onClick={() => void nudge(r)} className={SOFT_SM}>أرسل تنبيه المتابعة</button></div>}
        </div>; })}</div>}
      </>}
    </>}
  </div>;
}
