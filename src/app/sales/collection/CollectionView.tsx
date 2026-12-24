"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { AREA, Empty, FIELD, Note, OVERLAY, Pill, SHEET, Shimmer } from "@/components/ui";
import { BUCKET_AR, BUCKETS, needsPromise, RESULT_AR, RESULTS, type Result } from "@/lib/rep-collection-core";
import type { ClientRow, RepCollection } from "@/lib/rep-collection";

const money = (n: number) => `${new Intl.NumberFormat("en-US").format(Math.round(n))} ر.س`;
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", year: "numeric", timeZone: d.length > 10 ? "Asia/Riyadh" : "UTC" }).format(new Date(d.length > 10 ? d : `${d}T00:00:00Z`));

export default function CollectionView({ rep, reps }: { rep: boolean; reps: { id: string; name: string }[] }) {
  const toast = useToast();
  const [who, setWho] = useState(reps[0]?.id ?? ""); const [d, setD] = useState<RepCollection | null>(null); const [failed, setFailed] = useState(false);
  const [ask, setAsk] = useState<ClientRow | null>(null); const [open, setOpen] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>("promised"); const [date, setDate] = useState(""); const [amount, setAmount] = useState(""); const [note, setNote] = useState("");
  const load = useCallback(async () => {
    if (!rep && !who) return;
    setFailed(false); setD(null);
    const r = await api<RepCollection>(`/api/my/collection${rep ? "" : `?rep=${who}`}`);
    if (r.ok) setD(r.data); else setFailed(true);
  }, [rep, who]);
  useEffect(() => { void load(); }, [load]);
  const start = (c: ClientRow) => { setResult("promised"); setDate(""); setAmount(""); setNote(""); setAsk(c); };
  async function save() {
    if (!ask) return;
    setBusy(true);
    const r = await api("/api/my/collection", { body: { client_id: ask.client_id, result, promise_date: date, amount: Number(amount), note } });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("سُجّلت المتابعة", "success"); setAsk(null); void load();
  }
  const promise = needsPromise(result), ready = promise ? !!date && Number(amount) > 0 : result === "no_answer" || note.trim().length >= 3;
  return <div className="space-y-3">
    {!rep && (reps.length ? <label className="block max-w-xs text-[12px] text-[var(--muted)]">المندوب<select value={who} onChange={e => setWho(e.target.value)} className={`${FIELD} mt-1`}>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label> : <Empty title="لا يوجد مناديب نشطون" />)}
    {failed ? <Empty title="تعذر تحميل التحصيل"><button type="button" onClick={() => void load()} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>
      : !d ? (rep || who ? <Shimmer h="h-40" /> : null)
      : !d.clients.length ? <Empty title="لا توجد فواتير مفتوحة" />
      : <>
        <section className="es-card es-card-in">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <div><div className="text-[12px] text-[var(--muted)]">المفتوح</div><div className="es-num es-num-md tabular-nums">{money(d.total)}</div></div>
            <div><div className="text-[12px] text-[var(--muted)]">منه متأخر</div><div className={`es-num es-num-md tabular-nums ${d.overdue > 0 ? "text-[var(--danger)]" : ""}`}>{money(d.overdue)}</div></div>
            {d.broken > 0 && <Pill tone="bad">{`${d.broken} وعد فات موعده`}</Pill>}
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{BUCKETS.map(b => <li key={b} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">
            <div className="text-[11.5px] text-[var(--muted)]">{BUCKET_AR[b]}</div><div className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-[var(--ink)]">{money(d.buckets[b])}</div>
          </li>)}</ul>
          <p className="mt-2 text-[11.5px] leading-6 text-[var(--muted)]">الأعمار من تاريخ الاستحقاق في دفترة، والفاتورة بلا مدة سداد تُستحق في تاريخها. المبالغ نصيب منتجات المندوب من كل فاتورة، شاملة الضريبة.</p>
        </section>
        <ul className="grid gap-3 lg:grid-cols-2">{d.clients.map(c => <li key={c.client_id} className="es-card es-card-in">
          <div className="flex flex-wrap items-center gap-2">
            <h3 dir="auto" className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-[var(--ink)]">{c.name}</h3>
            {c.promise ? <Pill tone={c.promise.broken ? "bad" : "ok"}>{c.promise.broken ? "وعد فات موعده" : `وعد ${day(c.promise.date)}`}</Pill> : c.overdue > 0 && !c.followups.length ? <Pill tone="warn">بلا متابعة</Pill> : null}
          </div>
          <div className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">المفتوح <b className="tabular-nums text-[var(--ink)]">{money(c.unpaid)}</b>{c.overdue > 0 && <> · متأخر <b className="tabular-nums text-[var(--danger)]">{money(c.overdue)}</b> · أقدمه {c.oldest_late} يومًا</>}</div>
          {c.followups[0] && <p className="mt-1 text-[12.5px] leading-6 text-[var(--ink-soft)]">آخر متابعة {day(c.followups[0].at)}: {RESULT_AR[c.followups[0].result]}{c.followups[0].amount ? ` · ${money(c.followups[0].amount)}` : ""}{c.followups[0].note ? <> · <span dir="auto">{c.followups[0].note}</span></> : null}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {rep && <button type="button" onClick={() => start(c)} className="es-btn-accent !min-h-11">تسجيل متابعة</button>}
            <button type="button" aria-expanded={open === c.client_id} onClick={() => setOpen(open === c.client_id ? null : c.client_id)} className="es-btn-soft !min-h-11">الفواتير ({c.invoices.length})</button>
          </div>
          {open === c.client_id && <>
            <ul className="mt-2 divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-2)] px-3.5">{c.invoices.map(i => <li key={i.no} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-[12.5px]">
              <span className="text-[var(--ink)]">فاتورة <span dir="ltr" className="tabular-nums">{i.no}</span> · {day(i.date)}</span>
              <span className="text-[var(--muted)]">{i.late > 0 ? `متأخرة ${i.late} يومًا` : "لم يحلّ موعدها"}</span><b className="tabular-nums font-semibold text-[var(--ink)]">{money(i.unpaid)}</b>
            </li>)}</ul>
            {c.followups.length > 1 && <ul className="mt-2 space-y-1 text-[12px] leading-6 text-[var(--muted)]">{c.followups.slice(1).map(f => <li key={f.id}>{day(f.at)}: {RESULT_AR[f.result]}{f.promise_date ? ` · ${day(f.promise_date)}` : ""}{f.amount ? ` · ${money(f.amount)}` : ""}{f.note ? <> · <span dir="auto">{f.note}</span></> : null}</li>)}</ul>}
          </>}
        </li>)}</ul>
      </>}
    {ask && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="تسجيل متابعة تحصيل" onClick={e => { if (e.target === e.currentTarget && !busy) setAsk(null); }}>
      <div className={`${SHEET} sm:max-w-md`}>
        <h3 dir="auto" className="text-[16px] font-semibold text-[var(--ink)]">متابعة {ask.name}</h3>
        <p className="mt-1 text-[12.5px] text-[var(--muted)]">المستحق لك عنده <b className="tabular-nums text-[var(--ink)]">{money(ask.unpaid)}</b></p>
        <div className="mt-3 flex flex-wrap gap-1.5">{RESULTS.map(k => <button key={k} type="button" aria-pressed={result === k} onClick={() => setResult(k)} className={`min-h-11 rounded-full px-3.5 text-[13px] font-medium ${result === k ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)]"}`}>{RESULT_AR[k]}</button>)}</div>
        {promise && <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="block text-[12px] text-[var(--muted)]">تاريخ السداد الموعود<input type="date" value={date} min={d?.today} onChange={e => setDate(e.target.value)} className={`${FIELD} mt-1`} /></label>
          <label className="block text-[12px] text-[var(--muted)]">المبلغ الموعود (ر.س)<input type="number" inputMode="decimal" min={1} max={ask.unpaid} value={amount} onChange={e => setAmount(e.target.value)} className={`${FIELD} mt-1`} dir="ltr" /></label>
        </div>}
        <label className="mt-3 block text-[12px] text-[var(--muted)]">ملاحظة{promise || result === "no_answer" ? " (اختيارية)" : ""}<textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={500} className={`${AREA} mt-1`} dir="auto" /></label>
        {result === "paid" && <Note className="mt-2">يُسجَّل ما أفاد به العميل. الرصيد لا يتغير إلا بعد تسجيل السداد في دفترة.</Note>}
        <div className="mt-4 flex gap-2"><button type="button" disabled={busy || !ready} onClick={() => void save()} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ المتابعة"}</button><button type="button" onClick={() => setAsk(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}
  </div>;
}
