"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { riyadhToday } from "@/lib/fmt";
import { PLAN_STATUS, planPeriodLabel, weekStartOf } from "@/lib/plan-week-core";
import { dayName, dm, fdate, pct, StatusPill, weekRange } from "./PlanParts";
import { Shimmer, TONE } from "@/components/ui";

type Plan = { id: string; user_id: string; user_name: string; period: string; period_start: string; period_end: string; status: string; admin_note: string; items_count: number; done_count: number; pending_changes: number; created_at: string; approved_by_name: string | null };
type Detail = {
  plan: Plan; comments: Array<{ id: string; body: string; user_name: string; created_at: string }>;
  items: Array<{ id: string; planned_date: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; cls: string | null; done: boolean }>;
  change_history: Array<{ id: string; status: string; note: string; admin_note: string | null; summary: string; created_at: string; requested_by_name: string; reviewed_by_name: string | null }>;
};
const REQ: Record<string, string> = { approved: "وافق المدير", rejected: "رفض المدير", cancelled: "سحبه المندوب" };
const fdt = (t: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(t));

/** «سجل الخطط»: every plan (search, status), and one plan's visits, discussion and change history. Plans are built in «خطتي», not here. */
export default function PlanHistory({ isAdmin, initialPlanId = "" }: { isAdmin: boolean; initialPlanId?: string }) {
  const toast = useToast();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [q, setQ] = useState(""); const [status, setStatus] = useState("");
  const [id, setId] = useState(initialPlanId); const [d, setD] = useState<Detail | null>(null);
  const [comment, setComment] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { fetch("/api/plans", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j ? setPlans(j.plans) : toast("تعذر تحميل الخطط", "error")).catch(() => toast("تعذر تحميل الخطط", "error")); }, [toast]);
  const open = useCallback((pid: string) => { setD(null); fetch(`/api/plans/${pid}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j ? setD(j) : toast("تعذر فتح الخطة", "error")).catch(() => toast("تعذر فتح الخطة", "error")); }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (id) open(id); else setD(null); }, [id, open]);

  const shown = useMemo(() => (plans || []).filter(p => (!status || p.status === status) && (!q.trim() || `${p.user_name} ${p.period_start} ${PLAN_STATUS[p.status] || ""} ${p.admin_note}`.toLowerCase().includes(q.trim().toLowerCase()))), [plans, q, status]);

  async function post() {
    if (!d || comment.trim().length < 1) return;
    setBusy(true); const r = await fetch(`/api/plans/${d.plan.id}/comments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: comment.trim() }) }).catch(() => null); setBusy(false);
    if (!r?.ok) { toast("تعذر إرسال التعليق", "error"); return; }
    setComment(""); open(d.plan.id);
  }
  async function del() {
    if (!d || !confirm("حذف هذه الخطة نهائيًا؟")) return;
    setBusy(true); const r = await fetch(`/api/plans/${d.plan.id}`, { method: "DELETE" }).catch(() => null); const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(j?.error || "تعذر الحذف", "error"); return; }
    toast("حُذفت الخطة", "success"); setId(""); load();
  }

  if (id) {
    if (!d) return <Shimmer n={2} h="h-28" />;
    const p = d.plan, done = d.items.filter(i => i.done).length;
    const days = [...new Set(d.items.map(i => i.planned_date))];
    const canDelete = isAdmin || p.status !== "approved", today = riyadhToday();
    return <div className="space-y-4">
      <section className="es-card es-card-in">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setId("")} aria-label="رجوع إلى السجل" className="es-iconbtn">→</button>
          <div className="min-w-0 flex-1"><h1 className="es-card-title truncate" dir="auto">{isAdmin ? `${p.user_name} · ` : ""}خطة {planPeriodLabel(p.period)} {weekRange(p.period_start, p.period_end)}</h1>
            <div className="es-card-sub">{done} من {d.items.length} زيارة نُفّذت{p.approved_by_name ? ` · اعتمدها ${p.approved_by_name}` : ""}</div></div>
          <StatusPill status={p.status} />
        </div>
        {p.admin_note && <div className={`mt-4 rounded-2xl px-3.5 py-3 text-sm ${p.status === "approved" ? TONE.mute : TONE.bad}`}><b className="font-semibold">ملاحظة المدير:</b> <span dir="auto">{p.admin_note}</span></div>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={isAdmin ? `/plans?planId=${p.id}` : `/plans?start=${weekStartOf(p.period_start)}`} className="es-btn-soft">{isAdmin ? "فتح في خطط الفريق" : "فتح في خطتي"}</Link>
          <a href={`/api/exports/plans?id=${p.id}&format=xlsx`} className="es-btn-soft">تصدير Excel</a>
          {canDelete && <button type="button" disabled={busy} onClick={() => void del()} className="es-btn-soft text-[var(--danger)]">حذف الخطة</button>}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
        <section className="es-card es-card-in" style={{ animationDelay: "40ms" }}>
          <h2 className="es-card-title mb-3">الزيارات</h2>
          {days.length ? <div className="space-y-4">{days.map(day => <div key={day}>
            <div className="mb-1.5 text-[12.5px] text-[var(--muted)]">{dayName(day)} {dm(day)}</div>
            <ul className="space-y-1.5">{d.items.filter(i => i.planned_date === day).map(i => <li key={i.id} className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] px-3 py-2">
              <div className="min-w-0 flex-1"><Link href={`/doctors/${i.doctor_id}`} className="block truncate text-sm font-medium text-[var(--ink)] hover:underline" dir="auto">{i.doctor_name}</Link>
                <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[i.cls && `فئة ${i.cls}`, i.clinic_name, i.city].filter(Boolean).join(" · ")}</div></div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${i.done ? TONE.ok : day < today ? TONE.bad : TONE.mute}`}>{i.done ? "تمت" : day < today ? "لم تتم" : "مخططة"}</span>
            </li>)}</ul></div>)}</div> : <p className="text-sm text-[var(--muted)]">لا توجد زيارات</p>}
        </section>

        <div className="space-y-4">
          <section className="es-card es-card-in" style={{ animationDelay: "80ms" }}>
            <h2 className="es-card-title mb-3">النقاش</h2>
            <ul className="max-h-72 space-y-2 overflow-auto">{d.comments.map(c => <li key={c.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">
              <div className="text-[11.5px] text-[var(--muted)]"><b className="font-medium text-[var(--ink-soft)]">{c.user_name}</b> · {fdt(c.created_at)}</div>
              <div className="whitespace-pre-wrap text-sm text-[var(--ink)]" dir="auto">{c.body}</div></li>)}</ul>
            <div className="mt-3 flex gap-2">
              <input value={comment} onChange={e => setComment(e.target.value)} onKeyDown={e => e.key === "Enter" && void post()} placeholder="اكتب تعليقًا" aria-label="تعليق"
                className="h-11 min-w-0 flex-1 rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" />
              <button type="button" disabled={busy || !comment.trim()} onClick={() => void post()} className="es-btn-accent">إرسال</button>
            </div>
          </section>
          {d.change_history.length > 0 && <section className="es-card es-card-in" style={{ animationDelay: "120ms" }}>
            <h2 className="es-card-title mb-3">طلبات التعديل</h2>
            <ul className="space-y-2">{d.change_history.map(h => <li key={h.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px]">
              <div className="flex items-center justify-between gap-2"><span className="font-medium text-[var(--ink)]">{h.summary}</span><span className={`rounded-full px-2 py-0.5 text-[11px] ${h.status === "approved" ? TONE.ok : h.status === "rejected" ? TONE.bad : TONE.mute}`}>{(!isAdmin && h.status === "cancelled" ? "سحبتَه" : REQ[h.status]) || h.status}</span></div>
              {h.admin_note && <div className="mt-1 text-[var(--ink-soft)]" dir="auto">{h.admin_note}</div>}
              <div className="mt-1 text-[11px] text-[var(--muted)]">{h.requested_by_name} · {fdt(h.created_at)}</div></li>)}</ul>
          </section>}
        </div>
      </div>
    </div>;
  }

  if (!plans) return <Shimmer h="h-28" />;
  return <section className="es-card es-card-in">
    <h1 className="es-card-title mb-3">سجل الخطط</h1>
    <div className="flex flex-col gap-2.5 sm:flex-row">
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={isAdmin ? "بحث بالمندوب أو التاريخ" : "بحث بالتاريخ أو الملاحظة"} aria-label="بحث في الخطط"
        className="h-11 min-w-0 flex-1 rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" />
      <div className="es-tabs">{["", "pending", "approved", "needs_revision", "draft", "rejected"].map(s => <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">{s ? PLAN_STATUS[s] : "الكل"}</button>)}</div>
    </div>
    <ul className="mt-4 divide-y divide-[var(--border)]">{shown.map(p => { const r = pct(p.done_count, p.items_count);
      return <li key={p.id}><button type="button" onClick={() => setId(p.id)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-right transition hover:bg-[var(--surface-2)]">
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{isAdmin ? `${p.user_name} · ` : ""}{weekRange(p.period_start, p.period_end)}{p.period !== "weekly" ? ` · ${planPeriodLabel(p.period)}` : ""}</div>
          <div className="text-[11.5px] text-[var(--muted)]">{p.items_count} زيارة · نُفّذ {p.done_count}{r !== null ? ` (${r}%)` : ""}{p.pending_changes ? " · طلب تعديل" : ""} · {fdate(p.created_at.slice(0, 10), { day: "numeric", month: "short" })}</div></div>
        <StatusPill status={p.status} />
      </button></li>; })}</ul>
    {!shown.length && <p className="py-6 text-center text-sm text-[var(--muted)]">لا توجد خطط</p>}
  </section>;
}
