"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { AREA, Empty, FIELD, OVERLAY, Pill, SHEET, Shimmer, Track } from "@/components/ui";
import { ELEMENT_AR, ELEMENTS, type Card, type Element, type Rules } from "@/lib/scorecard-core";

/**
 * «بطاقة أداء المندوب»: sales, actual visits and collection with their weights. The owner sees every rep, approves a
 * finished month and edits the rules; the sales manager sees the same without collection amounts; a rep sees his own.
 */
type RepCard = Card & { rep_id: string; name: string; running: boolean; rules: Rules; approved: { at: string; by: string | null; cutoff_at: string } | null; review?: { at: string; by: string | null; note: string } | null };
type Objection = { id: string; rep_id: string; rep: string; month: string; element: Element; details: string; reference: string; status: "open" | "accepted" | "rejected"; created_at: string;
  recommendation: "accept" | "reject" | null; manager_note: string | null; manager_by: string | null; decision_note: string | null; decided_by: string | null; decided_at: string | null };
type Viewer = "owner" | "manager" | "rep";
type Ask = { kind: "review"; card: RepCard } | { kind: "object"; card: RepCard } | { kind: "recommend" | "decide"; o: Objection };
const OBJ_STATUS: Record<Objection["status"], [string, "ok" | "warn" | "bad" | "mute"]> = { open: ["قيد المراجعة", "warn"], accepted: ["قُبل", "ok"], rejected: ["رُفض", "mute"] };
type Version = Rules & { id: string; from: string; set_at: string; by: string | null };
type Data = { month: string; rules: Rules; running: boolean; cards: RepCard[]; owner: boolean; viewer?: Viewer; objections?: Objection[]; history?: Version[]; applies_from?: string };

const num = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));
const UNIT: Record<Element, string> = { sales: "ر.س", visits: "زيارة", collection: "ر.س" };
const mName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const dayAr = (at: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" }).format(new Date(at));
const shiftM = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const nowMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()).slice(0, 7);
const NO_TARGET: Record<Element, string> = { sales: "لا يوجد هدف مبيعات", visits: "لا توجد أيام عمل", collection: "لا توجد فواتير مستحقة في الشهر" };

