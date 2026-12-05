import { Empty, Pill, TONE, type Tone } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { PURPOSE_LABELS } from "@/lib/visit-entry";
import { getVisitStatusMeta, visitStatusLabel } from "@/lib/visit-workflow";
import type { DoctorTimelineEvent } from "@/lib/doctor-timeline";

const date = (value: Date | string) => new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  timeZone: "Asia/Riyadh", calendar: "gregory", year: "numeric", month: "short", day: "numeric",
}).format(new Date(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00+03:00` : value));

/** Task and follow-up statuses; visit statuses come from lib/visit-workflow. */
const statuses: Record<string, string> = { completed: "مكتملة", cancelled: "ملغاة", pending: "قيد الانتظار", in_progress: "قيد التنفيذ", failed: "لم تنجز", open: "مفتوحة" };
const priorities: Record<string, string> = { urgent: "عاجلة", high: "عالية", medium: "متوسطة", low: "منخفضة" };
const purposes: Record<string, string> = PURPOSE_LABELS;
const reactions: Record<string, string> = { interested: "مهتم", neutral: "محايد", not_interested: "غير مهتم" };

const typeMeta: Record<DoctorTimelineEvent["type"], { label: string; icon: string; dot: string }> = {
  visit: { label: "زيارة", icon: "visits", dot: "bg-[var(--accent)] text-[var(--accent-ink)]" },
  followup: { label: "متابعة", icon: "repeat", dot: TONE.warn },
  task: { label: "مهمة", icon: "tasks", dot: "bg-[var(--surface-3)] text-[var(--ink)]" },
  planned_visit: { label: "زيارة قادمة", icon: "plans", dot: TONE.ok },
};

function EventBody({ event, isAdmin }: { event: DoctorTimelineEvent; isAdmin: boolean }) {
  if (event.type === "visit") {
    const v = event.data;
    return <>
      {isAdmin && v.rep_name && <div className="text-xs text-[var(--muted)]">المندوب: {v.rep_name}</div>}
      {v.notes && <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-7">{v.notes}</p>}
      {v.presented.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{v.presented.map((item) => <span key={item.product_id} className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${item.reaction === "interested" ? TONE.ok : item.reaction === "not_interested" ? TONE.bad : "bg-[var(--surface)] text-[var(--ink-soft)]"}`}>{item.product_name} · {reactions[item.reaction] || item.reaction}</span>)}</div>}
      {v.items.length > 0 && <ul className="mt-2 space-y-1.5">{v.items.map((item) => <li key={item.id} className="rounded-xl bg-[var(--surface)] px-2.5 py-1.5 text-xs"><span className="font-semibold">{item.product_name}</span> · {item.kind === "sample" ? "عينة" : "طلب"}: {item.quantity}{item.kind === "sample" && item.sample_purpose ? ` — ${purposes[item.sample_purpose] || item.sample_purpose}` : ""}</li>)}</ul>}
      {v.attachments.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{v.attachments.map((file) => <a key={file.id} href={`/api/visits/${v.id}/attachments/${file.id}`} className="inline-flex items-center gap-1 rounded-xl bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--surface-3)]"><Icon name="file" size={13} />{file.file_name}</a>)}</div>}
      {(v.follow_up_at || v.follow_up_note) && <div className={`mt-2 rounded-xl px-2.5 py-1.5 text-xs ${TONE.warn}`}><b>متابعة الزيارة{v.follow_up_at ? ` · ${date(v.follow_up_at)}` : ""}</b>{v.follow_up_note && <span>: {v.follow_up_note}</span>}</div>}
    </>;
  }
  if (event.type === "followup") {
    const f = event.data;
    return <>
      {(isAdmin && f.rep_name) && <div className="text-xs text-[var(--muted)]">المندوب: {f.rep_name}{f.product_name ? ` · المنتج: ${f.product_name}` : ""}</div>}
      {!isAdmin && f.product_name && <div className="text-xs text-[var(--muted)]">المنتج: {f.product_name}</div>}
      {f.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{f.note}</p>}
    </>;
  }
  if (event.type === "task") {
    const t = event.data;
    return <Pill tone={["high", "urgent"].includes(t.priority) ? "warn" : "mute"}>{priorities[t.priority] || t.priority}</Pill>;
  }
  const p = event.data;
  return <>
    {isAdmin && p.rep_name && <div className="text-xs text-[var(--muted)]">المندوب: {p.rep_name}</div>}
    {p.product_name && <div className="mt-1 text-sm font-semibold">المنتج: {p.product_name}</div>}
    {p.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{p.note}</p>}
  </>;
}

function eventTitle(event: DoctorTimelineEvent): string {
  if (event.type === "visit") return `زيارة · ${visitStatusLabel(event.data.status)}`;
  if (event.type === "followup") return event.data.title;
  if (event.type === "task") return event.data.title;
  return "زيارة مخططة معتمدة";
}
const BADGE: Record<string, Tone> = { success: "ok", warn: "warn", danger: "bad", neutral: "mute", info: "ok" };
function eventTone(event: DoctorTimelineEvent): "success" | "warn" | "danger" | "info" | "neutral" {
  if (event.type === "visit") return getVisitStatusMeta(event.data.status).tone;
  if (event.type === "followup") return event.data.status === "completed" ? "success" : event.data.status === "cancelled" ? "danger" : "warn";
  if (event.type === "task") return event.data.status === "completed" ? "success" : "neutral";
  return "info";
}
function eventStatusLabel(event: DoctorTimelineEvent): string {
  if (event.type === "visit") return visitStatusLabel(event.data.status);
  if (event.type === "followup" || event.type === "task") return statuses[event.data.status] || event.data.status;
  return "معتمدة";
}

export default function DoctorTimeline({ events, isAdmin }: { events: DoctorTimelineEvent[]; isAdmin: boolean }) {
  if (!events.length) return <Empty title="لا يوجد سجل تفاعل بعد" />;
  return <ol className="space-y-2">
    {events.map((event, index) => {
      const meta = typeMeta[event.type];
      return <li key={`${event.type}-${event.data.id}-${index}`} className="rounded-2xl bg-[var(--surface-2)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`grid h-7 w-7 place-items-center rounded-xl ${meta.dot}`}><Icon name={meta.icon} size={14} /></span>
            <span className="text-xs font-medium text-[var(--muted)]">{meta.label}</span>
            <time className="text-sm font-medium text-[var(--ink)]" dateTime={event.date}>{date(event.date)}</time>
          </div>
          <Pill tone={BADGE[eventTone(event)]}>{eventStatusLabel(event)}</Pill>
        </div>
        <div className="mt-1.5 font-semibold text-[var(--ink)]">{eventTitle(event)}</div>
        <div className="mt-1"><EventBody event={event} isAdmin={isAdmin} /></div>
      </li>;
    })}
  </ol>;
}
