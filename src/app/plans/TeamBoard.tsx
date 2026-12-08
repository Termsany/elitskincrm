"use client";
import { Icon } from "@/components/Icon";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import type { RepWeek, TeamWeek } from "@/lib/plan-week";
import type { PlanDiff as Diff, PlanItemLike } from "@/lib/plan-diff";
import { addDays, weekStartOf } from "@/lib/plan-week-core";
import { Checks, dayName, dayShort, dm, pct, PlanDiff, rateTone, StatusPill, weekRange } from "./PlanParts";
import { Shimmer, TONE } from "@/components/ui";
import { VisitRow, weekStatus } from "./WeekBoard";

type Row = TeamWeek["board"][number];
type Detail = { change_request: { id: string; note: string; requested_by_name: string; diff: Diff<PlanItemLike> } | null };

function Nav({ start, end, go }: { start: string; end: string; go: (s: string) => void }) {
  return <div className="flex items-center gap-1.5">
    <button type="button" aria-label="الأسبوع السابق" onClick={() => go(addDays(start, -7))} className="es-iconbtn"><Icon name="chevron-right" size={18} /></button>
    <span className="min-w-[6.5rem] text-center text-[12.5px] text-[var(--ink-soft)]">{weekRange(start, end)}</span>
    <button type="button" aria-label="الأسبوع التالي" onClick={() => go(addDays(start, 7))} className="es-iconbtn"><Icon name="chevron-left" size={18} /></button>
  </div>;
}

/** A day cell coloured by achievement (done / planned); future days stay neutral. */
function Cell({ d, today }: { d: Row["days"][number]; today: string }) {
  const p = pct(d.done, d.planned), past = d.date <= today;
  return <div title={`${dayName(d.date)} ${dm(d.date)}: ${d.done}/${d.planned}`} className={`flex h-11 min-w-0 flex-col items-center justify-center rounded-xl text-[10.5px] leading-tight ${past && d.planned ? rateTone(p) : TONE.mute} ${d.date === today ? "ring-1 ring-[var(--ink-soft)]" : ""}`}>
    <span className="opacity-80">{dayShort(d.date)}</span><b className="font-semibold tabular-nums">{d.planned ? `${d.done}/${d.planned}` : "—"}</b>
  </div>;
}