function OneCard({ c, owner, mine, viewer, objections, onApprove, onReopen, onAsk }: { c: RepCard; owner: boolean; mine: boolean; viewer: Viewer; objections: Objection[]; onApprove: (withoutReview: boolean) => void; onReopen: () => void; onAsk: (a: Ask) => void }) {
  return <li className="es-card es-card-in">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--ink)]">{mine ? "بطاقة أدائي" : c.name}</h3>
      {c.approved ? <Pill tone="ok">معتمدة</Pill> : c.running ? <Pill tone="mute">الشهر جارٍ</Pill> : !c.complete ? <Pill tone="warn">غير مكتملة</Pill> : <Pill tone="mute">مسودة</Pill>}
      <span dir="ltr" className="es-num es-num-md tabular-nums">{c.score === null ? "—" : c.score}<span className="es-unit">/100</span></span>
    </div>
    <ul className="mt-3 space-y-2.5">{ELEMENTS.map(k => { const l = c.lines[k]; return <li key={k}>
      <div className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
        <b className="font-medium text-[var(--ink)]">{ELEMENT_AR[k]}</b><span className="text-[var(--muted)]">وزن {l.weight}%</span>
        <span className="mr-auto tabular-nums text-[var(--ink)]">{l.pct === null ? "—" : `${l.pct}%`}{l.raw_pct !== null && l.raw_pct > 100 && <span className="text-[var(--muted)]"> (الفعلي {l.raw_pct}%)</span>} · <b>{l.points === null ? "—" : l.points}</b> نقطة</span>
      </div>
      <div className="mt-1"><Track value={l.pct ?? 0} max={100} /></div>
      <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">{l.points === null ? NO_TARGET[k] : l.actual === null || l.target === null ? "النسبة فقط" : `${num(l.actual)} من ${num(l.target)} ${UNIT[k]}`}</div>
    </li>; })}</ul>
    {!c.complete && !c.running && <p className="mt-2 text-[11.5px] leading-6 text-[var(--warn)]">لا تُحسب درجة نهائية حتى يكتمل: {c.missing.map(k => ELEMENT_AR[k]).join("، ")}. وزن العنصر الناقص لا يُوزَّع على الباقي.</p>}
    {c.running && <p className="mt-2 text-[11.5px] text-[var(--muted)]">تقدّم جارٍ مقابل هدف الشهر كاملًا، وليس نتيجة نهائية.</p>}
    {c.approved && <p className="mt-2 text-[11.5px] text-[var(--muted)]">اعتُمدت {dayAr(c.approved.at)}{c.approved.by ? ` · ${c.approved.by}` : ""} · الأرقام كما كانت وقت الاعتماد.</p>}
    {!c.running && !mine && (c.review ? <p className="mt-2 text-[11.5px] leading-6 text-[var(--muted)]">راجعها مدير المبيعات{c.review.by ? ` ${c.review.by}` : ""} · {dayAr(c.review.at)}{c.review.note ? <> · <span dir="auto" className="text-[var(--ink-soft)]">{c.review.note}</span></> : null}</p>
      : !c.approved && <p className="mt-2 text-[11.5px] text-[var(--warn)]">لم يراجعها مدير المبيعات بعد.</p>)}
    {objections.length > 0 && <ul className="mt-3 space-y-2">{objections.map(o => <li key={o.id} className="rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-[12.5px] leading-6">
      <div className="flex flex-wrap items-center gap-2"><b className="font-medium text-[var(--ink)]">اعتراض على {ELEMENT_AR[o.element]}</b><Pill tone={OBJ_STATUS[o.status][1]}>{OBJ_STATUS[o.status][0]}</Pill><span className="mr-auto text-[11.5px] text-[var(--muted)]">{dayAr(o.created_at)}</span></div>
      <p dir="auto" className="text-[var(--ink-soft)]">{o.details}</p>
      <p className="text-[11.5px] text-[var(--muted)]">المرجع: <span dir="auto" className="tabular-nums text-[var(--ink-soft)]">{o.reference}</span></p>
      {o.recommendation && <p className="text-[11.5px] text-[var(--muted)]">توصية {o.manager_by ?? "المدير"}: <b className="font-medium text-[var(--ink-soft)]">{o.recommendation === "accept" ? "القبول" : "الرفض"}</b> · <span dir="auto">{o.manager_note}</span></p>}
      {o.status !== "open" && <p className="text-[11.5px] text-[var(--muted)]">القرار{o.decided_by ? ` (${o.decided_by})` : ""}: <span dir="auto" className="text-[var(--ink-soft)]">{o.decision_note}</span></p>}
      {o.status === "open" && viewer !== "rep" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => onAsk({ kind: "recommend", o })} className="es-btn-soft !min-h-10">{o.recommendation ? "تعديل التوصية" : "تسجيل توصية"}</button>
        {viewer === "owner" && <button type="button" onClick={() => onAsk({ kind: "decide", o })} className="es-btn-accent !min-h-10">القرار</button>}
      </div>}
    </li>)}</ul>}
    <div className="mt-3 flex flex-wrap gap-2">
      {owner && !c.running && (c.approved ? <button type="button" onClick={onReopen} className="es-btn-soft !min-h-11">إعادة فتح</button>
        : <button type="button" onClick={() => onApprove(!c.review)} disabled={!c.complete} className="es-btn-accent !min-h-11 disabled:opacity-40">{c.review ? "اعتماد" : "اعتماد دون مراجعة المدير"}</button>)}
      {viewer === "manager" && !c.running && !c.approved && <button type="button" onClick={() => onAsk({ kind: "review", card: c })} className="es-btn-soft !min-h-11">{c.review ? "تعديل مراجعتي" : "تسجيل مراجعتي"}</button>}
      {viewer === "rep" && <button type="button" onClick={() => onAsk({ kind: "object", card: c })} className="es-btn-soft !min-h-11">طلب مراجعة بند</button>}
    </div>
  </li>;
}

