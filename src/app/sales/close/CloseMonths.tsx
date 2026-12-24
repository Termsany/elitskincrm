"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";
import { AREA, Empty, Note, OVERLAY, Pill, SHEET, Shimmer } from "@/components/ui";

type Hist = { version: number; closed_at: string; closed_by: string | null; total: number; reopened_at: string | null; reopened_by: string | null; reopen_reason: string | null };
type Row = { month: string; state: "open" | "closed"; version: number | null; closed_at: string | null; closed_by: string | null; cutoff: string | null;
  closed_total: number | null; live_total: number; drift: number | null; company_target: number | null; history: Hist[] };
const money = (n: number) => `${new Intl.NumberFormat("en-US").format(Math.round(n))} ر.س`;
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

export default function CloseMonths({ owner }: { owner: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null); const [failed, setFailed] = useState(false); const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{ kind: "close" | "reopen"; row: Row } | null>(null); const [reason, setReason] = useState(""); const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { setFailed(false); const r = await api<{ months: Row[] }>("/api/admin/period-close"); if (r.ok) setRows(r.data.months); else setFailed(true); }, []);
  useEffect(() => { void load(); }, [load]);
  async function go() {
    if (!ask) return;
    setBusy(true);
    const r = await api<{ version: number; has_report?: boolean }>("/api/admin/period-close", { body: { action: ask.kind, month: ask.row.month, reason } });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(ask.kind === "close" ? `أُقفل ${mName(ask.row.month)} · الإصدار ${r.data.version}${r.data.has_report === false ? " (بلا تقرير تنفيذي)" : ""}` : `أُعيد فتح ${mName(ask.row.month)}`, "success");
    setAsk(null); setReason(""); void load();
  }
  if (failed) return <Empty title="تعذر تحميل الشهور"><button type="button" onClick={() => void load()} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!rows) return <Shimmer n={4} />;
  return <div className="space-y-2.5">
    {!owner && <Note>الإقفال وإعادة الفتح للمالك. تظهر لك حالة كل شهر وإجمالي مبيعاته فقط.</Note>}
    {rows.map(r => <section key={r.month} className="es-card es-card-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2"><b className="text-[14.5px] font-semibold text-[var(--ink)]">{mName(r.month)}</b>{r.state === "closed" ? <Pill tone="ok">{`مقفل · الإصدار ${r.version}`}</Pill> : <Pill tone="warn">{r.history.length ? "أُعيد فتحه" : "مفتوح"}</Pill>}</div>
          <div className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">
            {r.state === "closed" ? <>المبيعات عند الإقفال <b className="tabular-nums text-[var(--ink)]">{money(r.closed_total ?? 0)}</b>{(r.company_target ?? 0) > 0 && <> من هدف <span className="tabular-nums">{money(r.company_target!)}</span></>} · أقفله {r.closed_by ?? "—"} <span dir="ltr" className="tabular-nums">{r.closed_at}</span></>
              : <>المبيعات الآن <b className="tabular-nums text-[var(--ink)]">{money(r.live_total)}</b> · أرقام أولية حتى الإقفال</>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.history.length > 0 && <button type="button" onClick={() => setOpen(open === r.month ? null : r.month)} aria-expanded={open === r.month} className="es-btn-soft">الإصدارات ({r.history.length})</button>}
          {owner && r.state === "closed" && <a href={`/api/admin/reports/executive/pdf?month=${r.month}&version=${r.version}`} className="es-btn-soft">التقرير النهائي</a>}
          {owner && (r.state === "closed" ? <button type="button" onClick={() => { setReason(""); setAsk({ kind: "reopen", row: r }); }} className="es-btn-soft">إعادة فتح</button>
            : <button type="button" onClick={() => setAsk({ kind: "close", row: r })} className="es-btn-accent">إقفال الشهر</button>)}
        </div>
      </div>
      {r.state === "closed" && r.drift !== null && Math.abs(r.drift) >= 1 && <Note tone="warn" className="mt-2">مبيعات الشهر في دفترة الآن <span className="tabular-nums">{money(r.live_total)}</span>، أي {r.drift > 0 ? "أكثر" : "أقل"} من الإقفال بـ <b className="tabular-nums">{money(Math.abs(r.drift))}</b> (فاتورة أو إشعار دائن أو إسناد تغيّر بعد الإقفال). الرقم المقفل لم يتغير؛ أعد الفتح ثم أقفل لاعتماد الرقم الجديد في إصدار جديد.</Note>}
      {open === r.month && <ul className="mt-2 divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-2)] px-3.5">{r.history.map(h => <li key={h.version} className="py-2 text-[12.5px] leading-6">
        <div className="flex flex-wrap items-center justify-between gap-2"><b className="font-semibold text-[var(--ink)]">الإصدار {h.version}</b><span className="tabular-nums text-[var(--ink)]">{money(h.total)}</span></div>
        <div className="text-[var(--muted)]">أقفله {h.closed_by ?? "—"} <span dir="ltr" className="tabular-nums">{h.closed_at}</span>{h.reopened_at && <> · أعاد فتحه {h.reopened_by ?? "—"} <span dir="ltr" className="tabular-nums">{h.reopened_at}</span>: <span dir="auto">{h.reopen_reason}</span></>}
          {owner && <> · <a className="text-[var(--accent-text)] underline-offset-2 hover:underline" href={`/api/admin/reports/executive/pdf?month=${r.month}&version=${h.version}`}>تقرير هذا الإصدار</a></>}</div>
      </li>)}</ul>}
    </section>)}
    {ask && <div className={OVERLAY} role="dialog" aria-modal="true" aria-label={ask.kind === "close" ? "إقفال الشهر" : "إعادة فتح الشهر"} onClick={() => !busy && setAsk(null)}>
      <div className={SHEET} onClick={e => e.stopPropagation()}>
        <h2 className="text-[16px] font-semibold text-[var(--ink)]">{ask.kind === "close" ? "إقفال" : "إعادة فتح"} {mName(ask.row.month)}</h2>
        {ask.kind === "close" ? <div className="mt-2 space-y-2 text-[13px] leading-7 text-[var(--ink-soft)]">
          <p>تُحفظ مبيعات الشهر الآن (<b className="tabular-nums text-[var(--ink)]">{money(ask.row.live_total)}</b>) وأهدافه وتقريره التنفيذي في إصدار {(ask.row.history[0]?.version ?? 0) + 1}.</p>
          <p>بعد الإقفال لا يتغير هدف هذا الشهر: توزيع الشهور والعيادات يُرفض له، وتعديل الهدف السنوي لا يحرّكه. ما يتغير في دفترة بعد الإقفال يظهر فرقًا هنا ولا يغيّر الرقم المقفل.</p>
        </div> : <div className="mt-2 text-[13px] leading-7 text-[var(--ink-soft)]">
          <p>يبقى الإصدار {ask.row.version} محفوظًا كما هو، وتعود أهداف الشهر قابلة للتعديل. الإقفال التالي يأخذ رقم إصدار جديد.</p>
          <label className="mt-2 block text-[12.5px] font-medium text-[var(--ink)]">سبب إعادة الفتح <span className="text-[var(--danger)]">*</span>
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={500} className={`${AREA} mt-1`} dir="auto" placeholder="مثال: إشعار دائن سُجّل بعد الإقفال" /></label>
        </div>}
        <div className="mt-4 flex gap-2">
          <button type="button" disabled={busy || (ask.kind === "reopen" && reason.trim().length < 5)} onClick={() => void go()} className="es-btn-accent flex-1">{busy ? "جارٍ التنفيذ…" : ask.kind === "close" ? "تأكيد الإقفال" : "تأكيد إعادة الفتح"}</button>
          <button type="button" disabled={busy} onClick={() => setAsk(null)} className="es-btn-soft">إلغاء</button>
        </div>
      </div>
    </div>}
  </div>;
}
