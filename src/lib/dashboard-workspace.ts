type DashboardRole = "admin" | "sales_rep";

type DashboardMobileLink = {
  href: string;
  label: string;
  icon: string;
  primary?: boolean;
};

const REP_MOBILE_LINKS: DashboardMobileLink[] = [
  { href: "/", label: "يومي", icon: "dashboard" },
  { href: "/doctors", label: "الأطباء", icon: "doctors" },
  { href: "/visits/new", label: "زيارة", icon: "new-visit", primary: true },
  { href: "/plans", label: "خطتي", icon: "calendar" },
  { href: "#more", label: "المزيد", icon: "more" },
];

const ADMIN_MOBILE_LINKS: DashboardMobileLink[] = [
  { href: "/admin", label: "الرئيسية", icon: "dashboard" },
  { href: "/visits", label: "الزيارات", icon: "visits" },
  { href: "/admin/reps", label: "المناديب", icon: "reps" },
  { href: "/admin/reports", label: "التقارير", icon: "reports" },
  { href: "#more", label: "المزيد", icon: "more" },
];

export function dashboardMobileLinks(role: DashboardRole): DashboardMobileLink[] {
  return role === "admin" ? ADMIN_MOBILE_LINKS : REP_MOBILE_LINKS;
}
