type DashboardRole = "admin" | "manager" | "sales_rep";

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

// the owner: «Status» (it carries the sales), the home, then what waits on him
const ADMIN_MOBILE_LINKS: DashboardMobileLink[] = [
  { href: "/admin/status", label: "Status", icon: "coverage" },
  { href: "/admin", label: "الرئيسية", icon: "dashboard" },
  { href: "/work", label: "القرارات", icon: "work" },
  { href: "/doctors", label: "الأطباء", icon: "doctors" },
  { href: "#more", label: "المزيد", icon: "more" },
];

// the sales manager: his day is the team, its visits and its plans
const MANAGER_MOBILE_LINKS: DashboardMobileLink[] = [
  { href: "/admin/team", label: "الفريق", icon: "reps" },
  { href: "/work", label: "القرارات", icon: "work" },
  { href: "/visits", label: "الزيارات", icon: "visits" },
  { href: "/plans", label: "الخطط", icon: "calendar" },
  { href: "#more", label: "المزيد", icon: "more" },
];

export function dashboardMobileLinks(role: DashboardRole): DashboardMobileLink[] {
  return role === "manager" ? MANAGER_MOBILE_LINKS : role === "admin" ? ADMIN_MOBILE_LINKS : REP_MOBILE_LINKS;
}
