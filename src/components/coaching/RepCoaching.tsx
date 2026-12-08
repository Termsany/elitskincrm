"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { LEVELS } from "@/lib/coaching-core";
import type { RepCoaching as Data } from "@/lib/coaching";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, Empty, FIELD_SM, Pill, Section, SOFT_SM } from "@/components/ui";
import { ActionState, day, Delta, LevelPill, RideState, shortDay, TrendLine } from "./CoachingParts";

const isOpen = (s: string) => s === "pending" || s === "in_progress";

/** A rep's coaching: the rides, each competency across rides and the agreed actions. `repId` set = a coach's view (he can open a new ride). */
export default function RepCoaching({ data, repId }: { data: Data; repId?: string }) {
  const [tab, setTab] = useState<"open" | "closed">("open");
  const shared = data.rides.filter(r => r.status === "shared").length;
  const acts = data.actions.filter(a => tab === "open" ? isOpen(a.status) : !isOpen(a.status));
  const open = data.actions.filter(a => isOpen(a.status)).length;
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
    <div className="space-y-4">
      <Section title="المرافقات الميدانية" actions={repId ? <NewRide repId={repId} /> : undefined}>
        {!data.rides.length ? <Empty icon="trophy" title={repId ? "لا مرافقات بعد" : "لا تقارير مرافقة بعد"} />
          : <ul className="divide-y divide-[var(--border)]">{data.rides.map(r => <li key={r.id}>
            <Link href={`/coaching/${r.id}`} className="flex items-center gap-3 rounded-2xl px-1.5 py-3 transition hover:bg-[var(--surface-2)]">
              <div className="w-11 shrink-0 text-center"><b className="block text-[17px] font-light leading-none tabular-nums text-[var(--ink)]">{Number(r.date.slice(8, 10))}</b><span className="text-[10.5px] text-[var(--muted)]">{day(r.date, { month: "short" })}</span></div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5"><span className="text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{repId ? r.coach : "مع " + r.coach}</span><RideState status={r.status} ack={r.acknowledged_at} mine={!repId} /></div>
                <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">{[r.visits ? `${r.visits} زيارة` : "", r.avg !== null ? `الكفاءات ${r.avg} من 4` : "", r.actions ? `${r.actions - r.open} من ${r.actions} إجراء مُنجز` : ""].filter(Boolean).join(" · ") || "—"}</div>
              </div>
              {r.overall ? <LevelPill n={r.overall} /> : null}
              <Icon name="chevron-left" size={16} className="shrink-0 text-[var(--muted)]" />
            </Link></li>)}</ul>}
      </Section>
      <Section title="الإجراءات المتفق عليها" actions={<div className="es-tabs">
        <button type="button" aria-pressed={tab === "open"} onClick={() => setTab("open")} className="es-tabpill">مفتوحة {open}</button>
        <button type="button" aria-pressed={tab === "closed"} onClick={() => setTab("closed")} className="es-tabpill">مغلقة {data.actions.length - open}</button></div>}>
        {!acts.length ? <p className="py-3 text-center text-[13px] text-[var(--muted)]">{tab === "open" ? "لا إجراءات مفتوحة" : "لا إجراءات مغلقة"}</p>
          : <ul className="space-y-2">{acts.map(a => <li key={a.id}><Link href={`/tasks?view=full&task=${a.id}`} className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-3 transition hover:bg-[var(--surface-3)]">
            <div className="min-w-0 flex-1"><div className="text-[13px] text-[var(--ink)]" dir="auto">{a.title}</div><div className="mt-0.5 text-[11px] tabular-nums text-[var(--muted)]">{a.due ? `الموعد ${shortDay(a.due)}` : ""}{a.date ? ` · مرافقة ${shortDay(a.date)}` : ""}</div></div>
            <ActionState status={a.status} />
          </Link></li>)}</ul>}
      </Section>
    </div>
    <Section title="تطور الكفاءات" sub={shared ? `عبر ${shared} ${shared > 2 ? "مرافقات" : "مرافقة"} مُرسَلة؛ الأقدم يمينًا` : undefined}>
      {!shared ? <Empty icon="sales" title="يظهر التطور بعد أول تقرير مُرسَل" />
        : <ul className="divide-y divide-[var(--border)]">{data.trends.map(t => <li key={t.key} className="py-2.5">
          <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)]">{t.label}</span><Delta d={t.delta} />
            {t.latest ? <span className="shrink-0 text-[11.5px] font-medium text-[var(--ink-soft)]">{LEVELS[t.latest]}</span> : <Pill>لم تُلاحظ</Pill>}</div>
          {t.points.length > 0 && <div className="mt-1"><TrendLine t={t} /></div>}
        </li>)}</ul>}
    </Section>
  </div>;
}

/** The coach opens a ride on one of the rep's recent visit days (or another day within 90 days). */
function NewRide({ repId }: { repId: string }) {
  const toast = useToast(); const router = useRouter();
  const [days, setDays] = useState<Array<{ day: string; visits: number }> | null>(null);
  const [pick, setPick] = useState(""); const [busy, setBusy] = useState(false);
  async function open() {
    const r = await api<{ days: Array<{ day: string; visits: number }> }>(`/api/coaching?view=days&rep=${repId}`);
    if (!r.ok) { toast(r.error, "error"); return; }
    setDays(r.data.days); setPick(r.data.days[0]?.day || "");
  }
  async function create() {
    setBusy(true); const r = await api<{ id: string }>("/api/coaching", { body: { repId, day: pick } }); setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    router.push(`/coaching/${r.data.id}`);
  }
  if (!days) return <button type="button" onClick={() => void open()} className={ACCENT_SM}><Icon name="new-visit" size={15} />مرافقة جديدة</button>;
  return <div className="es-fade flex flex-wrap items-center gap-1.5">
    {days.length ? <select value={pick} onChange={e => setPick(e.target.value)} aria-label="يوم المرافقة" className={FIELD_SM}>
      {days.map(d => <option key={d.day} value={d.day}>{shortDay(d.day)} · {d.visits} زيارة</option>)}</select>
      : <input type="date" value={pick} onChange={e => setPick(e.target.value)} aria-label="يوم المرافقة" className={FIELD_SM} />}
    <button type="button" disabled={!pick || busy} onClick={() => void create()} className={ACCENT_SM}>بدء</button>
    <button type="button" onClick={() => setDays(null)} className={SOFT_SM}>إلغاء</button>
  </div>;
}
