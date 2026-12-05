import { L } from "@/lib/fmt";
import { addDays, itemState, weekday, weekStartOf, type ItemState } from "@/lib/plan-week-core";
export type Kind = "plan" | "visit" | "event" | "followup" | "task";
type PlanRow = { id: string; date: string; priority: string; note: string; plan_id: string; plan_status: string; period: string; period_start: string; period_end: string; rep_id: string; rep_name: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; classification: string | null; phone: string | null; product_id: string | null; product_name: string | null; visit_id: string | null; change_pending: boolean };
type VisitRow = { id: string; date: string; visited_at: string; status: string; rep_id: string; rep_name: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; classification: string | null };
type EventRow = { id: string; title: string; description: string; event_type: string; status: string; starts_at: string; ends_at: string; rep_id: string; rep_name: string; doctor_id: string | null; doctor_name: string | null; task_id: string | null; visit_id: string | null; service_request_id: string | null; collaboration_request_id: string | null; date: string };
type FollowRow = { id: string; date: string; note: string; rep_id: string; rep_name: string; doctor_id: string; doctor_name: string; clinic_name: string | null; done: boolean };
type TaskRow = { id: string; title: string; date: string; status: string; priority: string; doctor_id: string | null };
export type Agenda = { from: string; to: string; today: string; plan: PlanRow[]; visits: VisitRow[]; events: EventRow[]; followups: FollowRow[]; tasks: TaskRow[] };
export type Item =
  | { kind: "plan"; key: string; date: string; rep_id: string; state: ItemState; row: PlanRow }
  | { kind: "visit"; key: string; date: string; rep_id: string; row: VisitRow }
  | { kind: "event"; key: string; date: string; rep_id: string; row: EventRow }
  | { kind: "followup"; key: string; date: string; rep_id: string; row: FollowRow }
  | { kind: "task"; key: string; date: string; rep_id: string; row: TaskRow };

export { addDays, weekday, weekStartOf };
export const monthGridStart = (d: string) => weekStartOf(`${d.slice(0, 7)}-01`);
export const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) => new Intl.DateTimeFormat(L, { ...o, timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
export const fmtTime = (t: string) => new Intl.DateTimeFormat(L, { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(t));
export const WEEK = ["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];

export function buildItems(a: Agenda, layers: Record<Kind, boolean>): Item[] {
  const out: Item[] = [];
  const planVisitIds = new Set(a.plan.map(p => p.visit_id).filter(Boolean));
  if (layers.plan) for (const r of a.plan) out.push({ kind: "plan", key: `p:${r.id}`, date: r.date, rep_id: r.rep_id, state: itemState(r.date, a.today, !!r.visit_id), row: r });
  if (layers.visit) for (const r of a.visits) if (!planVisitIds.has(r.id)) out.push({ kind: "visit", key: `v:${r.id}`, date: r.date, rep_id: r.rep_id, row: r });
  if (layers.event) for (const r of a.events) out.push({ kind: "event", key: `e:${r.id}`, date: r.date, rep_id: r.rep_id, row: r });
  if (layers.followup) for (const r of a.followups) if (!r.done) out.push({ kind: "followup", key: `f:${r.id}`, date: r.date, rep_id: r.rep_id, row: r });
  if (layers.task) for (const r of a.tasks) out.push({ kind: "task", key: `t:${r.id}`, date: r.date, rep_id: "", row: r });
  const rank = (i: Item) => i.kind === "event" ? 0 : i.kind === "plan" ? 1 : i.kind === "followup" ? 2 : i.kind === "visit" ? 3 : 4;
  return out.sort((x, y) => x.date.localeCompare(y.date) || rank(x) - rank(y) || (x.kind === "event" && y.kind === "event" ? x.row.starts_at.localeCompare(y.row.starts_at) : 0));
}

export const KIND_META: Record<Kind, { label: string; dot: string; chip: string; icon: string }> = {
  plan: { label: "زيارات الخطة", dot: "bg-[var(--accent-strong)]", chip: "bg-[var(--accent-soft)]", icon: "doctors" },
  visit: { label: "زيارات خارج الخطة", dot: "bg-[var(--muted)]", chip: "bg-[var(--surface-2)]", icon: "check" },
  event: { label: "المواعيد", dot: "bg-[var(--ink)]", chip: "bg-[var(--surface-3)]", icon: "clock" },
  followup: { label: "المتابعات", dot: "bg-[var(--warn)]", chip: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))]", icon: "repeat" },
  task: { label: "المهام", dot: "bg-[var(--accent)]", chip: "bg-[var(--surface-2)]", icon: "tasks" },
};
export const PLAN_STATE: Record<ItemState, { label: string; cls: string }> = {
  done: { label: "تمت", cls: "bg-[var(--accent-strong)] text-[var(--surface)]" },
  missed: { label: "فائتة", cls: "bg-[var(--danger)] text-[var(--surface)]" },
  today: { label: "اليوم", cls: "bg-[var(--warn)] text-[var(--surface)]" },
  upcoming: { label: "مخططة", cls: "bg-[var(--surface)] text-[var(--ink-soft)]" },
};
