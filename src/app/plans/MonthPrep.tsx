"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { Empty, Note, Pill, Section, Shimmer, Track } from "@/components/ui";
import { api } from "@/lib/api";
import { addDays, num, pct, sar } from "@/lib/fmt";
import type { PrepLine, PrepRep, PrepView } from "@/lib/month-prep";
import { GRACE_DAY, NOTE_MAX, PLAN_STEP, missingText, ofTarget, planSent, sumMoney } from "@/lib/month-prep-core";
import { addMonths, convert, type Basis, type Both } from "@/lib/targets-core";
import { fdate, weekRange } from "./PlanParts";

const monthName = (m: string, year = false) => fdate(`${m}-15`, year ? { month: "long", year: "numeric" } : { month: "long" });
/** Money first; the units alone when the product has no price. */
const both = (b: Both | null) => !b ? "—" : b.amount !== null ? sar(b.amount) : `${num(b.units, 1)} وحدة`;
const money = (t: { amount: number; partial: boolean } | null) => t ? `${sar(t.amount)}${t.partial ? " +" : ""}` : "—";

function MonthNav({ v, go }: { v: PrepView; go: (m: string) => void }) {
  return <div className="flex items-center gap-1.5">
    <button type="button" aria-label="الشهر السابق" onClick={() => go(addMonths(v.month, -1))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
    <span className="min-w-[5.5rem] text-center text-[13px] text-[var(--ink-soft)]">{monthName(v.month, true)}</span>
    <button type="button" aria-label="الشهر التالي" disabled={v.month >= v.latest} onClick={() => go(addMonths(v.month, 1))} className="es-iconbtn disabled:opacity-30"><Icon name="chevron-left" size={18} /></button>
  </div>;
}
function Step({ ok, title, state, children }: { ok: boolean; title: string; state: string; children?: React.ReactNode }) {
  return <div className="flex min-h-14 items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3">
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${ok ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--surface-3)] text-[var(--muted)]"}`}><Icon name={ok ? "check" : "clock"} size={17} /></span>
    <div className="min-w-0 flex-1"><div className="text-[14.5px] font-medium text-[var(--ink)]">{title}</div><div className={`text-[13px] ${ok ? "text-[var(--ink-soft)]" : "text-[var(--warn)]"}`}>{state}</div></div>
    {children}
  </div>;
}

/** «تجهيز الشهر»: the rep writes what he expects to sell and sees his first week's plan; the owner and the manager follow the team. */
export default function MonthPrep({ isAdmin }: { isAdmin: boolean }) {
  const toast = useToast();
  const [month, setMonth] = useState(""); const [v, setV] = useState<PrepView | null>(null); const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const r = await api<PrepView>(`/api/plans/month${month ? `?month=${month}` : ""}`);
    if (r.ok) { setV(r.data); setErr(""); } else setErr(r.error);
  }, [month]);
  useEffect(() => { void load(); }, [load]);
  if (!v) return err ? <Empty icon="warn" title={err}><button type="button" onClick={() => void load()} className="es-btn-soft">إعادة المحاولة</button></Empty> : <Shimmer n={2} h="h-40" />;
  const nav = <MonthNav v={v} go={setMonth} />;
  if (isAdmin) return <Team v={v} nav={nav} reload={load} toast={toast} />;
  return v.reps[0] ? <Mine key={`${v.month}:${v.reps[0].sent_at}`} v={v} me={v.reps[0]} nav={nav} reload={load} toast={toast} /> : <Empty title="لا يوجد حساب مندوب نشط" />;
}

type Toast = ReturnType<typeof useToast>;
type Draft = Record<string, { basis: Basis; value: string }>;

