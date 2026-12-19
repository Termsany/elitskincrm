"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { Balance, HrRow, PayLine } from "@/lib/hr";
import { ACCENT_SM, AREA, DANGER_SM, FIELD, LABEL, Note, Pill, ROW, SOFT_SM, type Tone } from "@/components/ui";
import { addToOutbox, isNetworkError, listOutbox, onOutboxChange, removeFromOutbox, type OutboxItem } from "@/lib/outbox";
import { BalanceRing, KINDS, StatusPill, daysBetween, dshort, facts, kindOf, kindTint, mlabel, rel, sar } from "./hr-ui";

type Data = { today: string; month: string; requests: HrRow[]; balance: Balance | null; payroll: PayLine | null };
const addM = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

/** Segmented choice with an optional line under each option. */
function Seg({ value, set, opts }: { value: string; set: (v: string) => void; opts: Array<[string, string, string?]> }) {
  return <div className="grid gap-1 rounded-2xl bg-[var(--surface)] p-1" style={{ gridTemplateColumns: `repeat(${opts.length}, minmax(0,1fr))` }}>{opts.map(([v, l, sub]) =>
    <button key={v} type="button" onClick={() => set(v)} aria-pressed={value === v}
      className="min-h-9 rounded-xl px-2 py-1.5 text-center text-[13px] font-medium text-[var(--muted)] transition aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
      {l}{sub && <span className="block text-[10.5px] font-normal opacity-80">{sub}</span>}</button>)}</div>;
}
const L = ({ t, children, hint }: { t: string; children: React.ReactNode; hint?: string }) => <label className="block min-w-0"><span className={LABEL}>{t}</span>{children}{hint && <span className="mt-1 block text-[11px] text-[var(--muted)]">{hint}</span>}</label>;

