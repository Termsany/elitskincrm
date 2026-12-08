"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { addDays } from "@/lib/fmt";
import { COMPETENCIES, LEVELS, MAX_ACTIONS, scoreAverage, shareProblem, type Action, type Scores } from "@/lib/coaching-core";
import type { RideDetail } from "@/lib/coaching";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, AREA, ClassMark, DANGER_SM, FIELD, Pill, Section, SOFT_SM } from "@/components/ui";
import { ActionState, day, LevelPill, RideState, shortDay } from "./CoachingParts";

const LEVEL_ON: Record<number, string> = {
  1: "bg-[var(--danger)] text-[var(--surface)]", 2: "bg-[var(--warn)] text-[var(--surface)]", 3: "bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-[var(--accent-strong)]", 4: "bg-[var(--accent)] text-[var(--accent-ink)]",
};

/** A coaching ride: the coach writes it (visits attended, competencies, notes, agreed actions) and shares it; the rep reads it and confirms. */
export default function RideClient({ ride, today }: { ride: RideDetail; today: string }) {
  const toast = useToast(); const router = useRouter();
  const draft = ride.status === "draft", edit = ride.editable;
  const [visits, setVisits] = useState(() => new Set(ride.visits.filter(v => v.linked).map(v => v.id)));
  const [scores, setScores] = useState<Scores>(ride.scores);
  const [overall, setOverall] = useState<number | null>(ride.overall);
  const [strengths, setStrengths] = useState(ride.strengths); const [development, setDevelopment] = useState(ride.development);
  const [actions, setActions] = useState<Action[]>(ride.actions);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState("");
  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
  const avg = scoreAverage(scores);
  const problem = draft ? shareProblem({ overall, scores, actions: actions.filter(a => a.title.trim()) }) : null;

  async function save(quiet = false) {
    const body = { visitIds: [...visits], scores: Object.fromEntries(COMPETENCIES.map(c => [c.key, scores[c.key] ?? null])), overall, strengths, development, ...(draft ? { actions: actions.filter(a => a.title.trim()) } : {}) };
    const r = await api(`/api/coaching/${ride.id}`, { method: "PATCH", body });
    if (!r.ok) { toast(r.error, "error"); return false; }
    setDirty(false); if (!quiet) { toast("حُفظ التقرير", "success"); router.refresh(); }
    return true;
  }
  async function act(kind: string, run: () => Promise<boolean>) { setBusy(kind); try { await run(); } finally { setBusy(""); } }
  const share = () => act("share", async () => {
    if (!(await save(true))) return false;
    const r = await api(`/api/coaching/${ride.id}`, { body: { action: "share" } });
    if (!r.ok) { toast(r.error, "error"); return false; }
    toast("أُرسل التقرير إلى المندوب وأُنشئت الإجراءات مهامَّ له", "success"); router.refresh(); return true;
  });
  const remove = () => act("delete", async () => {
    if (!confirm("حذف هذه المسودة؟")) return false;
    const r = await api(`/api/coaching/${ride.id}`, { method: "DELETE" });
    if (!r.ok) { toast(r.error, "error"); return false; }
    router.push(`/admin/reps/${ride.rep_id}?tab=coaching`); return true;
  });
  const ack = () => act("ack", async () => {
    const r = await api(`/api/coaching/${ride.id}`, { body: { action: "ack" } });
    if (!r.ok) { toast(r.error, "error"); return false; }
    toast("سُجّل اطّلاعك على التقرير", "success"); router.refresh(); return true;
  });

  const back = ride.isRep ? "/coaching" : `/admin/reps/${ride.rep_id}?tab=coaching`;
  return <div className="mx-auto max-w-4xl space-y-4 pb-24">
    <section className="es-card es-card-in">
      <Link href={back} className="inline-flex items-center gap-1 text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)]"><Icon name="chevron-right" size={14} />{ride.isRep ? "تطويري" : ride.rep_name}</Link>
      <div className="mt-2 flex flex-wrap items-start gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="trophy" size={22} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold text-[var(--ink)]">المرافقة الميدانية</h1>
          <div className="mt-0.5 text-[12.5px] text-[var(--muted)]"><span dir="auto">{ride.rep_name}</span> · {day(ride.ride_date)} · مع <span dir="auto">{ride.coach_name}</span></div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5"><RideState status={ride.status} ack={ride.acknowledged_at} mine={ride.isRep} />
            {ride.acknowledged_at && <span className="text-[11.5px] tabular-nums text-[var(--muted)]">{shortDay(ride.acknowledged_at)}</span>}
            {avg !== null && <Pill>متوسط الكفاءات {avg} من 4</Pill>}</div>
        </div>
        {ride.isRep && !ride.acknowledged_at && <button type="button" disabled={!!busy} onClick={() => void ack()} className="es-btn-accent"><Icon name="check" size={16} />{busy === "ack" ? "جارٍ الحفظ…" : "اطّلعت"}</button>}
      </div>
    </section>

    <Section title="الزيارات التي حضرها المدرب">
      {!ride.visits.length ? <p className="text-[13px] text-[var(--muted)]">{edit ? "لم يسجّل المندوب زيارات في هذا اليوم" : "لم تُحدَّد زيارات"}</p>
        : <ul className="grid gap-2 sm:grid-cols-2">{ride.visits.map(v => { const on = visits.has(v.id); const body = <>
          <span className="w-11 shrink-0 text-[13px] font-medium tabular-nums text-[var(--ink)]">{v.hm}</span>
          <ClassMark cls={v.cls} size="sm" fallback="C" />
          <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{v.doctor}</span><span className="block truncate text-[11px] text-[var(--muted)]" dir="auto">{v.clinic || "—"}</span></span>
          {v.rating && <span className="shrink-0 text-[11px] text-[var(--warn)]" title="تقييم الزيارة">{"★".repeat(v.rating)}</span>}
          {edit && <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-3)] text-transparent"}`}><Icon name="check" size={13} /></span>}
        </>;
          return <li key={v.id}>{edit
            ? <button type="button" aria-pressed={on} onClick={() => touch(setVisits)(new Set(on ? [...visits].filter(x => x !== v.id) : [...visits, v.id]))}
                className={`flex w-full items-center gap-2.5 rounded-2xl p-2.5 text-right transition ${on ? "bg-[var(--accent-soft)]" : "bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"}`}>{body}</button>
            : ride.isRep ? <div className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] p-2.5">{body}</div>
            : <Link href={`/visits?visit=${v.id}`} className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] p-2.5 hover:bg-[var(--surface-3)]">{body}</Link>}</li>; })}</ul>}
    </Section>

    <Section title="الكفاءات">
      <ul className="divide-y divide-[var(--border)]">{COMPETENCIES.map(c => { const v = scores[c.key] ?? null; return <li key={c.key} className={`flex gap-2 py-2.5 ${edit ? "flex-col sm:flex-row sm:items-center" : "items-center"}`}>
        <span className="min-w-0 flex-1 text-[13.5px] text-[var(--ink)]">{c.label}</span>
        {edit ? <div className="grid grid-cols-4 gap-1 sm:w-[26rem]" role="radiogroup" aria-label={c.label}>{[1, 2, 3, 4].map(l =>
          <button key={l} type="button" role="radio" aria-checked={v === l} onClick={() => touch(setScores)({ ...scores, [c.key]: v === l ? undefined : l })}
            className={`min-h-10 rounded-xl px-1 text-[12px] font-medium transition ${v === l ? LEVEL_ON[l] : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{LEVELS[l]}</button>)}</div>
          : <LevelPill n={v} />}
      </li>; })}</ul>
    </Section>

    <div className="grid gap-4 lg:grid-cols-2">
      <Section title="نقاط القوة">{edit ? <textarea value={strengths} onChange={e => touch(setStrengths)(e.target.value)} rows={4} maxLength={2000} aria-label="نقاط القوة" className={AREA} dir="auto" />
        : <p className="whitespace-pre-wrap text-[13.5px] leading-7 text-[var(--ink)]" dir="auto">{ride.strengths || "—"}</p>}</Section>
      <Section title="مجالات التطوير">{edit ? <textarea value={development} onChange={e => touch(setDevelopment)(e.target.value)} rows={4} maxLength={2000} aria-label="مجالات التطوير" className={AREA} dir="auto" />
        : <p className="whitespace-pre-wrap text-[13.5px] leading-7 text-[var(--ink)]" dir="auto">{ride.development || "—"}</p>}</Section>
    </div>

    <Section title="التقييم العام">
      {edit ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="التقييم العام">{[1, 2, 3, 4].map(l =>
        <button key={l} type="button" role="radio" aria-checked={overall === l} onClick={() => touch(setOverall)(overall === l ? null : l)}
          className={`min-h-12 rounded-2xl text-[13.5px] font-medium transition ${overall === l ? LEVEL_ON[l] : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{LEVELS[l]}</button>)}</div>
        : <LevelPill n={ride.overall} />}
    </Section>

    <Section title="الإجراءات المتفق عليها">
      {draft ? <Drafts actions={actions} set={touch(setActions)} edit={edit} today={today} />
        : <SharedActions ride={ride} edit={edit} today={today} onAdded={() => router.refresh()} />}
    </Section>

    {edit && <div className="fixed inset-x-0 bottom-[4.75rem] z-30 px-3 lg:bottom-4 lg:right-[272px]">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 rounded-2xl bg-[var(--surface)] p-2.5 shadow-lg">
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--muted)]">{dirty ? "تعديلات غير محفوظة" : draft ? (problem || "جاهز للإرسال") : "محفوظ"}</span>
        {draft && <button type="button" disabled={!!busy} onClick={() => void remove()} className={DANGER_SM}>حذف</button>}
        <button type="button" disabled={!!busy || !dirty} onClick={() => void act("save", () => save())} className={SOFT_SM}>{busy === "save" ? "جارٍ الحفظ…" : draft ? "حفظ المسودة" : "حفظ التعديلات"}</button>
        {draft && <button type="button" disabled={!!busy || !!problem} onClick={() => void share()} className={ACCENT_SM}><Icon name="send" size={15} />{busy === "share" ? "جارٍ الإرسال…" : "إرسال إلى المندوب"}</button>}
      </div>
    </div>}
  </div>;
}

function Drafts({ actions, set, edit, today }: { actions: Action[]; set: (a: Action[]) => void; edit: boolean; today: string }) {
  if (!edit) return actions.length ? <ul className="space-y-2">{actions.map((a, i) => <li key={i} className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-3 text-[13px]"><span className="flex-1" dir="auto">{a.title}</span><span className="text-[11.5px] tabular-nums text-[var(--muted)]">{shortDay(a.due)}</span></li>)}</ul>
    : <p className="text-[13px] text-[var(--muted)]">لا إجراءات بعد</p>;
  const patch = (i: number, p: Partial<Action>) => set(actions.map((a, j) => j === i ? { ...a, ...p } : a));
  return <div className="space-y-2">
    {actions.map((a, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-2xl bg-[var(--surface-2)] p-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
      <input value={a.title} onChange={e => patch(i, { title: e.target.value })} maxLength={200} placeholder="الإجراء المتفق عليه" aria-label={`الإجراء ${i + 1}`} className={`${FIELD} col-span-2 !bg-[var(--surface)] sm:col-span-1`} dir="auto" />
      <input type="date" min={today} value={a.due} onChange={e => patch(i, { due: e.target.value })} aria-label={`موعد الإجراء ${i + 1}`} className={`${FIELD} !bg-[var(--surface)]`} />
      <button type="button" onClick={() => set(actions.filter((_, j) => j !== i))} aria-label="إزالة الإجراء" className="es-iconbtn !h-11 !w-11 !bg-[var(--surface)]"><Icon name="x" size={16} /></button>
    </div>)}
    {actions.length < MAX_ACTIONS && <button type="button" onClick={() => set([...actions, { title: "", due: addDays(today, 14) }])} className={SOFT_SM}><Icon name="new-visit" size={15} />إضافة إجراء</button>}
  </div>;
}

/** After sharing, the actions are the rep's tasks: their state comes from the task system. */
function SharedActions({ ride, edit, today, onAdded }: { ride: RideDetail; edit: boolean; today: string; onAdded: () => void }) {
  const toast = useToast();
  const [a, setA] = useState<Action>({ title: "", due: addDays(today, 14) }); const [busy, setBusy] = useState(false);
  const done = useMemo(() => ride.tasks.filter(t => t.status === "completed").length, [ride.tasks]);
  async function add() {
    setBusy(true); const r = await api(`/api/coaching/${ride.id}`, { body: { action: "add_action", ...a } }); setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    setA({ title: "", due: addDays(today, 14) }); onAdded();
  }
  return <div className="space-y-2">
    {ride.tasks.length > 0 && <p className="text-[12px] tabular-nums text-[var(--muted)]">أُنجز {done} من {ride.tasks.length}</p>}
    <ul className="space-y-2">{ride.tasks.map(t => <li key={t.id}>
      <Link href={`/tasks?view=full&task=${t.id}`} className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-3 transition hover:bg-[var(--surface-3)]">
        <span className="min-w-0 flex-1 text-[13px] text-[var(--ink)]" dir="auto">{t.title}</span>
        {t.due && <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--muted)]">{shortDay(t.due)}</span>}
        <ActionState status={t.status} />
      </Link></li>)}</ul>
    {edit && ride.tasks.length < MAX_ACTIONS && <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
      <input value={a.title} onChange={e => setA({ ...a, title: e.target.value })} maxLength={200} placeholder="إجراء إضافي" aria-label="إجراء إضافي" className={`${FIELD} col-span-2 sm:col-span-1`} dir="auto" />
      <input type="date" min={today} value={a.due} onChange={e => setA({ ...a, due: e.target.value })} aria-label="موعد الإجراء" className={FIELD} />
      <button type="button" disabled={busy || a.title.trim().length < 3} onClick={() => void add()} className="es-btn-soft">إضافة</button>
    </div>}
  </div>;
}
