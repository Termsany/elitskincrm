"use client";
import { FIELD, INK, LABEL, Note, Pill, Track, type Tone } from "@/components/ui";
import { daysUntil, goalText, isMetric, METRIC_CLASSES, METRICS, MAX_TARGET, pace, PACE_LABEL, type Metric, type Pace } from "@/lib/task-measure-core";

export type MeasuredTask = {
  metric?: string | null; metric_target?: number | null; metric_from?: string | null; metric_class?: string | null; metric_product?: string | null;
  due_date: string | null; doctor_name: string | null; counts?: Record<string, number>; assignees: Array<{ user_id: string; name: string }>;
};
export type MeasureForm = { metric: Metric; target: string; from: string; cls: string; productId: string };
export type Product = { id: string; name: string };

const TONE: Record<Pace, Tone> = { achieved: "ok", missed: "bad", behind: "warn", on_track: "ok", not_started: "mute" };
const COUNT_INK: Record<Pace, string> = { achieved: INK.ok, missed: INK.bad, behind: INK.warn, on_track: "text-[var(--ink)]", not_started: "text-[var(--ink)]" };
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const left = (n: number) => n === 0 ? "آخر يوم" : n === 1 ? "بقي يوم واحد" : n === 2 ? "بقي يومان" : n <= 10 ? `بقي ${n} أيام` : `بقي ${n} يومًا`;

/** The goal of a measured task and how far each assignee is; a rep sees his own line only. */
export function GoalProgress({ task, today, currentUserId, isAdmin }: { task: MeasuredTask & { title?: string }; today: string; currentUserId: string; isAdmin: boolean }) {
  if (!isMetric(task.metric) || !task.metric_target || !task.metric_from || !task.due_date) return null;
  const goal = { target: task.metric_target, from: task.metric_from, due: task.due_date.slice(0, 10) };
  const people = (task.assignees || []).filter(a => isAdmin || a.user_id === currentUserId);
  const days = daysUntil(today, goal.due);
  const what = goalText({ metric: task.metric, target: goal.target, cls: task.metric_class, product: task.metric_product, doctor: task.doctor_name });
  return (
    <div className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px]">
        {/* a title written from the goal already says it */}
        {!task.title?.startsWith(what) && <span className="font-medium text-[var(--ink)]">{what}</span>}
        <span className="text-xs text-[var(--muted)]">من {dm(goal.from)} إلى {dm(goal.due)}{days >= 0 && today >= goal.from ? ` · ${left(days)}` : ""}</span>
      </div>
      <div className={`mt-2.5 grid gap-x-6 gap-y-3 ${people.length > 1 ? "md:grid-cols-2" : ""}`}>
        {people.map(a => {
          const n = task.counts?.[a.user_id] ?? 0, p = pace(goal, n, today);
          return (
            <div key={a.user_id} className="min-w-0">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">{people.length > 1 || isAdmin ? <span className="truncate text-[13px] text-[var(--ink)]">{a.name}</span> : null}<Pill tone={TONE[p]}>{PACE_LABEL[p]}</Pill></span>
                <span className={`shrink-0 text-[14px] font-semibold tabular-nums ${COUNT_INK[p]}`}>{n} من {goal.target}</span>
              </div>
              <Track value={n} max={goal.target} tone={TONE[p] === "mute" ? undefined : TONE[p]} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The part of the create form that says what the app counts. */
export function MeasureFields({ value, onChange, products }: { value: MeasureForm; onChange: (v: MeasureForm) => void; products: Product[] }) {
  const set = (p: Partial<MeasureForm>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-3 rounded-2xl bg-[var(--surface-2)] p-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block min-w-0"><span className={LABEL}>ما الذي يُحسب؟</span><select className={FIELD} value={value.metric} onChange={e => set({ metric: e.target.value as Metric })}>{Object.entries(METRICS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</select></label>
        <label className="block min-w-0"><span className={LABEL}>العدد المطلوب من كل مندوب <span className="text-[var(--danger)]">*</span></span><input className={FIELD} type="number" inputMode="numeric" min={1} max={MAX_TARGET} step={1} required value={value.target} onChange={e => set({ target: e.target.value })} /></label>
        <label className="block min-w-0"><span className={LABEL}>فئة الأطباء</span><select className={FIELD} value={value.cls} onChange={e => set({ cls: e.target.value })}><option value="">كل الفئات</option>{METRIC_CLASSES.map(c => <option key={c} value={c}>الفئة {c}</option>)}</select></label>
        {value.metric === "product"
          ? <label className="block min-w-0"><span className={LABEL}>المنتج <span className="text-[var(--danger)]">*</span></span><select className={FIELD} required value={value.productId} onChange={e => set({ productId: e.target.value })}><option value="">اختر المنتج</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          : <label className="block min-w-0"><span className={LABEL}>بداية المدة</span><input className={FIELD} type="date" required value={value.from} onChange={e => set({ from: e.target.value })} /></label>}
        {value.metric === "product" && <label className="block min-w-0"><span className={LABEL}>بداية المدة</span><input className={FIELD} type="date" required value={value.from} onChange={e => set({ from: e.target.value })} /></label>}
      </div>
      <Note>{METRICS[value.metric].hint}. تكتمل المهمة تلقائيًا عند بلوغ العدد، وتُغلق بعد نهاية المدة بما سُجّل، ولا يغيّر المندوب حالتها بنفسه.</Note>
    </div>
  );
}