/** The rep's employee requests: pick a type, fill a short form, follow the decision. */
export default function HrRequestPanel({ focus }: { focus?: string }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hl, setHl] = useState(focus || "");
  const [f, setF] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const set = (k: string, v: string) => setF(x => ({ ...x, [k]: v }));

  const load = useCallback(async () => {
    const j = await fetch("/api/hr-requests", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (j) setD(j);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // requests saved on this device with no connection, waiting to be sent (lib/outbox)
  const [waiting, setWaiting] = useState<OutboxItem[]>([]);
  useEffect(() => { const g = () => { void listOutbox("hr").then(setWaiting); }; g(); return onOutboxChange(() => { g(); void load(); }); }, [load]);
  useEffect(() => { if (hl && d) setTimeout(() => document.getElementById(`hr-${hl}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 200); }, [hl, d]);

  function open(k: string) {
    setKind(kind === k ? null : k); setFile(null);
    const m = d?.month || "";
    setF({ hr_type: k === "leave" ? "annual" : k === "exit_reentry" ? "single" : k === "salary_letter" ? "bank" : "", installments: "1", start_month: m, language: "ar", include_salary: "yes" });
    setTimeout(() => document.getElementById("hr-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 80);
  }

  const days = f.start_date && f.end_date && f.end_date >= f.start_date ? daysBetween(f.start_date, f.end_date) : 0;
  const b = d?.balance, free = b ? b.remaining - b.pending : 0, salary = d?.payroll?.salary || 0;
  const preview = useMemo(() => {
    if (kind === "leave" && days) {
      if (f.hr_type === "annual") return free - days >= 0 ? { tone: "ok" as Tone, text: `${days} يوم من رصيدك، ويتبقى لك ${free - days} يوم` } : { tone: "bad" as Tone, text: `رصيدك المتاح ${Math.max(0, free)} يوم والطلب ${days} يوم. يمكنك أخذ الباقي بدون راتب.` };
      if (f.hr_type === "unpaid") return { tone: "warn" as Tone, text: salary ? `سيُخصم تقريبًا ${sar(salary / 30 * days, 2)} من راتبك (${days} يوم × الراتب ÷ 30)` : `${days} يوم تُخصم من راتبك (الراتب ÷ 30 لكل يوم)` };
      return { tone: "ok" as Tone, text: `${days} يوم إجازة مرضية مدفوعة، ويجب إرفاق التقرير الطبي` };
    }
    if (kind === "advance" && Number(f.amount) > 0) {
      const each = Number(f.amount) / Number(f.installments || 1);
      return { tone: (salary && each > salary * 0.5 ? "warn" : "ok") as Tone, text: `القسط ${sar(each, 2)} في الشهر من ${mlabel(f.start_month || d!.month)}${salary ? ` (${Math.round(each / salary * 100)}% من راتبك)` : ""}` };
    }
    if (kind === "exit_reentry" && f.start_date && f.end_date) return { tone: "ok" as Tone, text: `${daysBetween(f.start_date, f.end_date)} يوم خارج البلاد. إذا كنت ستأخذ إجازة فقدّمها أيضًا من «إجازة».` };
    return null;
  }, [kind, days, f, free, salary, d]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!kind || busy) return;
    if (kind === "leave" && f.hr_type === "sick" && !file) { toast("أرفق التقرير الطبي", "error"); return; }
    setBusy(true);
    const fd = new FormData(); fd.set("kind", kind); for (const [k, v] of Object.entries(f)) fd.set(k, v); if (file) fd.set("file", file);
    // no connection: the request waits on the device and is sent when the connection is back
    const keep = async () => {
      await addToOutbox({ kind: "hr", label: `طلب ${kindOf(kind).label}${f.start_date ? ` · ${dshort(f.start_date)}` : ""}`, payload: { kind, ...f }, files: file ? [{ name: file.name, type: file.type, blob: file }] : [] });
      setBusy(false); toast("لا يوجد اتصال — حُفظ الطلب على الجهاز ويُرسل للإدارة عند عودة الاتصال", "success"); setKind(null);
    };
    if (!navigator.onLine) { await keep(); return; }
    let r: Response;
    try { r = await fetch("/api/hr-requests", { method: "POST", body: fd }); } catch (e) { if (isNetworkError(e)) { await keep(); return; } setBusy(false); toast("تعذر الإرسال", "error"); return; }
    const j = await r.json().catch(() => null);
    setBusy(false);
    if (!r.ok) { toast(j?.error || "تعذر الإرسال", "error"); return; }
    toast("تم إرسال الطلب إلى الإدارة", "success"); setKind(null); setHl(j.id); await load();
  }
  async function cancel(id: string) {
    const r = await fetch(`/api/requests/${id}/cancel`, { method: "POST" }); const j = await r.json().catch(() => null);
    if (!r.ok) toast(j?.error || "تعذر الإلغاء", "error"); else { toast("تم إلغاء الطلب", "success"); await load(); }
  }

  if (!d) return <div className="es-shimmer h-48 rounded-[24px]" />;
  const pay = d.payroll, deducted = pay && (pay.unpaid > 0 || pay.advance > 0);
  const openN = d.requests.filter(r => ["pending", "reopened", "in_progress", "needs_info", "deferred"].includes(r.status)).length;
  const today = d.today;
  const upcoming = d.requests.filter(r => r.kind === "leave" && ["approved", "completed"].includes(r.status) && (r.end_date || "") >= today).sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""))[0];

  return <section id="hr" className="es-card es-card-in scroll-mt-24 space-y-4" aria-labelledby="hr-title">
    <div className="flex flex-wrap items-center gap-4">
      {b && <BalanceRing remaining={b.remaining} total={b.entitled + b.carryover} />}
      <div className="min-w-0 flex-1">
        <h2 id="hr-title" className="es-card-title">طلباتي الإدارية</h2>
        <p className="text-[12.5px] leading-6 text-[var(--muted)]">{b ? <>رصيد إجازتك السنوية {b.year}: <b className="font-semibold text-[var(--ink)]">{b.remaining} يوم</b> (استخدمت {b.used}{b.pending ? ` · ${b.pending} معلّقة` : ""})</> : "رصيد الإجازة"}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {openN > 0 && <Pill tone="warn">{openN} طلب بانتظار الرد</Pill>}
          {upcoming && <Pill tone="ok"><Icon name="calendar" size={12} />إجازتك {upcoming.start_date! <= today ? `حتى ${dshort(upcoming.end_date)}` : `تبدأ ${dshort(upcoming.start_date)}`}</Pill>}
          {deducted && <Pill tone="bad">خصم {mlabel(d.month)}: {sar(pay!.unpaid + pay!.advance, 2)}</Pill>}
        </div>
      </div>
    </div>

    {waiting.length > 0 && <div className="space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
      <b className="block text-[13px] font-semibold text-[var(--ink)]">محفوظ على الجهاز بانتظار الإرسال</b>
      {waiting.map(w => <div key={w.key} className="flex items-center gap-2 text-[12.5px]">
        <Icon name={w.failed ? "alert" : "clock"} size={16} />
        <span className="min-w-0 flex-1"><span className="font-medium text-[var(--ink)]">{w.label}</span> <span className={w.failed ? "text-[var(--danger)]" : "text-[var(--muted)]"}>· {w.failed ? `لم يُقبل: ${w.failed.reason}` : "يُرسل عند عودة الاتصال"}</span></span>
        {w.failed && <button type="button" onClick={() => { if (window.confirm("حذف هذا الطلب من الجهاز؟")) void removeFromOutbox(w.key); }} className={DANGER_SM}>حذف</button>}
      </div>)}
    </div>}

    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">{KINDS.map((k, i) =>
      <button key={k.id} type="button" onClick={() => open(k.id)} aria-expanded={kind === k.id} style={{ animationDelay: `${i * 70}ms` }}
        className="es-card-in group min-w-0 rounded-2xl bg-[var(--surface-2)] p-3 text-right transition hover:bg-[var(--surface-3)] aria-expanded:ring-2 aria-expanded:ring-[var(--accent-strong)]">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl transition-transform duration-300 group-hover:scale-105" style={kindTint(k)}><Icon name={k.icon} size={20} /></span>
        <b className="mt-2 block text-sm font-semibold text-[var(--ink)]">{k.label}</b><span className="block text-[11px] leading-4 text-[var(--muted)]">{k.sub}</span>
      </button>)}</div>

    {kind && <form id="hr-form" onSubmit={submit} className="es-card-in space-y-3 rounded-2xl bg-[var(--surface-2)] p-4">
      <div className="flex items-center justify-between gap-2"><b className="font-semibold text-[var(--ink)]">طلب {kindOf(kind).label}</b><button type="button" onClick={() => setKind(null)} aria-label="إغلاق" className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={16} /></button></div>

      {kind === "leave" && <>
        <Seg value={f.hr_type} set={v => set("hr_type", v)} opts={[["annual", "سنوية", "من رصيدك"], ["sick", "مرضية", "بتقرير طبي"], ["unpaid", "بدون راتب", "تُخصم"]]} />
        <div className="grid grid-cols-2 gap-3"><L t="من يوم"><input type="date" required value={f.start_date || ""} onChange={e => set("start_date", e.target.value)} className={FIELD} /></L>
          <L t="إلى يوم"><input type="date" required min={f.start_date} value={f.end_date || ""} onChange={e => set("end_date", e.target.value)} className={FIELD} /></L></div>
        {f.hr_type === "sick" && <L t="التقرير الطبي (إجباري)" hint="PDF أو صورة واضحة للتقرير من صحتي أو المستشفى">
          <button type="button" onClick={() => fileRef.current?.click()} className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium transition ${file ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--field)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>
            <Icon name={file ? "check" : "upload"} size={18} />{file ? file.name : "رفع التقرير"}</button>
          <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={e => setFile(e.target.files?.[0] || null)} /></L>}
      </>}

      {kind === "exit_reentry" && <>
        <Seg value={f.hr_type} set={v => set("hr_type", v)} opts={[["single", "مفردة", "سفرة واحدة"], ["multiple", "متعددة", "أكثر من سفرة"]]} />
        <div className="grid grid-cols-2 gap-3"><L t="تاريخ السفر"><input type="date" required min={today} value={f.start_date || ""} onChange={e => set("start_date", e.target.value)} className={FIELD} /></L>
          <L t={f.hr_type === "multiple" ? "صالحة حتى (اختياري)" : "تاريخ العودة"}><input type="date" required={f.hr_type === "single"} min={f.start_date || today} value={f.end_date || ""} onChange={e => set("end_date", e.target.value)} className={FIELD} /></L></div>
        <L t="الوجهة"><input required value={f.destination || ""} onChange={e => set("destination", e.target.value)} placeholder="مثلاً: مصر" className={FIELD} /></L>
      </>}

      {kind === "advance" && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <L t="المبلغ (ر.س)"><input required inputMode="decimal" dir="ltr" value={f.amount || ""} onChange={e => set("amount", e.target.value.replace(/[^\d.]/g, ""))} placeholder="3000" className={FIELD} /></L>
        <L t="عدد الأقساط"><select value={f.installments} onChange={e => set("installments", e.target.value)} className={FIELD}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1} {i ? "أقساط" : "قسط"}</option>)}</select></L>
        <L t="يبدأ الخصم من"><select value={f.start_month} onChange={e => set("start_month", e.target.value)} className={FIELD}>{Array.from({ length: 7 }, (_, i) => addM(d.month, i)).map(m => <option key={m} value={m}>{mlabel(m)}</option>)}</select></L>
      </div>}

      {kind === "salary_letter" && <>
        <Seg value={f.hr_type} set={v => set("hr_type", v)} opts={[["bank", "بنك"], ["embassy", "سفارة"], ["other", "جهة أخرى"]]} />
        <L t="موجّه إلى"><input required value={f.addressee || ""} onChange={e => set("addressee", e.target.value)} placeholder={f.hr_type === "bank" ? "مثلاً: البنك الأهلي السعودي" : f.hr_type === "embassy" ? "مثلاً: سفارة جمهورية مصر العربية" : "اسم الجهة"} className={FIELD} /></L>
        <div className="grid grid-cols-2 gap-3"><L t="لغة الخطاب"><Seg value={f.language} set={v => set("language", v)} opts={[["ar", "عربي"], ["en", "English"]]} /></L>
          <L t="ذكر الراتب"><Seg value={f.include_salary} set={v => set("include_salary", v)} opts={[["yes", "يُذكر"], ["no", "لا"]]} /></L></div>
      </>}

      <L t={kind === "advance" ? "سبب السلفة" : "ملاحظات (اختياري)"}><textarea required={kind === "advance"} rows={2} value={f.body || ""} onChange={e => set("body", e.target.value)} className={AREA} placeholder={kind === "leave" ? "مثلًا: من سيغطي زياراتك؟" : ""} /></L>
      {preview && <Note tone={preview.tone} className="es-fade">{preview.text}</Note>}
      <button disabled={busy} className="es-btn-accent w-full disabled:opacity-60">{busy ? "جارٍ الإرسال…" : "إرسال الطلب"}</button>
    </form>}

    {d.requests.length > 0 && <div>
      <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">طلباتي</h3>
      <ul className="space-y-2">{d.requests.slice(0, 12).map((r, i) => { const k = kindOf(r.kind); return <li key={r.id} id={`hr-${r.id}`} style={{ animationDelay: `${i * 50}ms` }}
        className={`es-card-in ${ROW} flex flex-wrap items-start gap-3 transition ${hl === r.id ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={kindTint(k)}><Icon name={k.icon} size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><b className="text-sm font-semibold text-[var(--ink)]">{k.label}</b><StatusPill s={r.status} /><span className="text-[11px] text-[var(--muted)]">{rel(r.created_at)}</span></div>
          <div className="mt-0.5 text-[12px] text-[var(--ink-soft)]">{facts(r).join(" · ")}</div>
          {r.response && !["pending"].includes(r.status) && <div className="mt-1.5 rounded-xl bg-[var(--surface)] px-2.5 py-1.5 text-[12px] text-[var(--ink-soft)]">رد الإدارة: {r.response}</div>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {r.signed_file_name && <a href={`/api/requests/${r.id}?kind=signed`} className={ACCENT_SM}><Icon name="download" size={14} />المستند</a>}
          {r.status === "needs_info" && <Link href={`/requests?request=${r.id}`} className={SOFT_SM}>رد</Link>}
          {["pending", "in_progress", "needs_info"].includes(r.status) && <button type="button" onClick={() => void cancel(r.id)} className={DANGER_SM}>إلغاء</button>}
        </div>
      </li>; })}</ul>
    </div>}
  </section>;
}
