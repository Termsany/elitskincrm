"use client";
import { Icon } from "@/components/Icon";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { PART_AR, PARTS, type Part } from "@/lib/rep-score-core";
import type { RepScores } from "@/lib/rep-score";
import { riyadhToday, sar } from "@/lib/fmt";
import { Shimmer, TONE } from "@/components/ui";

type Row = RepScores["rows"][number];
const shiftM = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-15T12:00:00Z`));
const tone = (s: number | null) => s === null ? "!text-[var(--muted)]" : s >= 80 ? "!text-[var(--accent-text)]" : s >= 60 ? "!text-[var(--warn)]" : "!text-[var(--danger)]";
const bar = (v: number | null) => v === null ? "var(--surface-3)" : v >= 0.8 ? "var(--accent-strong)" : v >= 0.6 ? "var(--warn)" : "var(--danger)";

/** What each part is made of, in numbers. */
function detail(k: Part, r: Row["raw"]) {
  switch (k) {
    case "plan": return r.planned ? `${r.planDone} من ${r.planned} زيارة منفذة من الخطة` : "لا توجد خطة لهذا الشهر";
    case "coverage": return r.required ? `${r.covered} من ${Math.round(r.required)} زيارة مطلوبة${r.aRequired ? ` · A ${r.aCovered}/${Math.round(r.aRequired)}` : ""}` : "لا يوجد أطباء في المنطقة";
    case "sales": return r.expected ? `${sar(r.mtd)} من ${sar(r.expected)} المتوقع حتى اليوم` : "لا يوجد هدف لهذا الشهر";
    case "quality": return r.completed ? `${r.productive} من ${r.completed} زيارة لها نتيجة` : "لا توجد زيارات";
    case "discipline": return `${r.cancelled} إلغاء من ${r.total} · ${r.idleDays} يوم دون عمل من ${r.workDays}`;
  }
}
const TIP: Record<Part, string> = { plan: "نفّذ زيارات الخطة في أسبوعها", coverage: "زُر «الأطباء المستحقين» في خطتي — فئة A أولًا", sales: "ركّز على العيادات التي حان موعد طلبها", quality: "سجّل نتيجة كل زيارة: عرض، عينة، طلب أو متابعة", discipline: "قلل الإلغاء وسجّل الوقت المكتبي" };

function Parts({ r }: { r: Row }) {
  return <div className="space-y-3.5">{PARTS.map(k => { const v = r.parts[k]; return <div key={k}>
    <div className="flex items-center justify-between text-[12.5px]"><span className="font-medium text-[var(--ink)]">{PART_AR[k]}</span><b className={`font-semibold tabular-nums ${tone(v === null ? null : v * 100)}`}>{v === null ? "—" : `${Math.round(v * 100)}%`}</b></div>
    <div className="es-track mt-1.5"><i style={{ width: `${v === null ? 0 : v * 100}%`, background: bar(v) }} /></div>
    <div className="mt-1 text-[11.5px] text-[var(--muted)]">{detail(k, r.raw)}</div></div>; })}</div>;
}
function Trend({ r }: { r: Row }) {
  if (r.score === null || r.prev === null) return null;
  const d = r.score - r.prev;
  return <span className="es-delta" data-tone={d > 0 ? "up" : d < 0 ? "down" : "flat"}><b>{d > 0 ? "+" : d < 0 ? "−" : ""}{Math.abs(d)}</b> عن الشهر الماضي</span>;
}

/** «تقييمي»: the rep's monthly score and the part that would lift it most (the admin ranks the team in Reports → المناديب). */
export default function ScoreBoard() {
  const toast = useToast();
  const [month, setMonth] = useState(""); const [s, setS] = useState<RepScores | null>(null);
  const load = useCallback(() => {
    fetch(`/api/plans/score${month ? `?month=${month}` : ""}`).then(r => r.ok ? r.json() : null).then((j: RepScores | null) => { if (!j) { toast("تعذر تحميل التقييم", "error"); return; } setS(j); }).catch(() => toast("تعذر تحميل التقييم", "error"));
  }, [month, toast]);
  useEffect(() => { load(); }, [load]);

  if (!s) return <Shimmer h="h-28" />;
  const r = s.rows[0];
  return <section className="es-card es-card-in">
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="es-card-title flex-1">التقييم السابق</h1>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(shiftM(s.month, -1))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
        <span className="min-w-[5.5rem] text-center text-[12.5px] text-[var(--ink-soft)]">{mName(s.month)}</span>
        <button type="button" aria-label="الشهر التالي" disabled={s.month >= riyadhToday().slice(0, 7)} onClick={() => setMonth(shiftM(s.month, 1))} className="es-iconbtn disabled:opacity-30"><Icon name="chevron-left" size={18} /></button>
      </div>
      <a href={`/reports/monthly?month=${s.month}`} className="es-btn-soft !min-h-10">التقرير الشهري</a>
    </div>
    {!r ? <p className="py-8 text-center text-sm text-[var(--muted)]">لا توجد بيانات لهذا الشهر</p> : <div className="mt-5 grid gap-6 md:grid-cols-[200px_1fr]">
      <div className="flex flex-col items-center justify-center gap-1 text-center">
        <div className="flex items-baseline"><span className={`es-num es-num-xl ${tone(r.score)}`}>{r.score ?? "—"}</span><span className="es-unit">من 100</span></div>
        <Trend r={r} />
        {r.lift && <div className={`mt-3 rounded-2xl p-3 text-[12.5px] leading-5 ${TONE.warn}`}>{PART_AR[r.lift]} يمكن أن يرفع تقييمك {r.liftPts} درجة: {TIP[r.lift]}</div>}
      </div>
      <Parts r={r} />
    </div>}
  </section>;
}
