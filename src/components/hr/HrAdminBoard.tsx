"use client";
import { addDays } from "@/lib/fmt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { Balance, HrRow, PayLine } from "@/lib/hr";
import { HR_OPEN_STATUSES as OPEN } from "@/lib/admin-pending";
import { canRevokeHrApproval } from "@/lib/request-workflow";
import { ACCENT_SM, AREA, DANGER_SM, Empty, FIELD_SM, INK, ROW, SOFT_SM, TH, TONE, type Tone } from "@/components/ui";
import { StatusPill, dshort, facts, kindOf, kindTint, mlabel, rel, sar } from "./hr-ui";

type Rep = { id: string; name: string; hire_date: string | null; salary: number };
type Data = { today: string; month: string; requests: HrRow[]; balances: Record<string, Balance>; payroll: PayLine[]; reps: Rep[] };
type Tab = "decide" | "away" | "log" | "pay";
const DONE = ["approved", "completed", "closed"];
const initials = (n: string) => n.split(/\s+/).map(x => x[0]).slice(0, 2).join("").toUpperCase();
const addM = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

function Count({ to }: { to: number }) {
  const [v, setV] = useState(0);
  useEffect(() => { if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(to); return; } let raf = 0; const s = performance.now();
    const step = (n: number) => { const p = Math.min(1, (n - s) / 700); setV(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf); }, [to]);
  return <>{v.toLocaleString("en-US")}</>;
}