/** Admin: one rep's week day by day, the decision on a plan waiting for approval, and his change request as a diff. */
function RepDetail({ rep, start, team, back, reload, goWeek }: { rep: Row; start: string; team: TeamWeek; back: () => void; reload: () => void; goWeek: (s: string) => void }) {
  const toast = useToast();
  const [w, setW] = useState<RepWeek | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState(""); const [busy, setBusy] = useState("");
  const pending = w && team.plansPending.find(p => p.user_id === rep.id && w.plans.some(x => x.id === p.id));
  const elsewhere = w && team.plansPending.find(p => p.user_id === rep.id && !w.plans.some(x => x.id === p.id));
  const reqPlan = team.requests.find(r => r.rep_id === rep.id)?.plan_id;
  const load = useCallback(() => {
    fetch(`/api/plans/week?repId=${rep.id}&start=${start}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j ? setW(j) : toast("تعذر تحميل الخطة", "error")).catch(() => toast("تعذر تحميل الخطة", "error"));
    if (reqPlan) fetch(`/api/plans/${reqPlan}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(setDetail).catch(() => {}); else setDetail(null);
  }, [rep.id, start, reqPlan, toast]);
  useEffect(() => { load(); }, [load]);

  async function call(url: string, body: unknown, ok: string, key: string) {
    setBusy(key);
    const r = await api(url, { method: "PATCH", body }); setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(ok, "success"); setNote(""); reload(); load();
  }
  const decide = (status: "approved" | "needs_revision" | "rejected") => {
    if (status !== "approved" && note.trim().length < 3) { toast(status === "rejected" ? "اكتب سبب الرفض" : "اكتب المطلوب تعديله", "error"); return; }
    void call(`/api/plans/${pending!.id}`, { status, admin_note: note.trim() }, status === "approved" ? "اعتُمدت الخطة" : status === "rejected" ? "رُفضت الخطة" : "أُعيدت الخطة إلى المندوب", status);
  };
  const review = (id: string, ok: boolean) => {
    void call(`/api/agenda/requests/${id}`, { status: ok ? "approved" : "rejected", note: note.trim() }, ok ? "تمت الموافقة على التعديل" : "رُفض التعديل", id);
  };

  const days = w ? w.days.filter(d => !d.closed || d.count) : [];
  const req = detail?.change_request;
  const noteBox = <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="ملاحظة للمندوب" aria-label="ملاحظة للمندوب"
    className="mt-3 w-full resize-none rounded-2xl bg-[var(--field)] px-3.5 py-2.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" />;

  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={back} aria-label="رجوع إلى الفريق" className="es-iconbtn">→</button>
        <div className="min-w-0 flex-1"><h1 className="es-card-title truncate" dir="auto">{rep.name}</h1><div className="es-card-sub">خطة أسبوع {weekRange(team.start, team.end)}</div></div>
        <StatusPill status={w ? weekStatus(w.plans) : rep.status} />
      </div>
      {w && <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div><div className="text-[12px] text-[var(--muted)]">نُفّذ</div><div className="flex items-baseline"><span className="es-num es-num-md">{w.kpi.done}</span><span className="es-unit">من {w.kpi.planned} زيارة</span></div>{w.kpi.planned > 0 && <div className="text-[12px] tabular-nums text-[var(--muted)]">{pct(w.kpi.done, w.kpi.planned)}%</div>}</div>
        {w.kpi.missed > 0 && <div><div className="text-[12px] text-[var(--muted)]">فائتة</div><span className="es-num es-num-md text-[var(--danger)]">{w.kpi.missed}</span></div>}
        {w.kpi.unplanned > 0 && <div><div className="text-[12px] text-[var(--muted)]">خارج الخطة</div><span className="es-num es-num-md">{w.kpi.unplanned}</span></div>}
      </div>}
    </section>

    {elsewhere && <button type="button" onClick={() => goWeek(weekStartOf(elsewhere.ps))} className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-sm ${TONE.warn}`}>
      <span>خطة أسبوع {weekRange(elsewhere.ps, elsewhere.pe)} بانتظار الاعتماد</span><span aria-hidden><Icon name="chevron-left" size={16} /></span></button>}

    {(pending || req) && <section className="es-card es-card-in" style={{ animationDelay: "40ms" }}>
      {pending && <>
        <h2 className="es-card-title">بانتظار الاعتماد · {pending.visits} زيارة</h2>
        <div className="mt-3"><Checks checks={pending.checks} /></div>
      </>}
      {req && <div className={pending ? "mt-5" : ""}>
        <h2 className="es-card-title">طلب تعديل على الخطة المعتمدة</h2>
        {req.note && <p className="mt-1 text-[12.5px] text-[var(--ink-soft)]" dir="auto">{req.note}</p>}
        <div className="mt-3"><PlanDiff diff={req.diff} /></div>
      </div>}
      {noteBox}
      <div className="mt-3 flex flex-wrap gap-2">
        {pending && <>
          <button type="button" disabled={!!busy} onClick={() => decide("approved")} className="es-btn-accent flex-1 sm:flex-none">اعتماد الخطة</button>
          <button type="button" disabled={!!busy} onClick={() => decide("needs_revision")} className="es-btn-soft">طلب تعديل</button>
          <button type="button" disabled={!!busy} onClick={() => decide("rejected")} className="es-btn-soft text-[var(--danger)]">رفض</button>
        </>}
        {req && !pending && <>
          <button type="button" disabled={!!busy} onClick={() => review(req.id, true)} className="es-btn-accent flex-1 sm:flex-none">موافقة على التعديل</button>
          <button type="button" disabled={!!busy} onClick={() => review(req.id, false)} className="es-btn-soft text-[var(--danger)]">رفض التعديل</button>
        </>}
      </div>
    </section>}

    {!w ? <Shimmer n={2} h="h-28" /> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {days.map((d, i) => { const items = w.items.filter(x => x.date === d.date);
        return <section key={d.date} className="es-card es-card-in !p-4" style={{ animationDelay: `${60 + i * 30}ms` }}>
          <div className="mb-3 flex items-center gap-2"><h2 className="es-card-title flex-1">{dayName(d.date)} {dm(d.date)}</h2>
            {d.opened && <span className={`rounded-full px-2 py-0.5 text-[11px] ${TONE.mute}`}>يوم إضافي</span>}
            <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums ${d.date <= w.today && d.count ? rateTone(pct(d.done, d.count)) : TONE.mute}`}>{d.done}/{d.count}</span></div>
          {items.length ? <ul className="space-y-2">{items.map(it => <VisitRow key={it.id} it={it} />)}</ul> : <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-center text-sm text-[var(--muted)]">لا توجد زيارات</p>}
        </section>; })}
    </div>}
  </div>;
}

