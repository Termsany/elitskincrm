import type { Gap } from "@/lib/data-gaps";
import type { Morning } from "@/lib/morning-summary";
import type { RepToday } from "./HomeTop";

/** What GET /api/admin/dashboard gives the home and «المتابعة». */
type Box = { key: string; label: string; noun: [string, string]; count: number };
export type D = {
  manager?: boolean;
  greeting: string; name: string; today: string; pendingTotal: number;
  inbox: Array<Box & { items: Array<{ id: string; title: string; owner: string | null; at: string; href: string }> }>;
  gaps?: Gap[]; morning?: Morning | null;
  pulse: { today: { active: number; reps: number }; quality: { week: number; lastWeek: number }; visits: { week: number; lastWeek: number }; coverage: Array<{ cls: string; total: number; visited: number }> };
  team: RepToday[];
  insights: Array<{ id?: string; tone: string; icon: string; title: string; text: string; href: string }>;
  activity: Array<{ kind: string; at: string; who: string; what: string; href: string }>;
};
/* Calm look for the dashboard: one-colour soft icons, no looping or hover motion, short transitions only. */
export const CALM = `
.calm .group:hover .es-ico{animation:none!important}
.calm .dz-in,.calm .es-card-in{animation-duration:.22s!important;animation-delay:0ms!important}
.calm .dp-cta:hover{transform:none}
@media (prefers-reduced-motion:reduce){.calm *{animation:none!important;transition:none!important}}`;