/** Admin: employee requests to decide (with balance / deduction context), who is away, history, and monthly salary deductions. */
export default function HrAdminBoard({ focus }: { focus?: string }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [denied, setDenied] = useState(false);
  const [tab, setTab] = useState<Tab>("decide");
  const [month, setMonth] = useState("");
  const [act, setAct] = useState<{ id: string; action: string } | null>(null);
  const [note, setNote] = useState("");
  const [doc, setDoc] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [gone, setGone] = useState<string[]>([]);
  const docRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (m = "") => {
    const r = await fetch(`/api/hr-requests${m ? `?month=${m}` : ""}`, { cache: "no-store" });
    if (r.status === 403) { setDenied(true); return; }
    const j = await r.json().catch(() => null); if (j?.requests) { setD(j); setMonth(j.month); setGone([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (focus && d) setTimeout(() => document.getElementById(`hra-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 250); }, [focus, d]);

  const salaryOf = useMemo(() => Object.fromEntries((d?.reps || []).map(r => [r.id, r.salary])), [d]);
  if (denied) return null;
  if (!d) return <div className="es-shimmer h-56 rounded-[24px]" />;
  const today = d.today, in14 = addDays(today, 14);
  const open = d.requests.filter(r => OPEN.includes(r.status) && !gone.includes(r.id));
  const toIssue = d.requests.filter(r => r.status === "approved" && ["exit_reentry", "salary_letter"].includes(r.kind) && !gone.includes(r.id));
  const leaves = d.requests.filter(r => r.kind === "leave" && DONE.includes(r.status) && r.end_date && r.end_date >= today);
  const awayNow = leaves.filter(r => r.start_date! <= today), soon = leaves.filter(r => r.start_date! > today && r.start_date! <= in14);
  const log = d.requests.filter(r => !OPEN.includes(r.status));
  const payTotal = d.payroll.reduce((s, p) => s + p.unpaid + p.advance, 0);

  async function decide(r: HrRow, action: string) {
    if ((action === "reject" || action === "needs_info" || action === "revoke") && note.trim().length < 3) { toast("اكتب السبب للمندوب", "error"); return; }
    setBusy(r.id);
    const fd = new FormData(); fd.set("action", action); fd.set("note", note.trim()); if (doc) fd.set("file", doc);
    const res = await fetch(`/api/hr-requests/${r.id}`, { method: "PATCH", body: fd }); const j = await res.json().catch(() => null);
    setBusy("");
    if (!res.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast(action === "approve" ? `تم اعتماد طلب ${r.requester_name}` : action === "complete" ? "تم التسليم" : action === "reject" ? "تم رفض الطلب" : action === "revoke" ? "تم إلغاء الاعتماد" : "تم إرسال استفسارك إلى المندوب", "success");
    setGone(g => [...g, r.id]); setAct(null); setNote(""); setDoc(null);
    setTimeout(() => void load(month), 450);
  }

  function card(r: HrRow, i: number, issue?: boolean) {
    const k = kindOf(r.kind), bal = d!.balances[r.requester_id], sal = salaryOf[r.requester_id] || 0;
    const ctx: Array<[Tone, string]> = [];
    if (r.kind === "leave" && r.hr_type === "annual" && bal) { const after = bal.remaining - (r.days || 0); ctx.push([after < 0 ? "bad" : "ok", `الرصيد ${bal.remaining} يوم ← بعد الموافقة ${after} يوم`]); }
    if (r.kind === "leave" && r.hr_type === "unpaid") ctx.push(["warn", sal ? `سيُخصم ${sar(sal / 30 * (r.days || 0), 2)} من الراتب (${sar(sal)} ÷ 30 × ${r.days})` : "الراتب غير مسجّل في ملف المندوب، فسيكون الخصم صفرًا حتى يُسجَّل"]);
    if (r.kind === "leave" && r.hr_type === "sick") ctx.push([r.file_name ? "ok" : "bad", r.file_name ? "التقرير الطبي مرفق" : "لا يوجد تقرير طبي مرفق"]);
    if (r.kind === "advance" && r.amount) { const each = r.amount / (r.installments || 1); ctx.push([sal && each > sal * 0.5 ? "warn" : "ok", `قسط ${sar(each, 2)}/شهر${sal ? ` = ${Math.round(each / sal * 100)}% من الراتب` : ""}`]); }
    const mine = act?.id === r.id;
    return <article key={r.id} id={`hra-${r.id}`} style={{ animationDelay: `${i * 60}ms` }}
      className={`es-card es-card-in min-w-0 transition-all duration-300 ${gone.includes(r.id) ? "scale-95 opacity-0" : ""} ${focus === r.id ? "ring-2 ring-[var(--accent-strong)]" : ""}`}>
      <div className="flex items-start gap-3">
        <span className={AVATAR}>{initials(r.requester_name)}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><b className="font-semibold text-[var(--ink)]">{r.requester_name}</b>
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium" style={kindTint(k)}><Icon name={k.icon} size={12} />{k.label}</span>
            <StatusPill s={r.status} /><span className="text-[11px] text-[var(--muted)]">{rel(r.created_at)}</span></div>
          <div className="mt-1 text-[13px] font-medium text-[var(--ink)]">{facts(r).join(" · ")}</div>
          {r.body && <p className="mt-1 whitespace-pre-wrap text-[12px] leading-6 text-[var(--ink-soft)]">“{r.body}”</p>}
          {ctx.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{ctx.map(([tone, t], j) => <span key={j} className={`rounded-xl px-2.5 py-1 text-[11.5px] font-medium ${TONE[tone]}`}>{t}</span>)}</div>}
          {r.file_name && <a href={`/api/requests/${r.id}`} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-text)] hover:underline"><Icon name="file" size={14} />{r.kind === "leave" ? "التقرير الطبي" : "المرفق"} ({r.file_name})</a>}
        </div>
      </div>
      {mine && act.action !== "approve" && <div className="es-card-in mt-3 space-y-2">
        <textarea autoFocus rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={act.action === "reject" ? "سبب الرفض (سيصل إلى المندوب)" : act.action === "needs_info" ? "ما التوضيح المطلوب؟" : "رسالة للمندوب (اختياري)"} className={AREA} />
        {act.action === "complete" && <><button type="button" onClick={() => docRef.current?.click()} className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm font-medium transition ${doc ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--field)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}><Icon name={doc ? "check" : "upload"} size={16} />{doc ? doc.name : r.kind === "salary_letter" ? "رفع الخطاب PDF" : "رفع التأشيرة PDF"}</button>
          <input ref={docRef} type="file" accept="application/pdf" className="hidden" onChange={e => setDoc(e.target.files?.[0] || null)} /></>}
      </div>}
      <div className="mt-3 flex flex-wrap gap-2">
        {issue ? <>
          {mine ? <button type="button" disabled={busy === r.id} onClick={() => void decide(r, "complete")} className="es-btn-accent flex-1 disabled:opacity-60"><Icon name="check" size={16} />تسليم للمندوب</button>
            : <button type="button" onClick={() => { setAct({ id: r.id, action: "complete" }); setNote(""); setDoc(null); }} className="es-btn-accent flex-1"><Icon name="upload" size={16} />رفع المستند والتسليم</button>}
        </> : mine && act.action !== "approve" ? <>
          <button type="button" disabled={busy === r.id} onClick={() => void decide(r, act.action)} className={act.action === "reject" ? `${DANGER_LG} flex-1` : "es-btn-accent flex-1 disabled:opacity-60"}>{act.action === "reject" ? "تأكيد الرفض" : "إرسال الاستفسار"}</button>
          <button type="button" onClick={() => setAct(null)} className="es-btn-soft">رجوع</button>
        </> : <>
          <button type="button" disabled={busy === r.id} onClick={() => { setNote(""); void decide(r, "approve"); }} className="es-hr-approve es-btn-accent flex-1 disabled:opacity-60">{busy === r.id ? "…" : <><Icon name="check" size={16} />اعتماد</>}</button>
          {r.status !== "needs_info" && <button type="button" onClick={() => { setAct({ id: r.id, action: "needs_info" }); setNote(""); }} className="es-btn-soft">استفسار</button>}
          <button type="button" onClick={() => { setAct({ id: r.id, action: "reject" }); setNote(""); }} className={DANGER_LG}><Icon name="x" size={16} />رفض</button>
        </>}
      </div>
    </article>;
  }

  const kpis: Array<[string, number, Tone, string, Tab]> = [
    ["بانتظار قرارك", open.length + toIssue.length, "warn", "alert", "decide"],
    ["في إجازة اليوم", awayNow.length, "ok", "calendar", "away"],
    ["إجازات خلال أسبوعين", soon.length, "mute", "travel", "away"],
    [`خصومات ${mlabel(d.month)}`, Math.round(payTotal), "bad", "wallet", "pay"],
  ];
  const tabs: Array<[Tab, string, number?]> = [["decide", "بانتظار قرارك", open.length + toIssue.length], ["away", "من في إجازة"], ["log", "السجل"], ["pay", "الرواتب والخصومات"]];

  return <section id="hr" className="scroll-mt-24 space-y-4" aria-labelledby="hr-admin-title">
    <div><h2 id="hr-admin-title" className="text-lg font-semibold tracking-tight text-[var(--ink)]">طلبات الموظفين</h2>
      <p className="text-[12.5px] text-[var(--muted)]">اعتمد من هنا الإجازات وتأشيرات الخروج والعودة والسلف وخطابات التعريف بالراتب.</p></div>

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{kpis.map(([l, v, tone, ic, t], i) =>
      <button key={l} type="button" onClick={() => setTab(t)} style={{ animationDelay: `${i * 70}ms` }}
        className="es-card es-card-in relative min-w-0 text-right transition hover:bg-[var(--surface-2)]">
        <span className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--muted)]"><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${TONE[tone]}`}><Icon name={ic} size={16} /></span><span className="truncate">{l}</span></span>
        <span className="mt-3 flex min-w-0 items-baseline"><span className={`es-num es-num-md truncate ${v && t === "decide" ? INK.warn : ""}`}><Count to={v} /></span>{t === "pay" && <span className="es-unit">ر.س</span>}</span>
        {t === "decide" && v > 0 && <span className="absolute left-4 top-4 h-2.5 w-2.5 animate-ping rounded-full bg-[var(--warn)]" />}
      </button>)}</div>

    <nav className="es-tabs" aria-label="أقسام طلبات الموظفين">{tabs.map(([t, l, n]) =>
      <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? "true" : undefined} className="es-tabpill">{l}{n ? <span className="es-bellcount">{n}</span> : null}</button>)}</nav>

    {tab === "decide" && (open.length + toIssue.length === 0
      ? <div className="es-card es-card-in"><Empty icon="sparkle" title="لا توجد طلبات بانتظارك"><p className="-mt-1 text-[12px] text-[var(--muted)]">يظهر هنا وفي الرئيسية كل طلب إجازة أو سلفة جديد.</p></Empty></div>
      : <div className="space-y-3">
        {open.length > 0 && <div className="grid gap-3 xl:grid-cols-2">{open.map((r, i) => card(r, i))}</div>}
        {toIssue.length > 0 && <><h3 className="pt-2 text-sm font-semibold text-[var(--ink)]">معتمدة وتحتاج إلى تجهيز المستند ({toIssue.length})</h3>
          <div className="grid gap-3 xl:grid-cols-2">{toIssue.map((r, i) => card(r, i, true))}</div></>}
      </div>)}

    {tab === "away" && <div className="grid gap-3 lg:grid-cols-2">{([["في إجازة الآن", awayNow], ["قادمة خلال أسبوعين", soon]] as Array<[string, HrRow[]]>).map(([t, rows], gi) =>
      <div key={t} className="es-card es-card-in min-w-0" style={{ animationDelay: `${gi * 80}ms` }}><h3 className="es-card-title mb-3">{t} ({rows.length})</h3>
        {!rows.length ? <p className="py-4 text-center text-sm text-[var(--muted)]">لا يوجد</p> : <ul className="space-y-2">{rows.map(r => { const left = Math.round((Date.parse(`${r.end_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5) + 1, inN = Math.round((Date.parse(`${r.start_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
          return <li key={r.id} className={`${ROW} flex items-center gap-3`}><span className={`${AVATAR} !h-9 !w-9`}>{initials(r.requester_name)}</span>
            <div className="min-w-0 flex-1"><b className="text-sm font-semibold text-[var(--ink)]">{r.requester_name}</b><div className="text-[11.5px] text-[var(--muted)]">{facts(r).join(" · ")}</div></div>
            <span className="shrink-0 rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink)]">{gi === 0 ? `باقي ${left} يوم` : inN === 1 ? "غدًا" : `بعد ${inN} يوم`}</span></li>; })}</ul>}
      </div>)}</div>}

    {tab === "log" && <div className="es-card es-card-in overflow-hidden !p-0">{!log.length ? <Empty title="لا يوجد سجل بعد" /> :
      <ul className="divide-y divide-[var(--border)]">{log.slice(0, 60).map(r => { const k = kindOf(r.kind); return <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={kindTint(k)}><Icon name={k.icon} size={16} /></span>
        <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><b className="text-sm font-semibold text-[var(--ink)]">{r.requester_name}</b><span className="text-[12px] text-[var(--muted)]">{k.label}</span><StatusPill s={r.status} /></div>
          <div className="text-[11.5px] text-[var(--muted)]">{[...facts(r), r.response ? `الرد: ${r.response}` : ""].filter(Boolean).join(" · ")}</div></div>
        {r.signed_file_name && <a href={`/api/requests/${r.id}?kind=signed`} className={SOFT_SM}><Icon name="download" size={14} />المستند</a>}
        {canRevokeHrApproval(r, today) && !(act?.id === r.id && act.action === "revoke") && <button type="button" onClick={() => { setAct({ id: r.id, action: "revoke" }); setNote(""); }} className={DANGER_SM}>إلغاء الاعتماد</button>}
        {act?.id === r.id && act.action === "revoke" && <div className="w-full space-y-2">
          <textarea autoFocus rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="سبب إلغاء الاعتماد (سيصل إلى المندوب)" className={AREA} />
          <div className="flex gap-2"><button type="button" disabled={busy === r.id} onClick={() => void decide(r, "revoke")} className={DANGER_SM}>{busy === r.id ? "…" : "تأكيد الإلغاء"}</button><button type="button" onClick={() => setAct(null)} className={SOFT_SM}>تراجع</button></div>
        </div>}
      </li>; })}</ul>}</div>}

    {tab === "pay" && <PayTab d={d} month={month} setMonth={m => { setMonth(m); void load(m); }} reload={() => load(month)} />}
  </section>;
}

const AVATAR = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent-text)]";
const DANGER_LG = `inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl px-4 text-sm font-semibold transition hover:brightness-95 disabled:opacity-60 ${TONE.bad}`;
const PTH = `${TH} p-3`;
const NEG = "text-[var(--danger)]";

function PayTab({ d, month, setMonth, reload }: { d: Data; month: string; setMonth: (m: string) => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const [edit, setEdit] = useState<Record<string, { o: string; c: string }>>({});
  const tot = d.payroll.reduce((a, p) => ({ s: a.s + p.salary, u: a.u + p.unpaid, v: a.v + p.advance, n: a.n + p.net }), { s: 0, u: 0, v: 0, n: 0 });
  async function save(id: string) {
    const e = edit[id]; const r = await fetch("/api/hr-requests", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ rep_id: id, annual_leave_days: e.o === "" ? null : Number(e.o), leave_carryover: Number(e.c || 0) }) });
    const j = await r.json().catch(() => null); if (!r.ok) toast(j?.error || "تعذر الحفظ", "error"); else { toast("تم حفظ الرصيد", "success"); setEdit(x => { const y = { ...x }; delete y[id]; return y; }); await reload(); }
  }
  return <div className="space-y-4">
    <div className="es-card es-card-in overflow-hidden !p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3"><div className="min-w-0"><h3 className="es-card-title">خصومات رواتب {mlabel(month)}</h3><p className="es-card-sub">إجازة بدون راتب = الراتب ÷ 30 × الأيام · أقساط السلف المعتمدة</p></div>
        <div className="flex items-center gap-1"><button type="button" onClick={() => setMonth(addM(month, -1))} aria-label="الشهر السابق" className="es-iconbtn es-iconbtn-sm"><Icon name="chevron-left" size={16} /></button><span className="min-w-28 text-center text-sm font-medium text-[var(--ink)]">{mlabel(month)}</span><button type="button" onClick={() => setMonth(addM(month, 1))} aria-label="الشهر التالي" className="es-iconbtn es-iconbtn-sm"><Icon name="chevron-right" size={16} /></button></div></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="bg-[var(--surface-2)]"><tr><th className={`${PTH} text-right`}>المندوب</th><th className={PTH}>الراتب</th><th className={PTH}>بدون راتب</th><th className={PTH}>خصم الإجازة</th><th className={PTH}>قسط سلفة</th><th className={PTH}>الصافي</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{d.payroll.map(p => <tr key={p.rep_id} className={p.unpaid || p.advance ? "bg-[color-mix(in_oklab,var(--danger)_6%,transparent)]" : ""}><td className="p-3 font-medium text-[var(--ink)]">{p.name}{p.items.length > 0 && <div className="text-[11px] font-normal text-[var(--muted)]">{p.items.map(i => `${i.label}: ${sar(i.amount, 2)}`).join(" · ")}</div>}</td>
          <td className="p-3 text-center tabular-nums">{p.salary ? sar(p.salary) : <span className="text-[11px] text-[var(--warn)]">غير مسجّل</span>}</td><td className="p-3 text-center tabular-nums">{p.unpaid_days || "—"}</td>
          <td className={`p-3 text-center tabular-nums ${NEG}`}>{p.unpaid ? sar(p.unpaid, 2) : "—"}</td><td className={`p-3 text-center tabular-nums ${NEG}`}>{p.advance ? sar(p.advance, 2) : "—"}</td><td className="p-3 text-center font-semibold tabular-nums text-[var(--ink)]">{sar(p.net, 2)}</td></tr>)}</tbody>
        <tfoot className="bg-[var(--surface-2)] font-semibold"><tr><td className="p-3">الإجمالي</td><td className="p-3 text-center tabular-nums">{sar(tot.s)}</td><td /><td className={`p-3 text-center tabular-nums ${NEG}`}>{sar(tot.u, 2)}</td><td className={`p-3 text-center tabular-nums ${NEG}`}>{sar(tot.v, 2)}</td><td className="p-3 text-center tabular-nums">{sar(tot.n, 2)}</td></tr></tfoot></table></div>
    </div>
    <div className="es-card es-card-in overflow-hidden !p-0" style={{ animationDelay: "100ms" }}>
      <div className="p-5 pb-3"><h3 className="es-card-title">أرصدة الإجازة السنوية {Object.values(d.balances)[0]?.year || ""}</h3><p className="es-card-sub">حسب نظام العمل: 21 يومًا، و30 بعد 5 سنوات من تاريخ التعيين (ومتناسبة في سنة التعيين). يمكنك تغيير الرصيد أو إضافة أيام مرحّلة.</p></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="bg-[var(--surface-2)]"><tr><th className={`${PTH} text-right`}>المندوب</th><th className={PTH}>تاريخ التعيين</th><th className={PTH}>الرصيد السنوي</th><th className={PTH}>مرحّل</th><th className={PTH}>مستخدم</th><th className={PTH}>معلّق</th><th className={PTH}>المتبقي</th><th className={PTH} /></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{d.reps.map(rep => { const b = d.balances[rep.id]; if (!b) return null; const e = edit[rep.id];
          return <tr key={rep.id}><td className="p-3 font-medium text-[var(--ink)]">{rep.name}</td><td className="p-3 text-center text-xs">{rep.hire_date ? dshort(rep.hire_date) + " " + rep.hire_date.slice(0, 4) : <span className="text-[var(--warn)]">غير مسجّل</span>}</td>
            <td className="p-3 text-center tabular-nums">{e ? <input value={e.o} onChange={x => setEdit(s => ({ ...s, [rep.id]: { ...e, o: x.target.value.replace(/\D/g, "") } }))} placeholder="بالنظام" className={`${FIELD_SM} w-20 text-center`} /> : <>{b.entitled}{b.override !== null && <span className="mr-1 text-[10px] text-[var(--muted)]">(يدوي)</span>}</>}</td>
            <td className="p-3 text-center tabular-nums">{e ? <input value={e.c} onChange={x => setEdit(s => ({ ...s, [rep.id]: { ...e, c: x.target.value.replace(/[^\d-]/g, "") } }))} className={`${FIELD_SM} w-16 text-center`} /> : b.carryover || "—"}</td>
            <td className="p-3 text-center tabular-nums">{b.used}</td><td className="p-3 text-center tabular-nums">{b.pending || "—"}</td><td className={`p-3 text-center font-semibold tabular-nums ${b.remaining < 0 ? NEG : "text-[var(--accent-text)]"}`}>{b.remaining}</td>
            <td className="p-3 text-center">{e ? <button type="button" onClick={() => void save(rep.id)} className={ACCENT_SM}>حفظ</button>
              : <button type="button" onClick={() => setEdit(s => ({ ...s, [rep.id]: { o: b.override === null ? "" : String(b.override), c: String(b.carryover || 0) } }))} className="text-xs font-medium text-[var(--accent-text)] hover:underline">تعديل</button>}</td></tr>; })}</tbody></table></div>
    </div>
  </div>;
}
