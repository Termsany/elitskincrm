import MobileNav from "./MobileNav";
import Link from "next/link";
import SidebarNav from "./SidebarNav";
import TopBar from "./TopBar";
import { BrandMark } from "@/components/Logo";
import CommandPalette from "@/components/CommandPalette";
import GlobalFx from "@/components/GlobalFx";
import DeviceReport from "@/components/DeviceReport";
import OfflineWarm from "@/components/OfflineWarm";
import { getCurrentUser } from "@/lib/session";
import { ThemeToggle } from "@/components/ThemeToggle";

type NavItem = { href: string; label: string; icon: string; show: boolean; group: "primary" | "more" };

export async function AppShell({ role: role0, email, name, jobTitle, productName, children, active }: { role: string; email: string; name: string; jobTitle?: string; productName: string | null; children: React.ReactNode; active?: string }) {
  // sales manager: admin navigation for sales work, without company accounts (see lib/manager-scope)
  const manager = !!(await getCurrentUser().catch(() => null))?.manager;
  const role = manager ? "admin" : role0, isAdmin = role === "admin";
  const NAV: NavItem[] = [
    // ── primary: the field work (always visible) ──
    { href: isAdmin ? "/admin" : "/", label: isAdmin ? "الرئيسية" : "يومي", icon: "dashboard", show: true, group: "primary" },
    { href: "/work", label: "القرارات", icon: "work", show: isAdmin, group: "primary" }, // the one decisions queue
    { href: "/admin/reps", label: "المناديب", icon: "reps", show: isAdmin, group: "primary" },
    { href: "/visits", label: "الزيارات", icon: "visits", show: true, group: "primary" },
    { href: "/doctors", label: "الأطباء والعيادات", icon: "doctors", show: true, group: "primary" },
    { href: "/plans", label: isAdmin ? "الخطط" : "خطتي", icon: "calendar", show: true, group: "primary" },
    { href: "/sales", label: isAdmin ? "المبيعات" : "مبيعاتي", icon: "sales", show: true, group: "primary" },
    { href: "/expenses", label: isAdmin ? "المصروفات" : "مصروفاتي", icon: "wallet", show: !manager, group: "primary" },
    { href: "/admin/custody", label: "العهدة", icon: "receipt", show: isAdmin && !manager, group: "primary" },
    { href: "/admin/reports", label: "التقارير", icon: "reports", show: isAdmin, group: "primary" },
    // ── more (secondary, collapsed) ──
    { href: "/products", label: "المنتجات", icon: "products", show: !isAdmin || manager, group: "more" },
    { href: "/admin/products", label: "المنتجات", icon: "products", show: isAdmin && !manager, group: "more" },
    { href: "/library", label: "مكتبة المستندات", icon: "library", show: true, group: "more" },
    { href: "/work", label: "الطلبات والإجازات", icon: "work", show: !isAdmin, group: "more" },
    { href: "/coaching", label: "تطويري", icon: "trophy", show: !isAdmin, group: "more" },
    { href: "/admin/requests", label: "الطلبات والإجازات", icon: "requests", show: isAdmin && !manager, group: "more" },
    { href: "/guide", label: "دليل المندوب", icon: "guide", show: !isAdmin, group: "more" },
    { href: "/admin/system", label: "صحة النظام", icon: "compliance", show: isAdmin && !manager, group: "more" },
    { href: "/account", label: "الإعدادات", icon: "account", show: true, group: "more" },
  ];
  const items = NAV.filter((n) => n.show);
  const strip = ({ href, label, icon }: NavItem) => ({ href, label, icon });
  const primary = items.filter((n) => n.group === "primary").map(strip);
  const more = items.filter((n) => n.group === "more").map(strip);
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();

  const roleLabel = manager ? "مدير المبيعات" : isAdmin ? "مدير النظام" : (jobTitle || "مندوب") + (!isAdmin && productName ? ` · ${productName}` : "");
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const title = items.find((n) => isOn(n.href))?.label ?? "";
  const home = isAdmin ? "/admin" : "/";

  return <div className="es-shell min-h-screen flex flex-col lg:flex-row" dir="rtl">
    <aside className="es-rail hidden lg:flex" aria-label="القائمة الجانبية">
      <Link href={home} aria-label="eliteSkin — الرئيسية" className="mb-4 mt-1 rounded-2xl"><BrandMark size={46} /></Link>
      <SidebarNav primary={primary} more={more} active={active} />
      <div className="relative mt-auto" data-tip="الوضع الليلي / الفاتح"><ThemeToggle label={false} className="es-rail-btn text-[18px]" /></div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col lg:pl-6 lg:pr-2">
      <MobileNav items={items} active={active} name={name} role={role}/>
      <TopBar title={title} role={role} name={name} email={email} roleLabel={roleLabel} initials={initials} palette={isAdmin} />
      <main className="es-page flex-1 p-4 pb-32 sm:p-5 sm:pb-32 lg:px-0 lg:pb-8 lg:pt-3">{children}</main>
    </div>
    {isAdmin && <CommandPalette />}
    <GlobalFx />
    <DeviceReport />
    <OfflineWarm paths={role0 === "admin" ? ["/admin"] : ["/", "/visits/new"]} />
  </div>;
}
