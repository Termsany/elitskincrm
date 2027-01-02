import Link from 'next/link';
import { Head, Pill, TONE as T } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { PRIO_ICON } from '@/lib/doctor-priority';
import DoctorTimeline from '@/components/DoctorTimeline';
import type { DoctorTimelineEvent } from '@/lib/doctor-timeline';
import { L } from '@/lib/fmt';

export type Doctor = {
  id: string; name: string; clinic_name: string; city: string; specialty: string;
  classification: string; phone: string; email: string; status: string;
};
export type ProfileSummary = { total_visits: number; completed_visits: number; last_visit_at: Date | string | null };
export type ProfileVisit = {
  id: string; visited_at: Date | string; notes: string; status: string;
  rep_name: string | null; follow_up_at: string | null; follow_up_note: string;
  items: Array<{ id: string; product_name: string; kind: string; quantity: number; sample_purpose: string | null; approval_status: string | null }>;
  presented: Array<{ product_id: string; product_name: string; reaction: string }>;
  attachments: Array<{ id: string; file_name: string; mime_type: string; size_bytes: number; created_at: string }>;
};
export type ProfilePlan = {
  id: string; plan_id: string; planned_date: string; note: string; priority: string;
  product_name: string | null; rep_name: string | null;
};
export type ProfileTask = { id: string; title: string; priority: string; due_date: string | null; status: string };

const date = (value: Date | string) => new Intl.DateTimeFormat(L, {
  timeZone: 'Asia/Riyadh', calendar: 'gregory', year: 'numeric', month: 'short', day: 'numeric',
}).format(new Date(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00+03:00` : value));
const actionClass = 'es-btn-soft !min-h-11 !rounded-xl !px-4 !text-sm';

const TONE: Record<string, string> = { red: T.bad, amber: T.warn, teal: T.ok, gold: T.warn, slate: 'bg-[var(--surface-2)] text-[var(--ink-soft)]', navy: 'bg-[var(--surface-2)] text-[var(--ink)]', green: T.ok };
type NextStep = { reason: string; icon: string; tone: string; days: number | null; paused: boolean };

/** The doctor's page: who they are, the rep's next step and actions, the stage with each product, the clinic account, and one timeline of everything. */
export default function DoctorProfile({ doctor, summary, timeline, isAdmin, next, actions, account, stages, clinics, owner }: {
  doctor: Doctor; summary: ProfileSummary; timeline: DoctorTimelineEvent[]; isAdmin: boolean; next?: NextStep | null; actions?: React.ReactNode; account?: React.ReactNode; stages?: React.ReactNode; clinics?: React.ReactNode; /** the owner's delete button */ owner?: React.ReactNode;
}) {
  const cls = (doctor.classification || '').toUpperCase();
  return <div className="mx-auto max-w-6xl space-y-4" dir="rtl">
    <Link href="/doctors" className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-[var(--ink-soft)] hover:text-[var(--ink)]"><span aria-hidden><Icon name="chevron-right" size={16} /></span>الأطباء</Link>
    <section className="es-card">
      <div className="flex items-start gap-4">
        <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-xl font-semibold ${cls === 'A' ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : cls === 'B' ? 'bg-[var(--accent-soft)] text-[var(--ink)]' : 'bg-[var(--surface-2)] text-[var(--muted)]'}`}>{cls || '—'}</span>
        <div className="min-w-0 flex-1">
          <h1 className="es-card-title break-words !text-xl" dir="auto">{doctor.name}</h1>
          <p className="mt-0.5 break-words text-sm text-[var(--muted)]" dir="auto">{[doctor.clinic_name, doctor.city, doctor.specialty].filter(Boolean).join(' · ') || '—'}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {doctor.status !== 'active' && <Pill>{doctor.status === 'inactive' ? 'مؤرشف' : doctor.status}</Pill>}
            {next?.paused && <Pill><Icon name="pause" size={12} />موقوف هذا الشهر</Pill>}
            <Pill>{summary.completed_visits} زيارة</Pill>
            <Pill>آخر زيارة {summary.last_visit_at ? date(summary.last_visit_at) : '—'}</Pill>
          </div>
        </div>
      </div>
      {next?.reason && !next.paused && <div className={`mt-4 flex items-start gap-2 rounded-2xl px-4 py-3 text-[14px] font-medium ${TONE[next.tone] || TONE.slate}`} dir="auto"><Icon name={PRIO_ICON[next.icon] || 'dots'} size={17} className="mt-0.5 shrink-0" /><span>{next.reason}</span></div>}
      <div className="mt-4">{actions ?? <div className="flex flex-wrap gap-2">
        {!isAdmin && doctor.status === 'active' && <Link href={`/visits/new?doctorId=${encodeURIComponent(doctor.id)}`} className="es-btn-accent !min-h-11 !rounded-xl !px-4 !text-sm">سجل زيارة</Link>}
        {doctor.phone?.trim() && <a href={`tel:${doctor.phone.replace(/[^+\d]/g, '')}`} className={actionClass}><Icon name="phone" size={16} />اتصال</a>}
        {doctor.email?.trim() && <a href={`mailto:${doctor.email.trim()}`} className={actionClass}><Icon name="send" size={16} />بريد</a>}
        {owner}
      </div>}</div>
    </section>

    <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <section className="es-card">
          <Head className="mb-3" title="السجل" />
          <DoctorTimeline events={timeline} isAdmin={isAdmin} />
        </section>
      </div>
      <div className="space-y-4">
        {stages}
        {clinics}
        <section className="es-card"><Head className="mb-3" title="البيانات" />
          <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-1">{[
            ['العيادة', doctor.clinic_name], ['المدينة', doctor.city], ['التخصص', doctor.specialty], ['التصنيف', doctor.classification], ['الهاتف', doctor.phone], ['البريد', doctor.email],
          ].map(([label, value]) => <div key={label}><dt className="text-[11px] text-[var(--muted)]">{label}</dt><dd className="mt-0.5 break-words font-medium text-[var(--ink)]" dir={label === 'الهاتف' || label === 'البريد' ? 'ltr' : 'auto'}>{value || '—'}</dd></div>)}</dl>
        </section>
      </div>
    </div>
    {account}
  </div>;
}
