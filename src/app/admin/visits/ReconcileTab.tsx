"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { AREA, Empty, FIELD, OVERLAY, Pill, SHEET, Shimmer, Stat, type Tone } from "@/components/ui";

/** «المطابقة»: every done visit against the plan item it answers, with the two separate figures above (result completeness, quality). */
type Status = "linked" | "suggest" | "conflict" | "unplanned" | "missed";
type Row = {
  key: string; status: Status; rep: string; doctor: string; clinic: string; city: string;
  visit: { id: string; day: string; hm: string; result: boolean; quality: number | null } | null;
  item: { id: string; day: string; source: "auto" | "manual"; reason: string } | null;
  candidates: Array<{ id: string; day: string; same_day: boolean; rivals: number }>;
};
type Data = { from: string; to: string; rules: number; counts: Record<Status, number>; visits: number; withResult: number; completeness: number | null; quality: number | null; rows: Row[];
  adherence: { planned: number; done: number; before: number; pct: number | null; pct_before: number | null } };
type Opt = { id: string; name: string };

const LABEL: Record<Status, { text: string; tone: Tone }> = {
  linked: { text: "مطابقة", tone: "ok" }, suggest: { text: "اقتراح ربط", tone: "warn" }, conflict: { text: "تعارض", tone: "bad" },
  unplanned: { text: "خارج الخطة", tone: "mute" }, missed: { text: "بند لم يُنفَّذ", tone: "bad" },
};
const ORDER: Status[] = ["conflict", "suggest", "missed", "unplanned", "linked"];
const RANGES: Array<[string, string, number]> = [["7", "آخر 7 أيام", 6], ["30", "آخر 30 يومًا", 29], ["90", "آخر 90 يومًا", 89]];
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export default function ReconcileTab({ reps }: { reps: Opt[] }) {
  const toast = useToast();
  const [range, setRange] = useState("7"); const [repId, setRepId] = useState(""); const [status, setStatus] = useState<Status | "">("");
  const [data, setData] = useState<Data | null>(null); const [failed, setFailed] = useState(false);
  const [act, setAct] = useState<{ row: Row; itemId: string | null } | null>(null); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
    const p = new URLSearchParams({ from: shift(today, -(RANGES.find(r => r[0] === range)?.[2] ?? 6)), to: today });
    if (repId) p.set("repId", repId);
    const j = await fetch(`/api/admin/visits/reconcile?${p}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (j?.rows) setData(j); else setFailed(true);
  }, [range, repId]);
  useEffect(() => { void load(); }, [load]);

  async function submit() {
    if (!act?.row.visit) return;
    setBusy(true);
    const body = act.itemId ? { action: "link", visitId: act.row.visit.id, itemId: act.itemId, reason } : { action: "unlink", visitId: act.row.visit.id, reason };
    const r = await fetch("/api/admin/visits/reconcile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(act.itemId ? "تم ربط الزيارة بالبند" : "تم فك الربط", "success"); setAct(null); setReason(""); void load();
  }

  const rows = data ? data.rows.filter(r => !status || r.status === status).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) : [];
  const open = data ? data.counts.conflict + data.counts.suggest : 0;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="الفترة" value={range} onChange={e => setRange(e.target.value)} className={`${FIELD} !w-auto`}>{RANGES.map(r => <option key={r[0]} value={r[0]}>{r[1]}</option>)}</select>
      <select aria-label="المندوب" value={repId} onChange={e => setRepId(e.target.value)} className={`${FIELD} !w-auto`}><option value="">كل المناديب</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
    </div>
    {failed ? <Empty title="تعذر تحميل المطابقة"><button type="button" onClick={() => void load()} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>
      : !data ? <Shimmer n={3} />
      : <>
        {data.adherence.planned > 0 && <p className="text-[12.5px] leading-6 text-[var(--muted)]">
          الالتزام بالخطة في الفترة: <b className="tabular-nums text-[var(--ink)]">{data.adherence.pct}%</b> ({data.adherence.done} من {data.adherence.planned} بندًا مستحقًا). كل زيارة تُحسب لبند واحد.
          {data.adherence.before !== data.adherence.done && <> بالقاعدة السابقة كانت <span className="tabular-nums">{data.adherence.pct_before}%</span> ({data.adherence.before} بندًا)، والفرق زيارات كانت تُحسب لأكثر من بند أو فُكّ ربطها.</>}
        </p>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="es-card es-card-in"><Stat label="اكتمال النتيجة" value={data.completeness === null ? "—" : `${data.completeness}%`} sub={`${data.withResult} من ${data.visits} زيارة لها نتيجة`} /></div>
          <div className="es-card es-card-in"><Stat label="جودة الزيارة" value={data.quality === null ? "—" : `${data.quality}/100`} sub={`متوسط الزيارات · قواعد التقييم نسخة ${data.rules}`} /></div>
          <div className="es-card es-card-in"><Stat label="زيارات مطابقة لبند" value={data.counts.linked} sub={`${data.counts.unplanned} خارج الخطة`} /></div>
          <div className="es-card es-card-in"><Stat label="تحتاج إلى قرار" value={open} tone={open ? "warn" : undefined} sub={`${data.counts.missed} بند لم يُنفَّذ`} /></div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="حالة المطابقة">
          <button type="button" aria-pressed={!status} onClick={() => setStatus("")} className="es-tabpill">الكل</button>
          {ORDER.map(s => <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className="es-tabpill">{LABEL[s].text} <span className="tabular-nums text-[var(--muted)]">{data.counts[s]}</span></button>)}
        </div>
        {!rows.length ? <Empty title="لا توجد صفوف بهذه الحالة في هذه الفترة" />
          : <ul className="grid gap-2 lg:grid-cols-2">{rows.slice(0, 200).map(r => <li key={r.key} className="es-card es-card-in">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><div className="truncate text-[14px] font-semibold text-[var(--ink)]">{r.doctor}</div><div className="truncate text-[12px] text-[var(--muted)]">{[r.clinic, r.city, r.rep].filter(Boolean).join(" · ")}</div></div>
              <Pill tone={LABEL[r.status].tone}>{LABEL[r.status].text}</Pill>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-[12.5px]">
              <div><dt className="text-[11px] text-[var(--muted)]">الزيارة</dt><dd className="text-[var(--ink)]">{r.visit ? <>{day(r.visit.day)} <span className="tabular-nums">{r.visit.hm}</span>{r.visit.quality !== null && <span className="tabular-nums text-[var(--muted)]"> · {r.visit.quality}/100</span>}{!r.visit.result && <span className="text-[var(--warn)]"> · بدون نتيجة</span>}</> : "لا توجد زيارة"}</dd></div>
              <div><dt className="text-[11px] text-[var(--muted)]">بند الخطة</dt><dd className="text-[var(--ink)]">{r.item ? <>{day(r.item.day)}{r.status === "linked" && <span className="text-[var(--muted)]"> · {r.item.source === "auto" ? "ربط تلقائي" : "ربط يدوي"}</span>}</> : r.candidates.length ? `${r.candidates.length} بند مرشح` : "لا يوجد بند"}</dd></div>
            </dl>
            {r.status === "linked" && r.item?.reason && <p className="mt-1.5 text-[11.5px] text-[var(--muted)]">السبب: {r.item.reason}</p>}
            {r.status === "conflict" && <p className="mt-1.5 text-[11.5px] text-[var(--muted)]">{r.candidates.length > 1 ? "أكثر من بند يصلح لهذه الزيارة." : "زيارة أخرى تصلح للبند نفسه."} اختر البند الصحيح.</p>}
            {r.visit && <div className="mt-2.5 flex flex-wrap gap-2">
              {r.status === "linked" ? <button type="button" onClick={() => { setAct({ row: r, itemId: null }); setReason(""); }} className="es-btn-soft !min-h-11">فك الربط</button>
                : r.candidates.map(c => <button key={c.id} type="button" onClick={() => { setAct({ row: r, itemId: c.id }); setReason(""); }} className="es-btn-soft !min-h-11">ربط ببند {day(c.day)}</button>)}
            </div>}
          </li>)}</ul>}
        {rows.length > 200 && <p className="text-[12px] text-[var(--muted)]">يُعرض أول 200 صف من {rows.length}. ضيّق الفترة أو اختر مندوبًا.</p>}
      </>}
    {act && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label={act.itemId ? "ربط الزيارة ببند" : "فك الربط"} onClick={e => { if (e.target === e.currentTarget && !busy) setAct(null); }}>
      <div className={`${SHEET} sm:max-w-md`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">{act.itemId ? "ربط الزيارة ببند الخطة" : "فك ربط الزيارة"}</h3>
        <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">{act.row.doctor} · {act.row.rep}{act.row.visit ? ` · زيارة ${day(act.row.visit.day)}` : ""}{act.itemId ? ` · بند ${day(act.row.candidates.find(c => c.id === act.itemId)?.day || act.row.visit!.day)}` : ""}. يُحفظ السبب واسمك في السجل.</p>
        <label className="mt-3 block text-[12px] text-[var(--muted)]">السبب
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={300} className={`${AREA} mt-1`} /></label>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => void submit()} disabled={busy || reason.trim().length < 3} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : act.itemId ? "ربط" : "فك الربط"}</button>
          <button type="button" onClick={() => setAct(null)} disabled={busy} className="es-btn-soft">إلغاء</button>
        </div>
      </div>
    </div>}
  </div>;
}
