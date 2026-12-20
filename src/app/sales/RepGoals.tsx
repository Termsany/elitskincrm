"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { Note, Shimmer, TONE, FIELD_SM, ACCENT_SM, INK } from "@/components/ui";
import Sheet, { btnGhost, btnPrimary } from "@/components/Sheet";
import { addMonths } from "@/lib/targets-core";
import type { RepMonthChange, RepMonthGoal } from "@/lib/targets";
import { mName, money, toneOf } from "./sales-ui";

type Data = { month: string; today: string; days_left: number; reps: RepMonthGoal[]; can_edit: boolean };
type Preview = { rep_id: string; name: string; month: string; amount: number; changes: RepMonthChange[] };

/**
 * «أهداف المناديب»: each rep's month target in money (the sum of his products), the Daftra sales so far, % of the target
 * and the daily need for the working days left (Sun–Thu). The owner types a new month target; a small window shows how it
 * splits over the rep's products, and whether an annual target has to grow, before anything is saved.
 */
export default function RepGoals({ today }: { today: string }) {
  const toast = useToast();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const r = await api<Data>(`/api/sales?view=rep-goals&month=${month}`);
    if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error);
  }, [month]);
  useEffect(() => { setD(null); setDraft({}); void load(); }, [load]);

  async function preview(g: RepMonthGoal) {
    setBusy(g.rep_id);
    const r = await api<Preview>("/api/sales", { body: { action: "rep-month", rep_id: g.rep_id, month, amount: Number(draft[g.rep_id]), dry: true } });
    setBusy("");
    if (r.ok) setAsk(r.data); else toast(r.error, "error");
  }
  async function save() {
    if (!ask) return;
    setBusy("save");
    const r = await api("/api/sales", { body: { action: "rep-month", rep_id: ask.rep_id, month: ask.month, amount: ask.amount } });
    setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(`حُفظ هدف ${ask.name}: ${money(ask.amount)}`, "success");
    setDraft(x => { const n = { ...x }; delete n[ask.rep_id]; return n; });
    setAsk(null); void load();
  }

  const th = "whitespace-nowrap px-3 py-2.5 text-right text-[12px] font-medium text-[var(--muted)]", td = "px-3 py-3 align-middle";
  return <section className="es-card !p-4 sm:!p-5" aria-labelledby="rep-goals-h">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="rep-goals-h" className="es-card-title">أهداف المناديب الشهرية</h2>
        <div className="mt-0.5 text-[12.5px] text-[var(--muted)]">بقيمة الفواتير قبل الضريبة{d && d.month === today.slice(0, 7) ? ` · يتبقى ${d.days_left} يوم عمل (الأحد–الخميس)` : ""}</div>
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(addMonths(month, -1))} className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--surface-2)]">›</button>
        <b className="min-w-[7rem] text-center text-[14px] font-semibold text-[var(--ink)]">{mName(month)}</b>
        <button type="button" aria-label="الشهر التالي" onClick={() => setMonth(addMonths(month, 1))} className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--surface-2)]">‹</button>
      </div>
    </div>
    <div className={`mt-3 flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-[13px] ${TONE.warn}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
      <span>المبيعات الفعلية تُقرأ من دفترة فقط، ولا يغيّر البرنامج شيئًا فيها. كل بيع لمنتج يُحسب للمندوب المسؤول عنه في أي عيادة.</span>
    </div>
    {err && <Note tone="bad" className="mt-3">{err}</Note>}
    {!d ? <Shimmer n={2} h="h-14" className="mt-3" /> : !d.reps.length ? <div className="mt-3 text-[13px] text-[var(--muted)]">لا يوجد مناديب نشطون.</div> :
      <div className="mt-3 overflow-x-auto rounded-2xl bg-[var(--surface-2)]">
        <table className="w-full min-w-[760px] text-[13.5px]">
          <thead><tr className="border-b border-[var(--border)]">
            <th scope="col" className={th}>المندوب</th><th scope="col" className={th}>المنتجات</th><th scope="col" className={th}>الهدف الحالي</th>
            {d.can_edit && <th scope="col" className={th}>الهدف الجديد</th>}
            <th scope="col" className={th}>الفعلي من دفترة</th><th scope="col" className={th}>المطلوب يوميًا</th>
          </tr></thead>
          <tbody>{d.reps.map(g => {
            const v = draft[g.rep_id] ?? "", n = Number(v) || 0, dirty = n > 0 && Math.round(n) !== Math.round(g.target);
            return <tr key={g.rep_id} className="border-b border-[var(--border)] last:border-0">
              <th scope="row" className={`${td} text-right font-semibold text-[var(--ink)]`}>{g.name}{g.unpriced.length > 0 && <div className="text-[11.5px] font-normal text-[var(--warn)]">بلا سعر في دفترة: {g.unpriced.join("، ")} — هدفه بالوحدات غير محسوب في المبلغ</div>}</th>
              <td className={td}>{g.products.length ? <span className="flex flex-wrap gap-1.5">{g.products.map(p => <span key={p.id} className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--ink-soft)]" dir="auto"><i className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}</span>)}</span>
                : <span className="text-[12.5px] text-[var(--warn)]">بلا منتج — يُحدد في «الربط»</span>}</td>
              <td className={`${td} tabular-nums ${dirty ? "text-[var(--muted)] line-through" : "font-medium text-[var(--ink)]"}`}>{g.target ? money(g.target) : <span className="text-[var(--muted)]">لا هدف</span>}</td>
              {d.can_edit && <td className={td}><div className="flex items-center gap-2">
                <input inputMode="numeric" value={v} disabled={!g.products.length} onChange={e => setDraft(x => ({ ...x, [g.rep_id]: e.target.value.replace(/[^\d]/g, "") }))}
                  onKeyDown={e => { if (e.key === "Enter" && dirty) void preview(g); }} placeholder={g.target ? String(Math.round(g.target)) : "الهدف"} aria-label={`الهدف الجديد لـ ${g.name} بالريال`} className={`${FIELD_SM} w-28 text-center tabular-nums`} />
                <button type="button" disabled={!dirty || !!busy} onClick={() => void preview(g)} className={ACCENT_SM}>{busy === g.rep_id ? "…" : "حفظ"}</button>
              </div></td>}
              <td className={`${td} tabular-nums`}><b className="font-semibold text-[var(--ink)]">{money(g.sales)}</b>{g.pct !== null && <span className={`mr-1.5 text-[12.5px] font-semibold ${INK[toneOf(g.pct)]}`}>({g.pct}%)</span>}</td>
              <td className={`${td} tabular-nums font-semibold text-[var(--ink)]`}>{!g.target ? "—" : g.sales >= g.target ? <span className={INK.ok}>تحقق الهدف</span> : g.days_left ? money(g.per_day) : <span className="text-[var(--muted)]">انتهى الشهر</span>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    {d?.can_edit === false && <div className="mt-2 text-[12px] text-[var(--muted)]">عرض فقط — الأهداف يحددها المالك.</div>}
    {ask && <Sheet title={`هدف ${ask.name} · ${mName(ask.month)}`} onClose={() => setAsk(null)} footer={<>
      <button type="button" disabled={busy === "save" || ask.changes.some(c => c.clinics_over.length > 0)} onClick={() => void save()} className={`${btnPrimary} flex-1`}>{busy === "save" ? "جارٍ الحفظ…" : `حفظ ${money(ask.amount)}`}</button>
      <button type="button" onClick={() => setAsk(null)} className={btnGhost}>إلغاء</button></>}>
      <p className="text-[13.5px] leading-6 text-[var(--ink-soft)]">{ask.changes.length > 1 ? "يتوزع الهدف على منتجاته بنسب الشهر الحالي:" : "يُحفظ هدفًا لمنتجه:"}</p>
      <ul className="mt-2 divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-2)] px-3.5">{ask.changes.map(c => <li key={c.product_id} className="py-2.5 text-[13.5px]">
        <div className="flex items-center justify-between gap-2"><span className="font-medium text-[var(--ink)]" dir="auto">{c.name}</span>
          <span className="tabular-nums"><span className="text-[var(--muted)] line-through">{money(c.before)}</span> ← <b className="font-semibold text-[var(--ink)]">{money(c.after)}</b></span></div>
        {c.clinics_over.length > 0 && <div className="mt-1 text-[12.5px] text-[var(--danger)]">لن يُحفظ: توزيع العيادات يتجاوز الهدف الجديد في {c.clinics_over.map(o => `${mName(o.month)} (${o.split.toLocaleString("en-US")} مقابل ${o.limit.toLocaleString("en-US")})`).join("، ")}. عدّل توزيع العيادات أولًا.</div>}
        {c.annual_before !== c.annual_after && <div className="mt-1 text-[12.5px] text-[var(--warn)]">{c.annual_before === null ? `لا يوجد هدف سنوي؛ يُنشأ بـ ${money(c.annual_after)}` : `الهدف السنوي يزيد من ${money(c.annual_before)} إلى ${money(c.annual_after)} ليتسع للشهر`}</div>}
      </li>)}</ul>
      <p className="mt-3 text-[12.5px] text-[var(--muted)]">أهداف الشهور السابقة تبقى كما هي. يظهر الهدف الجديد في كارت «المبيعات مقابل الهدف» في الرئيسية.</p>
    </Sheet>}
  </section>;
}
