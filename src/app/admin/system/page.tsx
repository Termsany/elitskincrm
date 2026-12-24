import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { systemHealth } from "@/lib/app-health";
import { BACKUP_MAX_AGE_H, SLOW_MS } from "@/lib/app-health-core";
import { L } from "@/lib/fmt";
import { Empty, Note, PageTitle, Pill, Section, Stat } from "@/components/ui";
import { Icon } from "@/components/Icon";

const WHEN = new Intl.DateTimeFormat(L, { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const when = (ts: string | null | undefined) => ts ? WHEN.format(new Date(ts)) : "—";
const ago = (h: number) => h < 1 ? "قبل أقل من ساعة" : h < 48 ? `قبل ${h} ساعة` : `قبل ${Math.floor(h / 24)} يومًا`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} ث`;
const BACKUPS = { backup_daily: "قاعدة البيانات (يومية)", backup_uploads: "الملفات المرفوعة (يومية)", backup_predeploy: "قبل آخر تحديث" } as const;

/** Owner: «صحة النظام» — recent server errors, slow routes, the last backups and the last deploy (lib/app-health). */
export default async function SystemHealthPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.manager) redirect("/");
  const h = await systemHealth();
  const daily = h.backups.find(b => b.kind === "backup_daily")?.run ?? null;
  const late = (kind: string, hours: number) => kind !== "backup_predeploy" && hours > BACKUP_MAX_AGE_H;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/system">
    <PageTitle sub="الأخطاء والطلبات البطيئة والنسخ الاحتياطية وآخر تحديث للبرنامج" actions={<Link href="/admin/system/audit" className="es-btn-soft">سجل التغييرات</Link>}>صحة النظام</PageTitle>
    <div className="space-y-4">
      <section className="es-card es-card-in grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="آخر تحديث" value={h.deploy ? h.deploy.detail.slice(0, 7) : "—"} sub={h.deploy ? when(h.deploy.at) : "لم يُسجَّل بعد"} tone={h.deployFailed ? "bad" : undefined} size="fit" />
        <Stat label="آخر نسخة لقاعدة البيانات" value={daily ? ago(daily.hours) : "—"} sub={daily ? when(daily.at) : "لم تُسجَّل بعد"} tone={!daily ? "warn" : late(daily.kind, daily.hours) ? "bad" : "ok"} size="fit" />
        <Stat label="مجموعات الأخطاء" value={h.errors.length} sub="آخر 30 يومًا" tone={h.errors.length ? "warn" : "ok"} />
        <Stat label="مسارات بطيئة" value={h.slow.length} sub={`أبطأ من ${SLOW_MS / 1000} ثوانٍ`} tone={h.slow.length ? "warn" : undefined} />
      </section>

      {h.deployFailed && <Note tone="bad">تعذّر آخر تحديث للبرنامج ({when(h.deployFailed.at)}): <span dir="ltr">{h.deployFailed.detail}</span>. النسخة السابقة ما زالت تعمل.</Note>}

      <Section title="النسخ الاحتياطية" sub={`تُنبَّه إذا تأخرت النسخة اليومية أكثر من ${BACKUP_MAX_AGE_H} ساعة`} className="es-card-in">
        <ul className="divide-y divide-[var(--border)]">{h.backups.map(({ kind, run }) => <li key={kind} className="flex flex-wrap items-center gap-2 py-3">
          <div className="min-w-0 flex-1"><div className="text-sm font-medium text-[var(--ink)]">{BACKUPS[kind]}</div>
            <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]" dir="auto">{run ? `${when(run.at)} · ${run.detail}` : "لم يصل أي تقرير من الخادم بعد"}</div></div>
          {run ? late(kind, run.hours) ? <Pill tone="bad">متأخرة · {ago(run.hours)}</Pill> : <Pill tone="ok">{ago(run.hours)}</Pill> : <Pill tone="warn">لا يوجد سجل</Pill>}
        </li>)}</ul>
      </Section>

      <Section title="الأخطاء" sub="أخطاء الخادم مجمّعة حسب المسار والرسالة، دون بيانات شخصية" className="es-card-in">
        {h.errors.length ? <ul className="divide-y divide-[var(--border)]">{h.errors.map(e => <li key={e.hash} className="py-3">
          <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[var(--ink)]" dir="ltr">{e.method} {e.route}</code>
            <Pill tone={e.reported_count === 0 ? "warn" : "mute"}><span className="tabular-nums">{e.count}</span> مرة</Pill></div>
          <div className="mt-1 break-words text-[12.5px] leading-5 text-[var(--ink-soft)]" dir="ltr">{e.message}</div>
          <div className="mt-1 text-[11px] text-[var(--muted)]">أول مرة {when(e.first_seen)} · آخر مرة {when(e.last_seen)}</div>
        </li>)}</ul> : <Empty icon="check" title="لا توجد أخطاء مسجّلة" />}
      </Section>

      <Section title="الطلبات البطيئة" sub={`طلبات استغرقت أكثر من ${SLOW_MS / 1000} ثوانٍ`} className="es-card-in">
        {h.slow.length ? <ul className="divide-y divide-[var(--border)]">{h.slow.map(s => <li key={s.hash} className="flex flex-wrap items-center gap-2 py-3">
          <div className="min-w-0 flex-1"><code className="block truncate text-[12.5px] font-semibold text-[var(--ink)]" dir="ltr">{s.method} {s.route}</code>
            <div className="mt-0.5 text-[11px] text-[var(--muted)]">آخر مرة {when(s.last_seen)}</div></div>
          <Pill><span className="tabular-nums">{s.count}</span> مرة</Pill><Pill tone="warn">المتوسط {sec(s.avg_ms)}</Pill><Pill tone="bad">الأقصى {sec(s.max_ms)}</Pill>
        </li>)}</ul> : <Empty icon="check" title="لا توجد طلبات بطيئة" />}
      </Section>

      <Section title="أدوات البيانات" className="es-card-in">
        <Link href="/doctors?tab=merge" className="flex items-center gap-3 rounded-2xl px-1 py-2 transition hover:bg-[var(--surface-2)]">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-[var(--surface-2)]"><Icon name="doctors" size={18} /></span>
          <div className="min-w-0 flex-1"><div className="text-sm font-medium text-[var(--ink)]">مراجعة التكرارات</div><div className="text-[11.5px] text-[var(--muted)]">دمج الأطباء والعيادات المكررة</div></div>
          <Icon name="chevron-left" size={16} />
        </Link>
      </Section>
    </div>
  </AppShell>;
}