/** Admin: «خطط الفريق» — each rep's status and achievement today and through the week; tap a rep to review his plan. */
export default function TeamBoard({ initialStart = "", initialRep = "" }: { initialStart?: string; initialRep?: string }) {
  const toast = useToast();
  const router = useRouter();
  const [start, setStart] = useState(initialStart);
  const [t, setT] = useState<TeamWeek | null>(null);
  const [repId, setRepId] = useState(initialRep);
  const load = useCallback(() => {
    fetch(`/api/plans/team${start ? `?start=${start}` : ""}`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j ? setT(j) : toast("تعذر تحميل خطط الفريق", "error")).catch(() => toast("تعذر تحميل خطط الفريق", "error"));
  }, [start, toast]);
  useEffect(() => { load(); }, [load]);
  const url = (s: string, r: string) => router.replace(`/plans?${new URLSearchParams({ ...(s ? { start: s } : {}), ...(r ? { repId: r } : {}) })}`, { scroll: false });
  const go = (s: string) => { setStart(s); url(s, repId); };
  const pick = (r: string) => { setRepId(r); url(start, r); window.scrollTo({ top: 0 }); };

  if (!t) return <Shimmer h="h-28" />;
  const rep = t.board.find(b => b.id === repId);
  if (rep) return <RepDetail rep={rep} start={t.start} team={t} back={() => pick("")} reload={load} goWeek={go} />;
  const k = t.kpi, todayPct = pct(k.todayDone, k.todayPlanned), weekPct = pct(k.done, k.planned);
  const waiting = new Set([...t.plansPending.map(p => p.user_id), ...t.requests.map(r => r.rep_id)]);

  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <div className="flex flex-wrap items-center gap-2"><h1 className="es-card-title flex-1">خطط الفريق</h1><Nav start={t.start} end={t.end} go={go} /></div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div><div className="text-[12px] text-[var(--muted)]">اليوم</div><div className="flex items-baseline"><span className="es-num es-num-md">{todayPct ?? "—"}</span>{todayPct !== null && <span className="es-unit">%</span>}</div>{todayPct !== null && <div className="text-[11.5px] tabular-nums text-[var(--muted)]">{k.todayDone} من {k.todayPlanned} زيارة</div>}</div>
        <div><div className="text-[12px] text-[var(--muted)]">الأسبوع</div><div className="flex items-baseline"><span className="es-num es-num-md">{weekPct ?? "—"}</span>{weekPct !== null && <span className="es-unit">%</span>}</div>{weekPct !== null && <div className="text-[11.5px] tabular-nums text-[var(--muted)]">{k.done} من {k.planned} زيارة</div>}</div>
        <div><div className="text-[12px] text-[var(--muted)]">خطط معتمدة</div><div className="flex items-baseline"><span className="es-num es-num-md">{k.approved}</span><span className="es-unit">من {k.reps}</span></div></div>
        <div><div className="text-[12px] text-[var(--muted)]">بانتظار قرارك</div><div className="flex items-baseline"><span className={`es-num es-num-md ${k.pending ? "text-[var(--warn)]" : ""}`}>{k.pending}</span></div></div>
      </div>
    </section>

    <section className="es-card es-card-in !px-2 !py-2 sm:!px-3" style={{ animationDelay: "60ms" }}>
      <ul className="divide-y divide-[var(--border)]">{t.board.map(r => {
        const tp = r.today ? pct(r.today.done, r.today.planned) : null, wp = pct(r.done, r.planned);
        return <li key={r.id}>
          <button type="button" onClick={() => pick(r.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-2xl px-2.5 py-3 text-right transition hover:bg-[var(--surface-2)] lg:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,2fr)]">
            <div className="min-w-0"><div className="flex items-center gap-2"><b className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.name}</b>{waiting.has(r.id) && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--warn)]" aria-label="بانتظار قرارك" />}</div>
              <div className="mt-1"><StatusPill status={r.status} /></div></div>
            {r.planned > 0 && <div className="flex gap-4 text-center">
              <div><div className="text-[11px] text-[var(--muted)]">اليوم</div><b className={`text-sm font-semibold tabular-nums ${tp === null ? "text-[var(--muted)]" : ""}`}>{r.today?.planned ? `${tp}%` : "—"}</b><div className="text-[10.5px] tabular-nums text-[var(--muted)]">{r.today?.planned ? `${r.today.done}/${r.today.planned}` : ""}</div></div>
              <div><div className="text-[11px] text-[var(--muted)]">الأسبوع</div><b className="text-sm font-semibold tabular-nums">{wp === null ? "—" : `${wp}%`}</b><div className="text-[10.5px] tabular-nums text-[var(--muted)]">{r.done}/{r.planned}</div></div>
            </div>}
            {r.planned > 0 && <div className="col-span-2 grid gap-1 lg:col-span-1" style={{ gridTemplateColumns: `repeat(${Math.max(5, r.days.length)}, minmax(0, 1fr))` }}>{r.days.map(d => <Cell key={d.date} d={d} today={t.today} />)}</div>}
          </button>
        </li>; })}</ul>
      {!t.board.length && <p className="p-6 text-center text-sm text-[var(--muted)]">لا يوجد مناديب</p>}
    </section>
  </div>;
}
