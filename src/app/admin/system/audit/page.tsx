import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { ACTION_AR, AUDIT_PAGE, auditLog, ENTITY_AR } from "@/lib/audit-log";
import { L } from "@/lib/fmt";
import { Empty, FIELD, PageTitle } from "@/components/ui";

const WHEN = new Intl.DateTimeFormat(L, { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAYS: Array<[number, string]> = [[7, "آخر 7 أيام"], [30, "آخر 30 يومًا"], [90, "آخر 90 يومًا"], [365, "آخر سنة"]];

/** Owner: «سجل التغييرات» — who changed what and when (audit_logs), read-only, newest first. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ entity?: string; actor?: string; days?: string; page?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.manager) redirect("/");
  const sp = await searchParams;
  const a = await auditLog({ entity: sp.entity, actorId: sp.actor, days: Number(sp.days), page: Number(sp.page) });
  const pages = Math.max(1, Math.ceil(a.total / AUDIT_PAGE));
  const href = (page: number) => `/admin/system/audit?${new URLSearchParams({ days: String(a.days), ...(a.entity ? { entity: a.entity } : {}), ...(a.actorId ? { actor: a.actorId } : {}), page: String(page) })}`;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/system">
    <PageTitle sub="من غيّر ماذا ومتى. للقراءة فقط.">سجل التغييرات</PageTitle>
    <div className="space-y-3">
      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="text-[12px] text-[var(--muted)]">الفترة<select name="days" defaultValue={a.days} className={`${FIELD} mt-1 !w-auto`}>{DAYS.map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select></label>
        <label className="text-[12px] text-[var(--muted)]">النوع<select name="entity" defaultValue={a.entity ?? ""} className={`${FIELD} mt-1 !w-auto`}><option value="">الكل</option>{a.entities.map(e => <option key={e} value={e}>{ENTITY_AR[e] ?? e}</option>)}</select></label>
        <label className="text-[12px] text-[var(--muted)]">المستخدم<select name="actor" defaultValue={a.actorId ?? ""} className={`${FIELD} mt-1 !w-auto`}><option value="">الكل</option>{a.actors.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <button type="submit" className="es-btn-accent">عرض</button>
        <Link href="/admin/system" className="es-btn-soft">صحة النظام</Link>
      </form>
      {!a.rows.length ? <Empty title="لا توجد تغييرات مسجّلة بهذه الشروط" />
        : <section className="es-card es-card-in">
          <div className="mb-2 text-[12px] tabular-nums text-[var(--muted)]">{a.total} تغييرًا · صفحة {a.page} من {pages}</div>
          <ul className="divide-y divide-[var(--border)]">{a.rows.map(r => <li key={r.id} className="py-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <b className="text-[13.5px] font-semibold text-[var(--ink)]">{ACTION_AR[r.action] ?? r.action} · {ENTITY_AR[r.entity] ?? r.entity}</b>
              <span className="text-[12px] text-[var(--muted)]">{r.actor ?? "مستخدم محذوف أو النظام"}</span>
              <span className="mr-auto text-[11.5px] tabular-nums text-[var(--muted)]">{WHEN.format(new Date(r.at))}</span>
            </div>
            {r.details && <div className="mt-1 break-words text-[12px] leading-6 text-[var(--muted)]" dir="auto">{r.details}</div>}
          </li>)}</ul>
          {pages > 1 && <div className="mt-3 flex items-center gap-2">
            {a.page > 1 && <Link href={href(a.page - 1)} className="es-btn-soft">الأحدث</Link>}
            {a.page < pages && <Link href={href(a.page + 1)} className="es-btn-soft">الأقدم</Link>}
          </div>}
        </section>}
    </div>
  </AppShell>;
}
