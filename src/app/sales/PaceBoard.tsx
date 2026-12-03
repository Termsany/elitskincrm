"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import type { PaceOut, PaceRep } from "@/lib/sales-pace";

const money = (n: number) => `${Math.round(n || 0).toLocaleString("en-US")} ر.س`;
const short = (n: number) => Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(2)}م` : Math.abs(n) >= 1e3 ? `${Math.round(n / 1e3)}ك` : String(Math.round(n || 0));
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
const TONE: Record<PaceRep["status"], { bg: string; txt: string; label: string; dot: string }> = {
  good: { bg: "bg-emerald-50 ring-emerald-200", txt: "text-emerald-700", label: "🟢 سيحقق", dot: "bg-emerald-500" },
  warn: { bg: "bg-amber-50 ring-amber-200", txt: "text-amber-700", label: "🟡 في خطر", dot: "bg-amber-500" },
  bad: { bg: "bg-red-50 ring-red-200", txt: "text-red-700", label: "🔴 لن يحقق", dot: "bg-red-500" },
  none: { bg: "bg-slate-50 ring-slate-200", txt: "text-slate-600", label: "لا يوجد هدف", dot: "bg-slate-300" },
};

/** Sparkline: cumulative actual (solid) vs target line (dashed). */
function Spark({ r }: { r: PaceRep }) {
  const w = 220, h = 48, pad = 4;
  const vals = r.daily.map(d => d.v), cum: number[] = []; let s = 0; for (const v of vals) { s += v; cum.push(s); }
  const max = Math.max(r.target, s, 1);
  const x = (i: number) => pad + (w - pad * 2) * (i / Math.max(1, r.daily.length - 1));
  const y = (v: number) => h - pad - (h - pad * 2) * (v / max);
  const line = cum.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full"><line x1={pad} x2={w - pad} y1={y(r.target)} y2={y(r.target)} stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />
    <line x1={pad} x2={w - pad} y1={y(r.expected_today)} y2={y(r.expected_today)} stroke="#e99608" strokeWidth="1" strokeDasharray="2 2" opacity="0.5" />
    <path d={line} stroke="#0d9488" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Bar({ v, t, exp }: { v: number; t: number; exp?: number }) {
  const w = t ? Math.min(100, v / t * 100) : 0, mark = t && exp ? Math.min(100, exp / t * 100) : null;
  return <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--bg)]">
    <div className={`h-full rounded-full transition-all duration-700 ${v >= (exp || 0) ? "bg-teal-500" : "bg-amber-500"}`} style={{ width: `${w}%` }} />
    {mark !== null && <span className="absolute inset-y-0 w-0.5 bg-[var(--navy)]" style={{ right: `${100 - mark}%` }} />}
  </div>;
}

type Props = { ask: (q: string) => void };

/** Daily sales tracker: team strip, rep cards ranked by risk, day-by-day grid, gap sources, actions. */
export default function PaceBoard({ ask }: Props) {
  const toast = useToast();
  const [p, setP] = useState<PaceOut | null>(null);
  const [open, setOpen] = useState<string>("");
  const [busy, setBusy] = useState("");
  const load = useCallback(() => { fetch("/api/admin/sales/pace").then(r => r.ok ? r.json() : null).then(j => j && setP(j)).catch(() => toast("تعذر تحميل المتابعة", "error")); }, [toast]);
  useEffect(() => { load(); }, [load]);
  const grid = useMemo(() => p?.reps.map(r => r.daily.map(d => d.v)) || [], [p]);
  if (!p) return <div className="es-shimmer h-40 rounded-[22px]" />;
  const t = p.team, tt = t.target ? (t.pct! >= 95 ? "good" : t.pct! >= 85 ? "warn" : "bad") : "none" as const;

  async function sendPlan(r: PaceRep) {
    setBusy(r.rep_id);
    const srcs = r.sources.map(s => `${s.label}: ${money(s.value)}${s.n ? ` (${s.n})` : ""}`).join(" · ");
    const msg = `📊 متابعة ${mName(p!.month)}: مبيعاتك ${money(r.actual)} من ${money(r.target)} (${r.pct}%). المطلوب ${money(r.required_per_day)} يوميًا × ${r.days_left} يوم متبقٍ${srcs ? " · " + srcs : ""}`;
    const res = await fetch("/api/admin/sales/pace-notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rep_id: r.rep_id, message: msg }) }).catch(() => null);
    setBusy("");
    if (!res?.ok) { toast("تعذر الإرسال", "error"); return; }
    toast(`أُرسل إلى ${r.name} ✓`, "success");
  }

  return <div className="space-y-4">
    {/* team strip */}
    <section className={`rounded-[22px] border p-4 shadow-sm ring-1 ${TONE[tt].bg}`}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="text-base font-extrabold text-[var(--navy)]">متابعة {mName(p.month)}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${TONE[tt].txt}`}>{TONE[tt].label}</span>
        <span className="mr-auto text-[11.5px] text-[var(--muted)]">{p.days_passed} يوم عمل مضى · {p.days_left} متبقٍ</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
        <div><div className="text-[11px] text-[var(--muted)]">الهدف</div><div className="text-xl font-extrabold text-[var(--navy)]">{money(t.target)}</div></div>
        <div><div className="text-[11px] text-[var(--muted)]">المبيع حتى اليوم</div><div className={`text-xl font-extrabold ${t.actual >= t.expected_today ? "text-emerald-700" : "text-amber-700"}`}>{money(t.actual)}</div><div className="text-[10.5px] text-[var(--muted)]">المطلوب {money(t.expected_today)}</div></div>
        <div><div className="text-[11px] text-[var(--muted)]">متوقع آخر الشهر</div><div className={`text-xl font-extrabold ${t.projected >= t.target ? "text-emerald-700" : "text-red-700"}`}>{money(t.projected)}</div><div className="text-[10.5px] text-[var(--muted)]">فرق {money(t.gap)}</div></div>
        <div><div className="text-[11px] text-[var(--muted)]">المطلوب يوميًا</div><div className="text-xl font-extrabold text-[var(--navy)]">{money(t.required_per_day)}</div></div>
        <div><div className="text-[11px] text-[var(--muted)]">النسبة</div><div className={`text-xl font-extrabold ${TONE[tt].txt}`}>{t.pct ?? "—"}%</div><div className="mt-1"><Bar v={t.actual} t={t.target} exp={t.expected_today} /></div></div>
      </div>
      <button type="button" onClick={() => ask(`راجع متابعة ${mName(p.month)}: من سيحقق هدف الشهر ومن لن يحققه، والإجراءات العاجلة لكل مندوب.`)} className="mt-3 rounded-xl bg-[var(--navy)] px-4 py-2 text-xs font-bold text-white">✨ اسأل المستشار</button>
    </section>

    {/* rep cards */}
    <div className="grid gap-3 lg:grid-cols-2">{p.reps.map(r => { const T = TONE[r.status]; const isOpen = open === r.rep_id; return (
      <section key={r.rep_id} className={`rounded-[22px] border bg-white p-4 shadow-sm ring-1 ${T.bg}`}>
        <button type="button" onClick={() => setOpen(isOpen ? "" : r.rep_id)} className="flex w-full items-start justify-between gap-3 text-right">
          <div className="min-w-0"><div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${T.dot}`} /><b className="truncate text-[15px] text-[var(--navy)]" dir="auto">{r.name}</b><span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${T.txt}`}>{T.label}</span></div>
            <div className="mt-1 text-[11.5px] text-[var(--muted)]">{money(r.actual)} من {money(r.target)} · {r.pct ?? "—"}% · متوقع {money(r.projected)}</div>
            <div className="mt-1.5"><Bar v={r.actual} t={r.target} exp={r.expected_today} /></div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--muted)]">
              <span>المطلوب <b className="text-[var(--navy)]">{money(r.required_per_day)}</b> يوميًا × {r.days_left} يوم</span>
              <span>متوسطه <b className="text-[var(--navy)]">{money(r.daily_avg)}</b></span>
              {r.last_sale_day ? <span>آخر بيع {dm(r.last_sale_day)}{r.idle_days > 0 ? ` · ${r.idle_days} يوم بلا مبيعات` : ""}</span> : <span className="font-bold text-red-600">لم يبع هذا الشهر</span>}
            </div>
          </div>
          <div className="shrink-0 w-28"><Spark r={r} /></div>
        </button>
        {isOpen && <div className="es-pop mt-3 space-y-3 border-t border-[var(--border)] pt-3">
          {r.sources.length > 0 && <div><div className="mb-1.5 text-[11.5px] font-bold text-[var(--navy)]">📦 يمكن سد الفرق من ({money(r.sources_total)}):</div>
            <ul className="space-y-1.5">{r.sources.map(s => <li key={s.kind} className="flex items-baseline justify-between gap-2 rounded-xl bg-white px-3 py-2 text-[12.5px]"><span>{s.label}{s.n ? <span className="text-[var(--muted)]"> · {s.n}</span> : null}</span><b className="text-[var(--navy)]">{money(s.value)}</b></li>)}</ul>
            <div className={`mt-2 rounded-xl px-3 py-2 text-[12px] font-bold ${r.sources_total >= r.gap ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{r.sources_total >= r.gap ? `✓ المتاح ${money(r.sources_total)} يغطي فرق ${money(r.gap)}` : `المتاح ${money(r.sources_total)} لا يكفي لسد فرق ${money(r.gap)} — يلزم عملاء جدد`}</div>
          </div>}
          {r.byProduct.length > 0 && <div><div className="mb-1.5 text-[11.5px] font-bold text-[var(--navy)]">الأصناف</div>
            <div className="grid gap-1.5">{r.byProduct.slice(0, 6).map(p => <div key={p.name} className="flex items-center gap-2 text-[12px]"><span className="min-w-0 flex-1 truncate" dir="auto">{p.name}</span><b className={p.target && p.actual >= p.target ? "text-emerald-700" : "text-[var(--navy)]"}>{short(p.actual)}{p.target ? ` / ${short(p.target)}` : ""}</b></div>)}</div>
          </div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => void sendPlan(r)} className="rounded-xl bg-[var(--navy)] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">📨 أرسل له خطته</button>
            <Link href={`/admin/reports?view=reps&repId=${r.rep_id}`} className="rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[var(--navy)] ring-1 ring-[var(--border)]">📊 تقرير المندوب</Link>
            <button type="button" onClick={() => ask(`لماذا ${r.name} متأخر عن هدفه (${r.pct}%)، وما أفضل خطة لليوم؟`)} className="rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-800">✨ اسأل عنه</button>
          </div>
        </div>}
      </section>
    ); })}</div>

    {/* day-by-day grid */}
    <section className="rounded-[22px] border border-[var(--border)] bg-white p-3 shadow-sm">
      <h3 className="mb-2 px-1 text-base font-extrabold text-[var(--navy)]">يوم بيوم</h3>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-[11px]">
        <thead><tr><th className="sticky right-0 bg-white p-1.5 text-right font-bold text-[var(--muted)]">المندوب</th>
          {p.reps[0]?.daily.map(d => <th key={d.day} className={`p-1 font-bold ${d.day === p.today ? "bg-[var(--sky-light)] text-[var(--navy)]" : d.work ? "text-[var(--muted)]" : "text-slate-300"}`}>{Number(d.day.slice(8, 10))}</th>)}
          <th className="sticky left-0 bg-white p-1.5 text-center font-bold text-[var(--navy)]">المجموع</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{p.reps.map((r, i) => { const max = Math.max(...r.daily.map(d => d.v), 1); return <tr key={r.rep_id}>
          <td className="sticky right-0 bg-white p-1.5 text-right font-bold" dir="auto">{r.name}</td>
          {r.daily.map(d => <td key={d.day} title={`${dm(d.day)}: ${money(d.v)}${d.leave ? " · إجازة" : ""}`} className={`p-0.5 text-center ${!d.work ? "bg-slate-50 text-slate-300" : d.leave ? "bg-amber-50" : ""}`}>
            {d.v > 0 ? <span className="inline-block min-w-7 rounded px-1 py-0.5 font-bold text-white" style={{ background: `rgba(13,148,136,${0.35 + 0.6 * (d.v / max)})` }}>{short(d.v)}</span> : d.day <= p.today && d.work && !d.leave ? <span className="text-slate-400">—</span> : ""}
          </td>)}
          <td className="sticky left-0 bg-white p-1.5 text-center font-extrabold text-[var(--navy)]">{short(r.actual)}</td>
        </tr>; })}
        <tr className="border-t-2 border-[var(--border)] bg-[var(--bg)]/40"><td className="sticky right-0 bg-[var(--bg)]/40 p-1.5 text-right font-bold">الفريق</td>
          {t.daily.map((v, i) => <td key={i} className="p-1 text-center text-[var(--navy)]">{v > 0 ? short(v) : ""}</td>)}
          <td className="sticky left-0 bg-[var(--bg)]/40 p-1.5 text-center font-black text-[var(--navy)]">{short(t.actual)}</td>
        </tr></tbody>
      </table></div>
    </section>
  </div>;
}
