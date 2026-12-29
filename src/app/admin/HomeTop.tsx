"use client";
import Link from "next/link";
import { useState } from "react";
import { num, short } from "@/lib/fmt";
import { api } from "@/lib/api";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import Sheet, { Field, FailBox, fieldCls, btnPrimary, btnSoft } from "@/components/Sheet";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { targetRow, teamLine, type RepState } from "@/lib/home-core";
import type { Both } from "@/lib/targets-core";

/* The parts of the admin home: the sales, reps and plans details that open in a sheet, and the reps table. */

export type TeamSales = { total: { target: Both; due: Both; sales: Both }; reps: Array<{ rep_id: string; name: string; products: string[]; target: Both; target_to_date: Both; sales: Both; projected: Both | null }> };
export type ProductSales = { products: Array<{ id: string; name: string; color: string; target: Both; target_to_date: Both; sales: Both }> };
export type RepToday = { rep_id: string; rep_name: string; state: RepState; visits: number; planned: number; done: number; startedAt: string | null; lastAt: string | null; openCheckins: number; redFlags: number };
export type PlanItem = { id: string; title: string; owner: string | null; at: string; href: string };

const card = "rounded-[24px] bg-[var(--surface)] p-4 sm:p-5";
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const rel = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 60 ? `منذ ${Math.max(1, m)} د` : m < 1440 ? `منذ ${Math.floor(m / 60)} س` : m < 2880 ? "أمس" : `منذ ${Math.floor(m / 1440)} يوم`; };

/** Progress bar coloured by pace, with a tick where the month should be today. */
export function Track({ pct, due, pace, thick = false }: { pct: number | null; due: number | null; pace: number | null; thick?: boolean }) {
  return <div className={`relative overflow-hidden rounded-full bg-[var(--surface-3)] ${thick ? "h-2.5" : "h-1.5"}`}>
    <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: PACE_COLOR[paceStatus(pace)] }} />
    {due !== null && <span className="absolute inset-y-0 w-0.5 bg-[var(--ink)] opacity-40" style={{ right: `${due}%` }} />}
  </div>;
}

function Row({ name, dot, r, projected }: { name: string; dot?: string; r: ReturnType<typeof targetRow>; projected?: number | null }) {
  const projPct = projected != null && r.target > 0 ? Math.round(projected / r.target * 100) : null;
  return <li className="py-2">
    <div className="flex items-baseline justify-between gap-2 text-[13px]">
      <span className="flex min-w-0 items-center gap-2">{dot && <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />}<span className="truncate font-medium text-[var(--ink)]" dir="auto">{name}</span></span>
      <span className="flex shrink-0 items-baseline gap-2 tabular-nums text-[var(--muted)]"><span dir="ltr"><b className="font-semibold text-[var(--ink)]">{short(r.sold)}</b> / {short(r.target)}</span><b className="w-10 text-left font-semibold" style={{ color: PACE_COLOR[paceStatus(r.pace)] }}>{r.pct === null ? "—" : `${r.pct}%`}</b></span>
    </div>
    <div className="mt-1.5"><Track pct={r.pct} due={r.due} pace={r.pace} /></div>
    {projPct !== null && <div className="mt-1 text-[13px] text-[var(--ink-soft)]">متوقع آخر الشهر <b className="font-semibold tabular-nums" style={{ color: PACE_COLOR[paceStatus(projPct)] }} dir="ltr">{short(projected!)} ({projPct}%)</b></div>}
  </li>;
}