function RulesEditor({ rules, history, from, onSaved }: { rules: Rules; history: Version[]; from: string; onSaved: () => void }) {
  const toast = useToast();
  const [r, setR] = useState<Rules>(rules); const [busy, setBusy] = useState(false);
  useEffect(() => { setR(rules); }, [rules]);
  const sum = r.sales + r.visits + r.collection, dirty = (["sales", "visits", "collection", "daily_visits"] as const).some(k => r[k] !== rules[k]);
  async function save() {
    setBusy(true);
    const res = await fetch("/api/plans/score/card", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(r) }).catch(() => null);
    const j = res ? await res.json().catch(() => null) : null; setBusy(false);
    if (!res?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(`تم الحفظ، ويسري من ${mName(j.from)}`, "success"); onSaved();
  }
  const input = (k: keyof Rules, label: string, max: number) => <label className="min-w-0 text-[12px] text-[var(--muted)]">{label}
    <input type="number" inputMode="numeric" min={0} max={max} value={r[k]} onChange={e => setR({ ...r, [k]: Math.max(0, Math.min(max, Math.round(Number(e.target.value) || 0))) })} className={`${FIELD} mt-1 tabular-nums`} /></label>;
  return <section className="es-card es-card-in">
    <h2 className="es-card-title">أوزان بطاقة الأداء</h2>
    <p className="es-card-sub">أي تغيير يسري من {mName(from)}. الشهور السابقة والبطاقات المعتمدة تبقى كما هي.</p>
    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">{input("sales", "المبيعات %", 100)}{input("visits", "الزيارات %", 100)}{input("collection", "التحصيل %", 100)}{input("daily_visits", "زيارات يوم العمل", 40)}</div>
    <div className="mt-4 flex items-center gap-3">
      <span className={`text-[12.5px] tabular-nums ${sum === 100 ? "text-[var(--muted)]" : "text-[var(--danger)]"}`}>المجموع {sum}{sum !== 100 && " — يجب أن يكون 100"}</span>
      <button type="button" onClick={() => void save()} disabled={sum !== 100 || !dirty || busy || r.daily_visits < 1} className="es-btn-accent mr-auto disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
    </div>
    {history.length > 1 && <ul className="mt-4 space-y-1 border-t border-[var(--border)] pt-3">{history.slice(0, 5).map(v => <li key={v.id} className="text-[11.5px] leading-6 text-[var(--muted)]">
      <b className="font-medium text-[var(--ink)]">{v.from <= "2000-01" ? "القيم الأولى" : `من ${mName(v.from)}`}</b>{v.from > "2000-01" && <> · {dayAr(v.set_at)}{v.by ? ` · ${v.by}` : ""}</>}
      <span className="tabular-nums"> · مبيعات {v.sales}، زيارات {v.visits}، تحصيل {v.collection}، {v.daily_visits} زيارات في اليوم</span></li>)}</ul>}
  </section>;
}