function Mine({ v, me, nav, reload, toast }: { v: PrepView; me: PrepRep; nav: React.ReactNode; reload: () => Promise<void>; toast: Toast }) {
  const [d, setD] = useState<Draft>(() => Object.fromEntries(me.lines.map(l => [l.id, { basis: l.basis, value: l.value === null ? "" : String(l.value) }])));
  const [note, setNote] = useState(me.note); const [busy, setBusy] = useState(false);
  const typed = (l: PrepLine): Both | null => d[l.id]?.value.trim() && Number.isFinite(Number(d[l.id].value)) ? convert({ basis: d[l.id].basis, value: Number(d[l.id].value) }, l.price) : null;
  const total = sumMoney(me.lines.map(typed)), name = monthName(v.month), owes = me.missing.includes("outlook"), share = ofTarget(me.lines.map(l => ({ outlook: typed(l), target: l.target })));
  async function send() {
    setBusy(true);
    const r = await api("/api/plans/month", { body: { month: v.month, note, lines: me.lines.map(l => ({ product_id: l.id, ...d[l.id] })) } });
    setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("أُرسل توقعك", "success"); await reload();
  }
  return <div className="space-y-4">
    <Section as="h2" title={v.open ? `تجهيز ${name}` : `التوقع والمبيعات في ${name}`} actions={nav}>
      <div className="grid gap-2 md:grid-cols-2">
        {me.lines.length > 0 && <Step ok={!owes} title="توقع المبيعات" state={owes ? "لم يُرسل" : `أُرسل ${me.sent_at?.slice(8, 10)}/${me.sent_at?.slice(5, 7)}`} />}
        <Step ok={planSent(me.plan)} title={`خطة الأسبوع الأول · ${weekRange(v.week, addDays(v.week, 6))}`} state={PLAN_STEP[me.plan]}><Link href={`/plans?start=${v.week}`} className="es-btn-soft shrink-0">{planSent(me.plan) ? "عرض" : "جهّزها"}</Link></Step>
      </div>
    </Section>

    {!me.lines.length ? <Section><Empty title="لا توجد منتجات باسمك، فلا يلزمك توقع مبيعات" /></Section> : <Section as="h3" title={v.open ? `كم تتوقع أن تبيع في ${name}؟` : `توقعك في ${name}`} sub="المبالغ قبل الضريبة">
      <div className="grid gap-3 lg:grid-cols-2">{me.lines.map(l => { const t = typed(l), p = t && l.target ? (t.amount !== null && l.target.amount ? pct(t.amount, l.target.amount) : t.units !== null && l.target.units ? pct(t.units, l.target.units) : null) : null;
        return <div key={l.id} className="rounded-2xl bg-[var(--surface-2)] p-4">
          <div className="flex items-center gap-2"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: l.color }} /><b className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{l.name}</b>
            {p !== null && <Pill tone={p >= 100 ? "ok" : p >= 80 ? "warn" : "bad"}>{p}% من الهدف</Pill>}</div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
            <div><dt className="text-[var(--muted)]">الهدف</dt><dd className="font-medium tabular-nums text-[var(--ink)]">{l.target ? both(l.target) : "لم يُحدد"}</dd></div>
            <div><dt className="text-[var(--muted)]">متوسط 3 أشهر</dt><dd className="font-medium tabular-nums text-[var(--ink)]">{both(l.avg)}</dd></div>
            {v.started ? <div><dt className="text-[var(--muted)]">المبيعات</dt><dd className="font-medium tabular-nums text-[var(--ink)]">{both(l.actual)}</dd></div>
              : <div><dt className="text-[var(--muted)]">فرص متوقعة</dt><dd className="font-medium tabular-nums text-[var(--ink)]">{sar(l.opps)}</dd></div>}
          </dl>
          {v.open && d[l.id] ? <div className="mt-3 flex gap-2">
            <input type="number" inputMode="decimal" min={0} value={d[l.id].value} aria-label={`توقعك لمنتج ${l.name}`} placeholder="توقعك" onChange={e => setD({ ...d, [l.id]: { ...d[l.id], value: e.target.value } })}
              className="min-h-12 min-w-0 flex-1 rounded-2xl bg-[var(--field)] px-4 text-[16px] tabular-nums text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent-strong)]" />
            <select value={d[l.id].basis} aria-label={`وحدة توقع ${l.name}`} onChange={e => setD({ ...d, [l.id]: { basis: e.target.value as Basis, value: "" } })} className="min-h-12 rounded-2xl bg-[var(--field)] px-3 text-[15px] text-[var(--ink)]"><option value="units">وحدة</option><option value="amount">ريال</option></select>
          </div> : <div className="mt-3 text-[14px] text-[var(--ink-soft)]">توقعك: <b className="tabular-nums text-[var(--ink)]">{l.outlook ? both(l.outlook) : "لم يُرسل"}</b></div>}
          {v.open && t && d[l.id].basis === "units" && t.amount !== null && <div className="mt-1.5 text-[13px] tabular-nums text-[var(--muted)]">= {sar(t.amount)}</div>}
        </div>; })}</div>
      {v.open ? <>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={NOTE_MAX} aria-label="ملاحظة للإدارة" placeholder="ما الذي قد يؤثر على الشهر؟ وما الذي تحتاجه من الإدارة؟ (اختياري)"
          className="mt-3 w-full resize-none rounded-2xl bg-[var(--field)] px-4 py-3 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[14px] text-[var(--ink-soft)]">إجمالي توقعك <b className="tabular-nums text-[var(--ink)]">{money(total)}</b>{share !== null && <> · {share}% من الهدف</>}</div>
          <button type="button" disabled={busy} onClick={() => void send()} className="es-btn-accent min-h-12 disabled:opacity-60">{busy ? "جارٍ الإرسال…" : owes ? "إرسال التوقع" : "حفظ التعديل"}</button>
        </div>
        <p className="mt-2 text-[13px] text-[var(--muted)]">يمكنك تعديله حتى يوم {GRACE_DAY} {name}، ثم يُقارن بمبيعاتك الفعلية.</p>
      </> : me.note && <Note className="mt-3">{me.note}</Note>}
    </Section>}
  </div>;
}

