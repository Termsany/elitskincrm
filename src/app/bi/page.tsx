import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { PageTitle } from "@/components/ui";
import { Icon } from "@/components/Icon";

type Who = "owner" | "manager" | "rep";
type Card = { href: string; title: string; text: string; icon: string; for: Who[] };
const ALL: Who[] = ["owner", "manager", "rep"], ADMINS: Who[] = ["owner", "manager"];
/** Every analysis screen in one place. Each card opens the screen where it already lives; nothing is moved. */
const GROUPS: { title: string; cards: Card[] }[] = [
  { title: "البيع والتوقع", cards: [
    { href: "/sales/opportunities", title: "فرص البيع", text: "الفرص المفتوحة بمراحلها وقيمتها المرجّحة", icon: "flag", for: ALL },
    { href: "/sales/forecast", title: "التوقعات", text: "توقع الشهور القادمة بإصدارات محفوظة", icon: "sparkle", for: ALL },
    { href: "/sales/stock", title: "المخزون", text: "مخزون المنتجات كما هو في دفترة", icon: "products", for: ["owner"] },
    { href: "/sales/market", title: "حجم السوق", text: "تقديرات السوق بمصادرها وتاريخها", icon: "map", for: ADMINS },
  ] },
  { title: "الأهداف والإقفال", cards: [
    { href: "/sales?tab=goals", title: "الأهداف ونسخها", text: "الهدف السنوي والشهري وسجل نسخه المعتمدة", icon: "sales", for: ADMINS },
    { href: "/sales/close", title: "إقفال الشهور", text: "تثبيت أرقام الشهر وتقريره النهائي", icon: "check", for: ADMINS },
    { href: "/sales/compare", title: "مقارنة قبل التغيير", text: "أثر قاعدتي المرتجعات و«غير منسوب» شهرًا بشهر", icon: "filter", for: ["owner"] },
  ] },
  { title: "الأداء والميدان", cards: [
    { href: "/admin/reps", title: "بطاقة الأداء", text: "مبيعات وزيارات وتحصيل كل مندوب، بالمراجعة والاعتراض", icon: "trophy", for: ADMINS },
    { href: "/plans?tab=score", title: "بطاقة أدائي", text: "درجتك هذا الشهر وطلب مراجعة بند", icon: "trophy", for: ["rep"] },
    { href: "/visits?tab=match", title: "مطابقة الزيارات بالخطة", text: "الالتزام بالخطة من ربط كل زيارة ببندها", icon: "coverage", for: ADMINS },
    { href: "/sales/collection", title: "التحصيل", text: "الفواتير المفتوحة بأعمارها ووعود السداد", icon: "clock", for: ["owner", "rep"] },
  ] },
  { title: "التقارير", cards: [
    { href: "/admin/reports", title: "مركز التقارير", text: "التقارير الدورية والتصدير", icon: "reports", for: ADMINS },
    { href: "/admin/system", title: "صحة النظام والمزامنة", text: "حالة الربط بدفترة وسجل التدقيق", icon: "compliance", for: ["owner"] },
  ] },
];

/** «ذكاء الأعمال»: one entry to the analysis screens, each shown only to who may open it. */
export default async function BiPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" && user.role !== "sales_rep") redirect("/");
  const who: Who = user.role === "sales_rep" ? "rep" : user.manager ? "manager" : "owner";
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/bi">
    <PageTitle sub="كل شاشات التحليل في مكان واحد">ذكاء الأعمال</PageTitle>
    <div className="space-y-5">{GROUPS.map(g => { const cards = g.cards.filter(c => c.for.includes(who)); return cards.length ? <section key={g.title}>
      <h2 className="mb-2 text-[13px] font-semibold text-[var(--muted)]">{g.title}</h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{cards.map(c => <li key={c.href}>
        <Link href={c.href} className="es-card es-card-in flex h-full min-h-[84px] items-start gap-3 transition hover:border-[var(--accent)]">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface-2)] text-[var(--accent-text)]"><Icon name={c.icon} size={20} /></span>
          <span className="min-w-0"><b className="block text-[14.5px] font-semibold text-[var(--ink)]">{c.title}</b><span className="mt-0.5 block text-[12.5px] leading-6 text-[var(--muted)]">{c.text}</span></span>
        </Link>
      </li>)}</ul>
    </section> : null; })}</div>
  </AppShell>;
}
