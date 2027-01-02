import MobileNav from "./MobileNav";
import Link from "next/link";
import SidebarNav from "./SidebarNav";
import TopBar from "./TopBar";
import ShellHeading from "./ShellHeading";
import { BrandMark } from "@/components/Logo";
import CommandPalette from "@/components/CommandPalette";
import GlobalFx from "@/components/GlobalFx";
import DeviceReport from "@/components/DeviceReport";
import OfflineWarm from "@/components/OfflineWarm";
import OfflineAccount from "@/components/OfflineAccount";
import OfflineOutbox from "@/components/OfflineOutbox";
import { getCurrentUser } from "@/lib/session";

type NavItem = { href: string; label: string; icon: string; show: boolean; group: "primary" | "more" };

/** The rep's pages that are opened from inside other pages, not from the menu: kept on the device too, so they open with no connection. */
const REP_OFFLINE_PAGES = ["/visits/new", "/calendar", "/plans?tab=month", "/sales/collection", "/sales/opportunities", "/sales/forecast", "/competitors", "/custody", "/requests?view=full", "/my/office-time"];

export async function AppShell({ role: role0, email, name, jobTitle, productName, children, active, slim = false }: { role: string; email: string; name: string; jobTitle?: string; productName: string | null; children: React.ReactNode; active?: string; /** the narrow menu on a wide screen too: the home's tree needs the width */ slim?: boolean }) {
  // sales manager: admin navigation for sales work, without company accounts (see lib/manager-scope)
  const me = await getCurrentUser().catch(() => null);
  const manager = !!me?.manager;
  const role = manager ? "admin" : role0, isAdmin = role === "admin";
  // The sales manager opens on «متابعة الفريق» and works from it; the owner's home has the team in it (31 Dec 2026).
  // Names say what the page is for: /admin/reps is the reps' files, /admin/followup the week's review.
  const ADMIN_NAV: NavItem[] = [
    { href: "/admin", label: "الرئيسية", icon: "dashboard", show: !manager, group: "primary" },
    { href: "/admin/team", label: "متابعة الفريق", icon: "reps", show: manager, group: "primary" },
    { href: "/admin/status", label: "Status", icon: "coverage", show: true, group: "primary" }, // sales against target, visits against the plan
    { href: "/work", label: "القرارات والمهام", icon: "work", show: true, group: "primary" }, // the one decisions queue
    { href: "/sales", label: "المبيعات", icon: "sales", show: !manager, group: "primary" },
    { href: "/orders", label: "الأوردرات", icon: "receipt", show: true, group: "primary" }, // rep → manager → approval → printing → delivery
    { href: "/visits", label: "الزيارات", icon: "visits", show: true, group: "primary" },
    { href: "/plans", label: "الخطط", icon: "calendar", show: true, group: "primary" },
    { href: "/doctors", label: "الأطباء والعيادات", icon: "doctors", show: true, group: "primary" },
    { href: "/focus", label: "أطباء التركيز", icon: "star", show: true, group: "primary" },
    { href: "/sales", label: "المبيعات", icon: "sales", show: manager, group: "primary" },
    { href: "/admin/reports", label: "التقارير", icon: "reports", show: true, group: "primary" },
    { href: "/admin", label: "ملخص الإدارة", icon: "dashboard", show: manager, group: "more" },
    { href: "/admin/team", label: "متابعة الفريق", icon: "reps", show: !manager, group: "more" }, // the home carries it; this is the full week
    { href: "/admin/reps", label: "ملفات المناديب", icon: "file", show: true, group: "more" },
    { href: "/admin/followup", label: "مراجعة الأسبوع", icon: "coverage", show: true, group: "more" },
    { href: "/bi", label: "ذكاء الأعمال", icon: "sparkle", show: true, group: "more" },
    { href: "/expenses", label: "المصروفات", icon: "wallet", show: !manager, group: "more" },
    { href: "/admin/custody", label: "العهدة", icon: "receipt", show: !manager, group: "more" },
    { href: "/products", label: "المنتجات", icon: "products", show: manager, group: "more" },
    { href: "/admin/products", label: "المنتجات", icon: "products", show: !manager, group: "more" },
    { href: "/library", label: "مكتبة المستندات", icon: "library", show: true, group: "more" },
    { href: "/admin/requests", label: "الطلبات والإجازات", icon: "requests", show: !manager, group: "more" },
    { href: "/admin/system", label: "صحة النظام", icon: "compliance", show: !manager, group: "more" },
    { href: "/account", label: "الإعدادات", icon: "account", show: true, group: "more" },
  ];
  // the rep: every page in sight, the field work first
  const REP_NAV: NavItem[] = [
    { href: "/", label: "يومي", icon: "dashboard", show: true, group: "primary" },
    { href: "/visits", label: "الزيارات", icon: "visits", show: true, group: "primary" },
    { href: "/doctors", label: "الأطباء والعيادات", icon: "doctors", show: true, group: "primary" },
    { href: "/focus", label: "أطباء التركيز", icon: "star", show: true, group: "primary" },
    { href: "/plans", label: "خطتي", icon: "calendar", show: true, group: "primary" },
    { href: "/work", label: "مهامي وطلباتي", icon: "work", show: true, group: "primary" }, // what the manager asked of him sits with the day's work
    { href: "/orders", label: "الأوردرات", icon: "receipt", show: true, group: "primary" },
    { href: "/sales", label: "مبيعاتي", icon: "sales", show: true, group: "primary" },
    { href: "/expenses", label: "مصروفاتي", icon: "wallet", show: true, group: "primary" },
    { href: "/bi", label: "ذكاء الأعمال", icon: "sparkle", show: true, group: "more" },
    { href: "/products", label: "المنتجات", icon: "products", show: true, group: "more" },
    { href: "/library", label: "مكتبة المستندات", icon: "library", show: true, group: "more" },
    { href: "/coaching", label: "تطويري", icon: "trophy", show: true, group: "more" },
    { href: "/guide", label: "دليل المندوب", icon: "guide", show: true, group: "more" },
    { href: "/account", label: "الإعدادات", icon: "account", show: true, group: "more" },
  ];
  const items = (isAdmin ? ADMIN_NAV : REP_NAV).filter((n) => n.show);
  const strip = ({ href, label, icon }: NavItem) => ({ href, label, icon });
  const primary = items.filter((n) => n.group === "primary").map(strip);
  const more = items.filter((n) => n.group === "more").map(strip);
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();

  const roleLabel = manager ? "مدير المبيعات" : isAdmin ? "مدير النظام" : (jobTitle || "مندوب") + (!isAdmin && productName ? ` · ${productName}` : "");
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const title = items.find((n) => isOn(n.href))?.label ?? "";
  const home = manager ? "/admin/team" : isAdmin ? "/admin" : "/";

  // data-es-account: the account this page belongs to, read by the offline queues (lib/offline-account)
  return <div className="es-shell min-h-screen flex flex-col md:flex-row" dir="rtl" data-es-account={me?.id} data-es-account-name={name}>
    {me && <OfflineAccount account={me.id} />}
    <aside className="es-rail hidden md:flex" data-slim={slim ? "1" : undefined} aria-label="القائمة الجانبية">
      <Link href={home} aria-label="eliteSkin — الرئيسية" className="es-rail-brand mb-2 mt-1 flex items-center gap-3 rounded-2xl px-2"><BrandMark size={42} /><span className="es-rail-name text-[17px] font-bold text-[var(--ink)]">الميدان</span></Link>
      <SidebarNav primary={primary} more={more} active={active} fold={isAdmin} />
    </aside>
    <div className="flex min-w-0 flex-1 flex-col md:pl-5 md:pr-1 lg:pl-6 lg:pr-2">
      <MobileNav items={items} active={active} name={name} role={role} manager={manager} title={title} home={home} />
      <TopBar title={title} role={role} name={name} email={email} roleLabel={roleLabel} initials={initials} palette={isAdmin} />
      <main className="es-page flex-1 p-4 pb-32 sm:p-5 sm:pb-32 md:px-0 md:pb-8 md:pt-3"><ShellHeading title={title} />{children}</main>
    </div>
    {isAdmin && <CommandPalette pages={items.map(strip)} />}
    <GlobalFx />
    <DeviceReport />
    {!isAdmin && <OfflineOutbox />}
    <OfflineWarm paths={[home, ...items.map((n) => n.href).filter((h) => h !== home), ...(isAdmin ? [] : REP_OFFLINE_PAGES)]} />
  </div>;
}
