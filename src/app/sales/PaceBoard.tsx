"use client";
import { sar, short } from "@/lib/fmt";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import type { PaceOut, PaceRep } from "@/lib/sales-pace";
import { paceStatus } from "@/lib/pace-rules";
import { ACCENT_SM, Head, INK, Note, Pill, SOFT_SM, Shimmer, Stat, type Tone } from "@/components/office/kit";

const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
const STATE: Record<PaceRep["status"], { tone: Tone; label: string; dot: string }> = {
  good: { tone: "ok", label: "سيحقق", dot: "bg-[var(--accent-strong)]" },
  warn: { tone: "warn", label: "في خطر", dot: "bg-[var(--warn)]" },
  bad: { tone: "bad", label: "لن يحقق", dot: "bg-[var(--danger)]" },
  none: { tone: "mute", label: "لا يوجد هدف", dot: "bg-[var(--surface-3)]" },
};
const ink = (tone: Tone) => INK[tone];

/** Sparkline: cumulative actual (solid) vs target line (dashed). */
function Spark({ r }: { r: PaceRep }) {
  const w = 220, h = 48, pad = 4;
  const vals = r.daily.map(d => d.v), cum: number[] = []; let s = 0; for (const v of vals) { s += v; cum.push(s); }
  const max = Math.max(r.target, s, 1);
  const x = (i: number) => pad + (w - pad * 2) * (i / Math.max(1, r.daily.length - 1));
  const y = (v: number) => h - pad - (h - pad * 2) * (v / max);
  const line = cum.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full" aria-hidden="true"><line x1={pad} x2={w - pad} y1={y(r.target)} y2={y(r.target)} stroke="var(--bar)" strokeWidth="1" strokeDasharray="3 3" />
    <line x1={pad} x2={w - pad} y1={y(r.expected_today)} y2={y(r.expected_today)} stroke="var(--warn)" strokeWidth="1" strokeDasharray="2 2" opacity="0.5" />
    <path d={line} stroke="var(--accent-strong)" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Bar({ v, t, exp }: { v: number; t: number; exp?: number }) {
  const w = t ? Math.min(100, v / t * 100) : 0, mark = t && exp ? Math.min(100, exp / t * 100) : null;
  return <div className="relative"><div className="es-track"><i className="transition-all duration-700" style={{ width: `${w}%`, ...(v >= (exp || 0) ? {} : { background: "var(--warn)" }) }} /></div>
    {mark !== null && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-[var(--ink-soft)]" style={{ right: `${100 - mark}%` }} />}
  </div>;
}

/** Daily sales tracker: team strip, rep cards ranked by risk, day-by-day grid, gap sources, actions. */
export default function PaceBoard() {
  const toast = useToast();
  const [p, setP] = useState<PaceOut | null>(null);
  const [open, setOpen] = useState<string>("");
  const [busy, setBusy] = useState("");
  const load = useCallback(() => { fetch("/api/admin/sales/pace").then(r => r.ok ? r.json() : null).then(j => j && setP(j)).catch(() => toast("تعذر تحميل المتابعة", "error")); }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!p) return <Shimmer n={1} h="h-40" />;
  const t = p.team, tt = STATE[t.target ? paceStatus(t.pct) : "none"];

  async function sendPlan(r: PaceRep) {
    setBusy(r.rep_id);
    const srcs = r.sources.map(s => `${s.label}: ${sar(s.value)}${s.n ? ` (${s.n})` : ""}`).join(" · ");
    const msg = `📊 متابعة ${mName(p!.month)}: مبيعاتك ${sar(r.actual)} من ${sar(r.target)} (${r.pct}%). المطلوب ${sar(r.required_per_day)} يوميًا × ${r.days_left} يوم متبقٍ${srcs ? " · " + srcs : ""}`;
    const res = await fetch("/api/admin/sales/pace-notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rep_id: r.rep_id, message: msg }) }).catch(() => null);
    setBusy("");
    if (!res?.ok) { toast("تعذر الإرسال", "error"); return; }
    toast(`أُرسلت الخطة إلى ${r.name}`, "success");
  }

  return <div className="space-y-4">
    {/* team strip */}
    <section className="es-card es-hero">
      <Head title={`متابعة ${mName(p.month)}`} as="h3" sub={`${p.days_passed} يوم عمل مضى · ${p.days_left} متبقٍ`}><Pill tone={tt.tone}>{tt.label}</Pill></Head>
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-5">
        <Stat size="fit" label="الهدف" value={sar(t.target)} />
        <Stat size="fit" label="المبيع حتى اليوم" value={sar(t.actual)} tone={t.actual >= t.expected_today ? "ok" : "warn"} sub={`المطلوب ${sar(t.expected_today)}`} />
        <Stat size="fit" label="متوقع آخر الشهر" value={sar(t.projected)} tone={t.projected >= t.target ? "ok" : "bad"} sub={`الفرق ${sar(t.gap)}`} />
        <Stat size="fit" label="المطلوب يوميًا" value={sar(t.required_per_day)} />
        <div className="col-span-2 md:col-span-1"><Stat size="fit" label="النسبة" value={t.pct ?? "—"} unit="%" tone={tt.tone} /><div className="mt-2"><Bar v={t.actual} t={t.target} exp={t.expected_today} /></div></div>
      </div>
    </section>

    {/* rep cards */}
    <div className="grid gap-3 lg:grid-cols-2">{p.reps.map(r => { const T = STATE[r.status]; const isOpen = open === r.rep_id; return (
      <section key={r.rep_id} className="es-card">
        <button type="button" onClick={() => setOpen(isOpen ? "" : r.rep_id)} aria-expanded={isOpen} className="flex w-full items-start justify-between gap-3 text-right">
          <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${T.dot}`} /><b className="truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{r.name}</b><Pill tone={T.tone}>{T.label}</Pill></div>
            <div className="mt-1 text-[12px] tabular-nums text-[var(--muted)]">{sar(r.actual)} من {sar(r.target)} · {r.pct ?? "—"}% · متوقع {sar(r.projected)}</div>
            <div className="mt-2"><Bar v={r.actual} t={r.target} exp={r.expected_today} /></div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
              <span>المطلوب <b className="font-medium text-[var(--ink)]">{sar(r.required_per_day)}</b> يوميًا × {r.days_left} يوم</span>
              <span>متوسطه <b className="font-medium text-[var(--ink)]">{sar(r.daily_avg)}</b></span>
              {r.last_sale_day ? <span>آخر بيع {dm(r.last_sale_day)}{r.idle_days > 0 ? ` · ${r.idle_days} يوم بلا مبيعات` : ""}</span> : <span className="font-medium text-[var(--danger)]">لم يبع هذا الشهر</span>}
            </div>
          </div>
          <div className="w-24 shrink-0 sm:w-28"><Spark r={r} /></div>
        </button>
        {isOpen && <div className="es-fade mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          {r.sources.length > 0 && <div><div className="mb-2 text-[12px] font-medium text-[var(--ink)]">يمكن سد الفرق من ({sar(r.sources_total)})</div>
            <ul className="space-y-1.5">{r.sources.map(s => <li key={s.kind} className="flex items-baseline justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--ink)]"><span>{s.label}{s.n ? <span className="text-[var(--muted)]"> · {s.n}</span> : null}</span><b className="font-medium tabular-nums">{sar(s.value)}</b></li>)}</ul>
            <Note tone={r.sources_total >= r.gap ? "ok" : "warn"} className="mt-2 !py-2 !text-[12px]">{r.sources_total >= r.gap ? `المتاح ${sar(r.sources_total)} يغطي فرق ${sar(r.gap)}` : `المتاح ${sar(r.sources_total)} لا يكفي لسد فرق ${sar(r.gap)}، ويلزم عملاء جدد`}</Note>
          </div>}
          {r.byProduct.length > 0 && <div><div className="mb-2 text-[12px] font-medium text-[var(--ink)]">الأصناف</div>
            <div className="grid gap-1.5">{r.byProduct.slice(0, 6).map(p => <div key={p.name} className="flex items-center gap-2 text-[12.5px]"><span className="min-w-0 flex-1 truncate text-[var(--ink-soft)]" dir="auto">{p.name}</span><b className={`font-medium tabular-nums ${p.target && p.actual >= p.target ? ink("ok") : "text-[var(--ink)]"}`}>{short(p.actual)}{p.target ? ` / ${short(p.target)}` : ""}</b></div>)}</div>
          </div>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => void sendPlan(r)} className={ACCENT_SM}><Icon name="send" size={15} />أرسل له خطته</button>
            <Link href={`/admin/reps/${r.rep_id}`} className={SOFT_SM}>ملف المندوب</Link>
          </div>
        </div>}
      </section>
    ); })}</div>

    {/* day-by-day grid */}
    <section className="es-card">
      <Head title="يوم بيوم" as="h3" className="mb-3" />
      <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[640px] text-[11px] text-[var(--ink)]">
        <thead><tr><th className="sticky right-0 bg-[var(--surface)] p-1.5 text-right font-medium text-[var(--muted)]">المندوب</th>
          {p.reps[0]?.daily.map(d => <th key={d.day} className={`rounded-lg p-1 font-medium tabular-nums ${d.day === p.today ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : d.work ? "text-[var(--muted)]" : "text-[var(--bar)]"}`}>{Number(d.day.slice(8, 10))}</th>)}
          <th className="sticky left-0 bg-[var(--surface)] p-1.5 text-center font-medium text-[var(--muted)]">المجموع</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{p.reps.map(r => { const max = Math.max(...r.daily.map(d => d.v), 1); return <tr key={r.rep_id}>
          <td className="sticky right-0 bg-[var(--surface)] p-1.5 text-right font-medium" dir="auto">{r.name}</td>
          {r.daily.map(d => { const k = Math.round(30 + 65 * (d.v / max)); return <td key={d.day} title={`${dm(d.day)}: ${sar(d.v)}${d.leave ? " · إجازة" : ""}`} className={`p-0.5 text-center ${!d.work ? "bg-[var(--surface-2)]" : d.leave ? "bg-[color-mix(in_oklab,var(--warn)_12%,var(--surface))]" : ""}`}>
            {d.v > 0 ? <span className={`inline-block min-w-7 rounded-md px-1 py-0.5 font-medium tabular-nums ${k > 60 ? "text-[var(--accent-ink)]" : "text-[var(--ink)]"}`} style={{ background: `color-mix(in oklab, var(--accent) ${k}%, var(--surface))` }}>{short(d.v)}</span> : d.day <= p.today && d.work && !d.leave ? <span className="text-[var(--muted)]">—</span> : ""}
          </td>; })}
          <td className="sticky left-0 bg-[var(--surface)] p-1.5 text-center font-semibold tabular-nums">{short(r.actual)}</td>
        </tr>; })}
        <tr className="bg-[var(--surface-2)]"><td className="sticky right-0 bg-[var(--surface-2)] p-1.5 text-right font-medium">الفريق</td>
          {t.daily.map((v, i) => <td key={i} className="p-1 text-center tabular-nums">{v > 0 ? short(v) : ""}</td>)}
          <td className="sticky left-0 bg-[var(--surface-2)] p-1.5 text-center font-semibold tabular-nums">{short(t.actual)}</td>
        </tr></tbody>
      </table></div>
    </section>
  </div>;
}