function Team({ v, nav, reload, toast }: { v: PrepView; nav: React.ReactNode; reload: () => Promise<void>; toast: Toast }) {
  const [busy, setBusy] = useState(false);
  const ready = v.reps.filter(r => !r.missing.length).length, name = monthName(v.month);
  const noTarget = v.reps.flatMap(r => r.lines.filter(l => !l.target).map(l => l.name));
  const sum = (k: "outlook" | "target") => { const x = v.reps.map(r => r.totals[k]).filter(Boolean) as Array<{ amount: number; partial: boolean }>; return x.length ? { amount: x.reduce((s, y) => s + y.amount, 0), partial: x.some(y => y.partial) } : null; };
  const outlook = sum("outlook"), target = sum("target"), actual = v.started ? v.reps.reduce((s, r) => s + (r.totals.actual ?? 0), 0) : null;
  async function remind() {
    setBusy(true);
    const r = await api<{ sent: string[] }>("/api/plans/month/remind", { method: "POST" }); setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(r.data.sent.length ? `أُرسل التذكير إلى: ${r.data.sent.join("، ")}` : "سبق تذكيرهم ولم يفتحوا التذكير بعد", "success"); await reload();
  }
  const stat = (label: string, value: string) => <div className="rounded-2xl bg-[var(--surface-2)] px-4 py-3"><div className="text-[13px] text-[var(--muted)]">{label}</div><div className="mt-0.5 text-[20px] font-semibold tabular-nums text-[var(--ink)]">{value}</div></div>;
  return <div className="space-y-4">
    <Section as="h2" title={v.open ? `تجهيز ${name}` : `التوقع والمبيعات في ${name}`} sub={v.open ? "توقع المبيعات وخطة الأسبوع الأول من كل مندوب" : "أُغلق التوقع لهذا الشهر"} actions={nav}>
      <div className={`grid grid-cols-2 gap-2 ${actual === null ? "md:grid-cols-3" : "md:grid-cols-4"}`}>
        <div className={actual === null ? "col-span-2 md:col-span-1" : "contents"}>{v.open ? stat("الجاهزون", `${ready} من ${v.reps.length}`) : stat("أرسلوا التوقع", `${v.reps.filter(r => !r.missing.includes("outlook")).length} من ${v.reps.length}`)}</div>
        {stat("إجمالي التوقع", money(outlook))}{stat("الهدف", money(target))}{actual !== null && stat("المبيعات الفعلية", sar(actual))}
      </div>
      {noTarget.length > 0 && v.open && <Note tone="warn" className="mt-3">لا يوجد هدف في {name} لـ: {noTarget.join("، ")}. <Link href="/sales?tab=goals" className="font-semibold underline">حدد الأهداف</Link></Note>}
      {v.open && ready < v.reps.length && <button type="button" disabled={busy} onClick={() => void remind()} className="es-btn-accent mt-3 min-h-11 disabled:opacity-60"><Icon name="bell" size={17} />{busy ? "جارٍ الإرسال…" : "ذكّر من لم يجهّز"}</button>}
    </Section>
    {!v.reps.length ? <Section><Empty title="لا يوجد مناديب نشطون" /></Section> : <div className={`grid gap-4 ${v.reps.length > 1 ? "lg:grid-cols-2" : ""}`}>{v.reps.map((r, i) => {
      const p = ofTarget(r.lines), sent = !r.missing.includes("outlook");
      return <section key={r.id} className={`es-card es-card-in ${v.reps.length % 2 && i === v.reps.length - 1 ? "lg:col-span-2" : ""}`} aria-label={r.name}>
        <div className="flex items-center gap-2"><h2 className="es-card-title min-w-0 flex-1 truncate" dir="auto">{r.name}</h2>
          {v.open ? <Pill tone={r.missing.length ? "warn" : "ok"}>{r.missing.length ? `بقي ${missingText(r.missing)}` : "جاهز"}</Pill> : <Pill tone={sent ? "ok" : "mute"}>{sent ? "أرسل توقعه" : "لم يرسل توقعًا"}</Pill>}</div>
        <Link href={`/plans?repId=${r.id}&start=${v.week}`} className="mt-3 flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-[var(--surface-2)] px-4 py-2 text-[14px] text-[var(--ink-soft)] transition hover:bg-[var(--surface-3)]">
          <span>خطة الأسبوع الأول</span><b className={`font-medium ${planSent(r.plan) ? "text-[var(--accent-text)]" : "text-[var(--warn)]"}`}>{PLAN_STEP[r.plan]}</b></Link>
        {r.lines.length > 0 && <table className="mt-3 w-full text-[14px] tabular-nums">
          <thead><tr className="text-[13px] text-[var(--muted)]"><th className="pb-1 text-start font-normal">المنتج</th><th className="pb-1 text-end font-normal">التوقع</th><th className="pb-1 text-end font-normal">الهدف</th>{v.started && <th className="pb-1 text-end font-normal">الفعلي</th>}</tr></thead>
          <tbody>{r.lines.map(l => <tr key={l.id} className="border-t border-[var(--border)]"><td className="max-w-0 truncate py-2 pe-2 text-[var(--ink)]" dir="auto" style={{ width: "34%" }}>{l.name}</td>
            <td className="py-2 text-end font-medium text-[var(--ink)]">{l.outlook ? both(l.outlook) : "—"}</td><td className="py-2 text-end text-[var(--ink-soft)]">{l.target ? both(l.target) : "—"}</td>{v.started && <td className="py-2 text-end text-[var(--ink)]">{both(l.actual)}</td>}</tr>)}</tbody>
        </table>}
        {p !== null && <div className="mt-2"><div className="mb-1.5 flex justify-between text-[13px] text-[var(--ink-soft)]"><span>التوقع من الهدف</span><b className="font-medium tabular-nums text-[var(--ink)]">{p}%</b></div><Track value={p} tone={p >= 100 ? undefined : "warn"} /></div>}
        {r.note && <Note className="mt-3">{r.note}</Note>}
      </section>; })}</div>}
  </div>;
}