/** «المبيعات مقابل الهدف»: this month from the /sales views (lib/targets), so the numbers always match /sales. */
export function SalesDetail({ month, team, products, owner }: { month: string; team: TeamSales; products: ProductSales | null; owner: boolean }) {
  const t = teamLine(team.total, team.reps);
  const reps = team.reps.map(r => ({ id: r.rep_id, name: r.name, projected: r.projected?.amount ?? null, r: targetRow(r.target, r.sales, r.target_to_date) })).filter(x => x.r.target > 0 || x.r.sold > 0).sort((a, b) => b.r.sold - a.r.sold);
  const prods = (products?.products || []).map(p => ({ id: p.id, name: p.name, color: p.color, r: targetRow(p.target, p.sales, p.target_to_date) })).filter(x => x.r.target > 0 || x.r.sold > 0).sort((a, b) => b.r.target - a.r.target);
  return <div>
    <div className="text-[13px] text-[var(--ink-soft)]">{MONTHS[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}</div>
    <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
      <span className="es-num es-num-md tabular-nums">{num(t.sold)}</span><span className="text-[13px] text-[var(--ink-soft)]">من {num(t.target)} ر.س</span>
      <b className="mr-auto text-[20px] font-semibold tabular-nums" style={{ color: PACE_COLOR[paceStatus(t.pace)] }}>{t.pct === null ? "—" : `${t.pct}%`}</b>
    </div>
    <div className="mt-2.5"><Track pct={t.pct} due={t.due} pace={t.pace} thick /></div>
    {t.projected !== null && t.target > 0 && <div className="mt-2 text-[13px] text-[var(--ink-soft)]">بالوتيرة الحالية يُغلق الشهر عند <b className="font-semibold tabular-nums" style={{ color: PACE_COLOR[paceStatus(t.projectedPct)] }}>{num(t.projected)} ر.س ({t.projectedPct}%)</b></div>}
    {(prods.length > 0 || reps.length > 0) && <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {prods.length > 0 && <div><div className="text-[13px] font-semibold text-[var(--muted)]">حسب المنتج</div><ul className="divide-y divide-[var(--border)]">{prods.map(p => <Row key={p.id} name={p.name} dot={p.color} r={p.r} />)}</ul></div>}
      {reps.length > 0 && <div><div className="text-[13px] font-semibold text-[var(--muted)]">حسب المندوب</div><ul className="divide-y divide-[var(--border)]">{reps.map(x => <Row key={x.id} name={x.name} r={x.r} projected={x.projected} />)}</ul></div>}
    </div>}
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[14px] font-semibold">
      {/* collection is company money: it lives in «المالية» (/accounts opens it), the owner's only */}
      {owner && <Link href="/accounts" className="py-2 text-[var(--accent-text)]">التحصيل في «المالية» ‹</Link>}
      <Link href="/sales" className="py-2 text-[var(--accent-text)]">صفحة المبيعات ‹</Link>
    </div>
  </div>;
}

const DOT: Record<RepState, string> = { active: "bg-[var(--accent-strong)]", paused: "bg-[var(--warn)]", done: "bg-[var(--accent)]", idle: "bg-[var(--danger)]", off: "bg-[var(--surface-3)]" };

/** Reps expected in the field today and how many have started (first check-in or visit). */
export const startedOf = (team: RepToday[]) => ({ working: team.filter(t => t.state !== "off").length, started: team.filter(t => t.startedAt).length });

/** «المناديب اليوم»: who started (first check-in or visit), plan progress, open check-ins and the last activity; each row opens the rep. */
export function RepsTodayDetail({ team }: { team: RepToday[] }) {
  if (!team.length) return <p className="py-6 text-center text-[14px] text-[var(--ink-soft)]">لا مناديب نشطين</p>;
  const { working, started } = startedOf(team);
  const planned = team.reduce((s, t) => s + t.planned, 0), done = team.reduce((s, t) => s + t.done, 0);
  return <div>
    <div className="text-[14px] text-[var(--ink-soft)]">بدأ {started} من {working}{planned > 0 ? ` · الخطة ${done} من ${planned}` : ""}</div>
    <ul className="mt-3 space-y-0.5">{team.map(t => <li key={t.rep_id}><Link href={`/admin/reps/${t.rep_id}`} className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition hover:bg-[var(--surface-2)]">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[t.state]}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2"><span className="truncate text-sm font-medium text-[var(--ink)]">{t.rep_name}</span>
          {t.redFlags > 0 && <span className="flex items-center gap-0.5 text-[13px] font-semibold text-[var(--danger)]"><Icon name="flag" size={11} />{t.redFlags}</span>}
          {t.openCheckins > 0 && <span className="shrink-0 rounded-full bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] px-2 py-0.5 text-[13px] font-semibold text-[var(--warn)]">{t.openCheckins} حضور بلا زيارة</span>}</div>
        <div className="mt-0.5 truncate text-[13px] text-[var(--ink-soft)]">{t.startedAt ? <>بدأ <span dir="ltr">{t.startedAt}</span>{t.lastAt && t.lastAt !== t.startedAt && <> · آخر نشاط <span dir="ltr">{t.lastAt}</span></>}{t.state === "paused" && " · متوقف"}</>
          : t.state === "off" ? "إجازة أو عمل مكتبي" : <span className="text-[var(--danger)]">لم يبدأ بعد</span>}</div>
      </div>
      <span className="w-14 shrink-0 text-left text-[13px] tabular-nums text-[var(--ink)]">{t.planned ? <span dir="ltr"><b className="font-semibold">{t.done}</b><span className="text-[var(--muted)]">/{t.planned}</span></span> : <span className="text-[13px] text-[var(--ink-soft)]">{t.visits} زيارة</span>}</span>
    </Link></li>)}</ul>
    <Link href="/admin/reps" className="mt-2 inline-block py-2 text-[14px] font-semibold text-[var(--accent-text)]">صفحة المناديب ‹</Link>
  </div>;
}

/** The sheet «خطط بانتظار اعتمادك»: approve in one tap; rejecting or sending back asks for a reason (PATCH /api/plans/[id], the plans page's own flow). */
export function PlansSheet({ items, onClose, onDone }: { items: PlanItem[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [gone, setGone] = useState<string[]>([]); const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<PlanItem | null>(null);
  const shown = items.filter(i => !gone.includes(i.id));
  const decide = async (it: PlanItem, status: "approved" | "rejected" | "needs_revision", note = "") => {
    const r = await api(`/api/plans/${it.id}`, { method: "PATCH", body: { status, admin_note: note } });
    if (!r.ok) return r.error;
    setGone(g => [...g, it.id]); return null;
  };
  async function approve(list: PlanItem[]) {
    setBusy(list.length > 1 ? "all" : list[0].id); let ok = 0; const errs: string[] = [];
    for (const it of list) { const e = await decide(it, "approved"); if (e) errs.push(e); else ok++; }
    setBusy("");
    if (ok) toast(ok === 1 ? "اعتُمدت الخطة" : `اعتُمدت ${ok} خطط`, "success");
    if (errs.length) toast(errs[0], "error");
    onDone();
  }
  // the reason has its own sheet in place of the list, so Escape closes one of them only
  if (ask) return <RejectPlan it={ask} onClose={() => setAsk(null)} decide={decide} onDone={msg => { setAsk(null); toast(msg, "success"); onDone(); }} />;
  return <Sheet title="خطط بانتظار اعتمادك" onClose={onClose} footer={<>
    {shown.length > 1 && <button type="button" disabled={!!busy} onClick={() => void approve(shown)} className={`${btnPrimary} flex-1`}>{busy === "all" ? "جارٍ الاعتماد…" : `اعتماد الكل (${shown.length})`}</button>}
    <button type="button" className={`${btnSoft} ${shown.length > 1 ? "" : "flex-1"}`} onClick={onClose}>إغلاق</button></>}>
    {!shown.length && <p className="py-6 text-center text-[14px] text-[var(--ink-soft)]">لا خطط تنتظر اعتمادك</p>}
    <ul className="divide-y divide-[var(--border)]">{shown.map(it => <li key={it.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <Link href={it.href} className="min-w-0 flex-1"><div className="truncate text-[15px] font-semibold text-[var(--ink)]">{it.owner}</div><div className="text-[13px] text-[var(--ink-soft)]" dir="auto">{it.title} · {rel(it.at)}</div></Link>
      <div className="flex shrink-0 gap-1.5">
        <button type="button" disabled={!!busy} onClick={() => void approve([it])} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[var(--accent-ink)] disabled:opacity-50"><Icon name="check" size={14} />{busy === it.id ? "…" : "اعتماد"}</button>
        <button type="button" disabled={!!busy} onClick={() => setAsk(it)} className="min-h-11 rounded-xl bg-[var(--surface-2)] px-3.5 text-[13px] font-semibold text-[var(--danger)] hover:bg-[var(--surface-3)] disabled:opacity-50">رفض</button>
      </div>
    </li>)}</ul>
  </Sheet>;
}

/** The reason goes to the rep with the decision; «طلب تعديل» sends the plan back to him instead of closing it. */
function RejectPlan({ it, onClose, decide, onDone }: { it: PlanItem; onClose: () => void; decide: (it: PlanItem, s: "rejected" | "needs_revision", note: string) => Promise<string | null>; onDone: (msg: string) => void }) {
  const [note, setNote] = useState(""); const [err, setErr] = useState(""); const [fail, setFail] = useState(""); const [busy, setBusy] = useState("");
  const go = async (s: "rejected" | "needs_revision") => {
    if (note.trim().length < 3) { setErr(s === "rejected" ? "اكتب سبب الرفض" : "اكتب المطلوب تعديله"); return; }
    setErr(""); setFail(""); setBusy(s); const e = await decide(it, s, note.trim()); setBusy("");
    if (e) setFail(e); else onDone(s === "rejected" ? `رُفضت خطة ${it.owner || ""}` : `أُعيدت الخطة إلى ${it.owner || "المندوب"} للتعديل`);
  };
  return <Sheet title={`خطة ${it.owner || ""}`} onClose={onClose} footer={<>
    <button type="button" disabled={!!busy} className={`${btnPrimary} flex-1 !bg-[var(--danger)]`} onClick={() => void go("rejected")}>{busy === "rejected" ? "جارٍ الإرسال…" : "رفض الخطة"}</button>
    <button type="button" disabled={!!busy} className={btnSoft} onClick={() => void go("needs_revision")}>{busy === "needs_revision" ? "جارٍ الإرسال…" : "طلب تعديل"}</button></>}>
    <p className="text-[13px] text-[var(--ink-soft)]" dir="auto">{it.title}</p>
    <div className="mt-3"><Field label="السبب" error={err} hint="يصل إلى المندوب مع القرار">
      <textarea value={note} onChange={e => { setNote(e.target.value); setErr(""); }} aria-invalid={!!err} rows={3} maxLength={1000} className={fieldCls} autoFocus /></Field></div>
    <FailBox text={fail} />
  </Sheet>;
}

/** The state of a pace in words, on the one scale (lib/pace-rules). */
export const STATE_AR = { good: "على المسار", warn: "يحتاج متابعة", bad: "متأخر", none: "—" } as const;
export function PaceTag({ pct }: { pct: number | null }) {
  const s = paceStatus(pct);
  return <span className="shrink-0 whitespace-nowrap text-[13px] font-semibold" style={{ color: s === "none" ? "var(--ink-soft)" : PACE_COLOR[s] }}>{STATE_AR[s]}</span>;
}

/** «المناديب»: one row per rep — this month's sales against his target and today's visits; a card per rep on phones. */
export function RepsTable({ sales, today }: { sales: TeamSales | null; today: RepToday[] }) {
  const ids = [...new Set([...(sales?.reps ?? []).map(r => r.rep_id), ...today.map(r => r.rep_id)])];
  const rows = ids.map(id => { const s = sales?.reps.find(r => r.rep_id === id), t = today.find(r => r.rep_id === id); return { id, name: s?.name ?? t!.rep_name, products: s?.products ?? [], r: s ? targetRow(s.target, s.sales, s.target_to_date) : null, t }; })
    .sort((a, b) => (b.r?.sold ?? 0) - (a.r?.sold ?? 0));
  const cols = "sm:grid sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_4.5rem_5.5rem] sm:items-center sm:gap-3";
  return <section id="dash-team" className={`${card} scroll-mt-24`} aria-labelledby="team-h">
    <h2 id="team-h" className="text-[17px] font-semibold text-[var(--ink)]">المناديب</h2>
    {!rows.length ? <p className="py-6 text-center text-[14px] text-[var(--ink-soft)]">لا مناديب نشطين</p> : <>
      <div className={`mt-2 hidden text-[13px] text-[var(--ink-soft)] ${cols}`} aria-hidden><span>المندوب</span><span>المحقق من الهدف</span><span>زيارات اليوم</span><span>الحالة</span></div>
      <ul className="mt-1 divide-y divide-[var(--border)]">{rows.map(x => <li key={x.id} className={`py-2.5 ${cols}`}>
        <Link href={`/admin/reps/${x.id}`} className="flex min-h-11 min-w-0 flex-col justify-center rounded-lg hover:opacity-80"><span className="truncate text-[15px] font-semibold text-[var(--ink)]">{x.name}</span>{x.products.length > 0 && <span className="truncate text-[13px] text-[var(--ink-soft)]" dir="auto">{x.products.join(" · ")}</span>}</Link>
        <div className="mt-1 text-[14px] tabular-nums text-[var(--ink-soft)] sm:mt-0">{x.r ? <><span dir="ltr"><b className="font-semibold text-[var(--ink)]">{short(x.r.sold)}</b>{x.r.target > 0 && <> / {short(x.r.target)}</>}</span>{x.r.pct !== null ? <b className="ms-2 font-semibold text-[var(--ink)]">{x.r.pct}%</b> : <span className="ms-2">بلا هدف</span>}
          {x.r.pct !== null && <div className="mt-1.5"><Track pct={x.r.pct} due={x.r.due} pace={x.r.pace} /></div>}</> : "—"}</div>
        <div className="mt-2 flex items-center justify-between gap-2 sm:contents">
          <span className="text-[14px] tabular-nums text-[var(--ink)]"><span className="text-[var(--ink-soft)] sm:hidden">زيارات اليوم: </span>{!x.t ? "—" : x.t.planned ? <span dir="ltr">{x.t.done}/{x.t.planned}</span> : x.t.visits}</span>
          <PaceTag pct={x.r?.pace ?? null} />
        </div>
      </li>)}</ul></>}
  </section>;
}
