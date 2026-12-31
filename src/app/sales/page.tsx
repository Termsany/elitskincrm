import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { redirect } from "next/navigation";
import Link from "next/link";
import { daftraConfigured, syncIfStale } from "@/lib/daftra";
import { riyadhToday } from "@/lib/riyadh-day";
import { Note, PageTitle } from "@/components/ui";
import SalesApp from "./SalesApp";
import { salesSnapshot } from "@/lib/sync-runs";

/** «الأحد 20 ديسمبر، 3:40 م» in Riyadh time. */
const when = (at: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/**
 * One sales page (lib/targets is the model). The rep: his summary, «المتابعة» and «توزيع الهدف». The owner: «الفريق»،
 * «الأصناف»، «النمو»، «الأطباء»، «المنافسون»، «الأهداف»، «الربط». The sales manager: the same tabs, read-only
 * except «المنافسون», whose catalog he keeps too.
 */
export default async function SalesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "sales_rep" && user.role !== "admin") redirect("/");
  const owner = user.role === "admin" && !user.manager;
  if (owner && daftraConfigured()) await syncIfStale(60).catch(() => undefined);
  const snap = await salesSnapshot();
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/sales">
      <PageTitle actions={<><Link href="/sales/opportunities" className="es-btn-soft">فرص البيع</Link><Link href="/sales/forecast" className="es-btn-soft">التوقعات</Link>{owner && <Link href="/sales/stock" className="es-btn-soft">المخزون</Link>}{(user.role === "sales_rep" || owner) && <Link href="/sales/collection" className="es-btn-soft">التحصيل</Link>}{user.role === "admin" && <Link href="/sales/market" className="es-btn-soft">حجم السوق</Link>}{user.role === "admin" && <Link href="/sales/close" className="es-btn-soft">إقفال الشهور</Link>}</>}>المبيعات</PageTitle>
      {owner && !daftraConfigured() && <Note tone="bad">
        <b className="font-semibold">أرقام دفترة غير ظاهرة لأن الربط بدفترة غير مُعدّ على الخادم.</b>
        <div>يجب ضبط <span dir="ltr">DAFTRA_SUBDOMAIN</span> و <span dir="ltr">DAFTRA_API_KEY</span> في ملف <span dir="ltr">.env</span> على الخادم ثم تحديث البرنامج.</div>
      </Note>}
      {daftraConfigured() && (snap.at
        ? <p className={`mb-3 text-[12px] leading-6 ${snap.stale || snap.failedSince ? "text-[var(--warn)]" : "text-[var(--muted)]"}`}>
            أرقام دفترة حتى {when(snap.at)}
            {snap.failedSince ? " · تعذّرت آخر مزامنة، فالأرقام لا تشمل ما سُجّل في دفترة بعد هذا الوقت" : snap.stale ? " · لم تُحدَّث منذ أكثر من 6 ساعات" : ""}
            {snap.partial ? " · بعض المستندات لم تُقرأ في آخر مزامنة" : ""}
          </p>
        : <p className="mb-3 text-[12px] leading-6 text-[var(--warn)]">لم تكتمل أي مزامنة مع دفترة بعد، فالأرقام قد تكون ناقصة.</p>)}
      <SalesApp role={user.role === "sales_rep" ? "rep" : "admin"} owner={owner} today={riyadhToday()} />
    </AppShell>
  );
}