export default function ScoreCards({ mine = false }: { mine?: boolean }) {
  const toast = useToast();
  const [month, setMonth] = useState(""); const [d, setD] = useState<Data | null>(null); const [failed, setFailed] = useState(false);
  const [reopen, setReopen] = useState<RepCard | null>(null); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null); const [note, setNote] = useState(""); const [ref, setRef] = useState(""); const [el, setEl] = useState<Element>("sales"); const [choice, setChoice] = useState<"accept" | "reject">("accept");
  const openAsk = (a: Ask) => { setNote(a.kind === "review" ? a.card.review?.note ?? "" : a.kind === "recommend" ? a.o.manager_note ?? "" : ""); setRef(""); setEl("sales"); setChoice(a.kind === "recommend" || a.kind === "decide" ? a.o.recommendation ?? "accept" : "accept"); setAsk(a); };
  const load = useCallback(() => {
    setFailed(false);
    fetch(`/api/plans/score/card${month ? `?month=${month}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then((j: Data | null) => { if (j?.cards) setD(j); else setFailed(true); }).catch(() => setFailed(true));
  }, [month]);
  useEffect(() => { load(); }, [load]);
  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await fetch("/api/plans/score/card", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(done, "success"); setReopen(null); setReason(""); setAsk(null); load();
  }
  if (failed) return <Empty title="تعذر تحميل بطاقة الأداء"><button type="button" onClick={load} className="es-btn-soft mt-3">إعادة المحاولة</button></Empty>;
  if (!d) return <Shimmer h="h-28" />;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="flex-1 text-[16px] font-semibold text-[var(--ink)]">بطاقة الأداء</h2>
      <button type="button" aria-label="الشهر السابق" onClick={() => setMonth(shiftM(d.month, -1))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
      <span className="min-w-[6rem] text-center text-[12.5px] text-[var(--ink-soft)]">{mName(d.month)}</span>
      <button type="button" aria-label="الشهر التالي" disabled={d.month >= nowMonth()} onClick={() => setMonth(shiftM(d.month, 1))} className="es-iconbtn disabled:opacity-30"><Icon name="chevron-left" size={18} /></button>
    </div>
    {!d.cards.length ? <Empty title="لا توجد بطاقات لهذا الشهر" />
      : <ul className={`grid gap-3 ${mine ? "" : "lg:grid-cols-2"}`}>{d.cards.map(c => <OneCard key={c.rep_id} c={c} owner={d.owner} mine={mine}
        viewer={d.viewer ?? (d.owner ? "owner" : mine ? "rep" : "manager")} objections={(d.objections ?? []).filter(o => o.rep_id === c.rep_id)} onAsk={openAsk}
        onApprove={w => void act({ action: "approve", rep_id: c.rep_id, month: d.month, without_review: w }, "تم اعتماد البطاقة")} onReopen={() => { setReopen(c); setReason(""); }} />)}</ul>}
    {ask && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="بطاقة الأداء" onClick={e => { if (e.target === e.currentTarget && !busy) setAsk(null); }}>
      <div className={`${SHEET} sm:max-w-md`}>
        {ask.kind === "review" && <>
          <h3 className="text-[16px] font-semibold text-[var(--ink)]">مراجعة بطاقة {ask.card.name}</h3>
          <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">تسجّل أنك راجعت أرقام البطاقة قبل اعتماد المالك. الملاحظة اختيارية وتظهر للمالك.</p>
          <label className="mt-3 block text-[12px] text-[var(--muted)]">ملاحظتك<textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={500} className={`${AREA} mt-1`} dir="auto" /></label>
          <div className="mt-4 flex gap-2"><button type="button" disabled={busy} onClick={() => void act({ action: "review", rep_id: ask.card.rep_id, month: d.month, note }, "سُجّلت مراجعتك")} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "تسجيل المراجعة"}</button><button type="button" onClick={() => setAsk(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
        </>}
        {ask.kind === "object" && <>
          <h3 className="text-[16px] font-semibold text-[var(--ink)]">طلب مراجعة بند · {mName(d.month)}</h3>
          <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">يراجعه مدير المبيعات ويقرّر فيه المالك. إن قُبل يُصحَّح الرقم من مصدره وتُحسب البطاقة من جديد.</p>
          <div className="mt-3 flex flex-wrap gap-1.5">{ELEMENTS.map(k => <button key={k} type="button" aria-pressed={el === k} onClick={() => setEl(k)} className={`min-h-11 rounded-full px-4 text-[13px] font-medium ${el === k ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)]"}`}>{ELEMENT_AR[k]}</button>)}</div>
          <label className="mt-3 block text-[12px] text-[var(--muted)]">ما الخطأ في الرقم؟<textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={1000} className={`${AREA} mt-1`} dir="auto" placeholder="مثال: فاتورة عيادتي لم تُحسب ضمن مبيعاتي" /></label>
          <label className="mt-3 block text-[12px] text-[var(--muted)]">رقم الفاتورة أو الزيارة أو السند<input value={ref} onChange={e => setRef(e.target.value)} maxLength={120} className={`${FIELD} mt-1`} dir="auto" /></label>
          <div className="mt-4 flex gap-2"><button type="button" disabled={busy || note.trim().length < 10 || ref.trim().length < 2} onClick={() => void act({ action: "object", month: d.month, element: el, details: note, reference: ref }, "أُرسل طلب المراجعة")} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الإرسال…" : "إرسال الطلب"}</button><button type="button" onClick={() => setAsk(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
        </>}
        {(ask.kind === "recommend" || ask.kind === "decide") && <>
          <h3 className="text-[16px] font-semibold text-[var(--ink)]">{ask.kind === "decide" ? "القرار في" : "التوصية في"} اعتراض {ask.o.rep} على {ELEMENT_AR[ask.o.element]}</h3>
          <p dir="auto" className="mt-1 text-[12.5px] leading-6 text-[var(--ink-soft)]">{ask.o.details}</p>
          {ask.kind === "decide" && <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">القبول يعيد فتح البطاقة إن كانت معتمدة لتُحسب من جديد بعد تصحيح المصدر. لا يُعدَّل أي رقم يدويًا هنا.</p>}
          <div className="mt-3 flex gap-1.5">{(["accept", "reject"] as const).map(k => <button key={k} type="button" aria-pressed={choice === k} onClick={() => setChoice(k)} className={`min-h-11 flex-1 rounded-full px-4 text-[13px] font-medium ${choice === k ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)]"}`}>{k === "accept" ? "قبول الاعتراض" : "رفض الاعتراض"}</button>)}</div>
          <label className="mt-3 block text-[12px] text-[var(--muted)]">السبب<textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={500} className={`${AREA} mt-1`} dir="auto" /></label>
          <div className="mt-4 flex gap-2"><button type="button" disabled={busy || note.trim().length < 5} onClick={() => void act(ask.kind === "decide" ? { action: "decide", id: ask.o.id, decision: choice, note } : { action: "recommend", id: ask.o.id, recommendation: choice, note }, ask.kind === "decide" ? "سُجّل القرار" : "سُجّلت التوصية")} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : ask.kind === "decide" ? "تأكيد القرار" : "حفظ التوصية"}</button><button type="button" onClick={() => setAsk(null)} disabled={busy} className="es-btn-soft">إلغاء</button></div>
        </>}
      </div>
    </div>}
    {d.owner && d.history && <RulesEditor rules={d.month === d.applies_from ? d.rules : d.history[0] ?? d.rules} history={d.history} from={d.applies_from || d.month} onSaved={load} />}
    {reopen && <div className={`${OVERLAY} z-50`} role="dialog" aria-modal="true" aria-label="إعادة فتح البطاقة" onClick={e => { if (e.target === e.currentTarget && !busy) setReopen(null); }}>
      <div className={`${SHEET} sm:max-w-md`}>
        <h3 className="text-[16px] font-semibold text-[var(--ink)]">إعادة فتح بطاقة {reopen.name}</h3>
        <p className="mt-1 text-[12.5px] leading-6 text-[var(--muted)]">تُلغى النتيجة المعتمدة ({reopen.score}/100) وتُحسب البطاقة من جديد من المصدر. يُحفظ السبب في سجل التغييرات.</p>
        <label className="mt-3 block text-[12px] text-[var(--muted)]">السبب<textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={300} className={`${AREA} mt-1`} /></label>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => void act({ action: "reopen", rep_id: reopen.rep_id, month: d.month, reason }, "أُعيد فتح البطاقة")} disabled={busy || reason.trim().length < 3} className="es-btn-accent flex-1 disabled:opacity-40">{busy ? "جارٍ الحفظ…" : "إعادة فتح"}</button>
          <button type="button" onClick={() => setReopen(null)} disabled={busy} className="es-btn-soft">إلغاء</button>
        </div>
      </div>
    </div>}
  </div>;
}
