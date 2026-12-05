import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { custodyOverview } from "@/lib/custody";
import { sarExact as sar } from "@/lib/fmt";
import { Empty, PageTitle, Pill, Section, Stat } from "@/components/ui";
import { Icon } from "@/components/Icon";

/** Owner: every rep's custody at a glance; each row opens the rep's «العهدة» tab. */
export default async function CustodyOverviewPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.manager) redirect("/");
  const reps = await custodyOverview();
  const cash = reps.reduce((a, r) => a + r.cash.balance, 0), pending = reps.reduce((a, r) => a + r.cash.pending, 0);
  const assets = reps.reduce((a, r) => a + r.openAssets, 0), negative = reps.filter(r => r.products.some(p => p.balance < 0)).length;
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/custody">
    <PageTitle>العهدة</PageTitle>
    <div className="space-y-4">
      <section className="es-card es-card-in grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="النقد لدى المناديب" value={sar(cash).replace(" ر.س", "")} unit="ر.س" />
        <Stat label="مصروفات عهدة معلّقة" value={sar(pending).replace(" ر.س", "")} unit="ر.س" tone={pending > 0 ? "warn" : undefined} />
        <Stat label="أصول لم تُسترد" value={assets} />
        <Stat label="عينات بالسالب" value={negative} unit="مندوب" tone={negative ? "bad" : undefined} />
      </section>
      <Section title="المناديب" className="es-card-in">
        {reps.length ? <ul className="divide-y divide-[var(--border)]">{reps.map(r => {
          const neg = r.products.filter(p => p.balance < 0);
          return <li key={r.id}><Link href={`/admin/reps/${r.id}?tab=custody`} className="flex items-center gap-3 rounded-2xl px-1 py-3 transition hover:bg-[var(--surface-2)]">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5"><b className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.name}</b>{!r.active && <Pill>موقوف</Pill>}</div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                <span>{r.products.length} منتج · {r.openAssets} أصل</span>
                {r.cash.pending > 0 && <Pill tone="warn">معلّق {sar(r.cash.pending)}</Pill>}
                {neg.length > 0 && <Pill tone="bad"><Icon name="warn" size={11} />{neg.map(p => `${p.product_name} ${p.balance}`).join("، ")}</Pill>}
              </div>
            </div>
            <div className="text-left"><b className="block text-[15px] font-semibold tabular-nums text-[var(--ink)]">{sar(r.cash.balance)}</b><span className="text-[11px] text-[var(--muted)]">رصيد نقدي</span></div>
            <Icon name="chevron-left" size={16} />
          </Link></li>;
        })}</ul> : <Empty icon="receipt" title="لا يوجد مناديب" />}
      </Section>
    </div>
  </AppShell>;
}
