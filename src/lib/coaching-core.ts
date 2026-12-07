import { z } from "zod";
import { isIsoDate } from "@/lib/validation";

/** Pure rules of the field coaching rides (lib/coaching reads and writes them): the competencies, the scale, who sees what, trends and coverage. */

/** The fixed competency list a ride is scored on. A competency that was not observed is left unscored. */
export const COMPETENCIES = [
  { key: "planning", label: "التحضير والتخطيط" },
  { key: "opening", label: "الافتتاح وبناء العلاقة" },
  { key: "needs", label: "استكشاف احتياج الطبيب" },
  { key: "message", label: "عرض المنتج والرسائل الأساسية" },
  { key: "objections", label: "التعامل مع الاعتراضات" },
  { key: "commitment", label: "طلب الالتزام والطلب" },
  { key: "samples", label: "إدارة العينات" },
  { key: "crm", label: "دقة التسجيل في البرنامج" },
] as const;
export type Competency = typeof COMPETENCIES[number]["key"];
const KEYS = COMPETENCIES.map(c => c.key) as [Competency, ...Competency[]];

/** The 4-level scale of every competency and of the overall rating. */
export const LEVELS: Record<number, string> = { 1: "يحتاج تطوير", 2: "مقبول", 3: "جيد", 4: "متميز" };
export const levelTone = (n: number | null | undefined) => !n ? "mute" as const : n >= 3 ? "ok" as const : n >= 2 ? "warn" as const : "bad" as const;

/** A rep without a shared ride for longer than this is flagged on the coverage list. */
export const STALE_DAYS = 30;
/** The coverage average looks back this far. */
export const AVG_DAYS = 90;
export const MAX_ACTIONS = 5;

export type Scores = Partial<Record<Competency, number>>;
export type Action = { title: string; due: string };

const level = z.number().int().min(1).max(4);
const action = z.object({ title: z.string().trim().min(3, "اكتب الإجراء المتفق عليه (3 أحرف على الأقل)").max(200), due: z.string().refine(isIsoDate, "تاريخ الإجراء غير صحيح") });
/** What the coach saves (any subset; a shared ride keeps its actions as tasks, so `actions` only applies to a draft). */
export const rideSaveSchema = z.object({
  visitIds: z.array(z.string().uuid()).max(40).optional(),
  scores: z.partialRecord(z.enum(KEYS), level.nullable()).optional(),
  strengths: z.string().trim().max(2000).optional(),
  development: z.string().trim().max(2000).optional(),
  overall: level.nullable().optional(),
  actions: z.array(action).max(MAX_ACTIONS, `${MAX_ACTIONS} إجراءات كحد أقصى`).optional(),
});
export const actionSchema = action;

/** Why a draft cannot be shared yet, or null. */
export function shareProblem(r: { overall: number | null; scores: Scores; actions: Action[] }): string | null {
  if (!Object.values(r.scores).some(Boolean)) return "قيّم كفاءة واحدة على الأقل";
  if (!r.overall) return "اختر التقييم العام";
  if (!r.actions.length) return "أضف إجراءً متفقًا عليه واحدًا على الأقل";
  return null;
}

/* ───── who sees what ───── */

export type Viewer = { id: string; kind: "owner" | "manager" | "rep" };
type RideAccess = { coach_id: string; rep_id: string; status: string };
/** The owner and the sales manager coach (the session reports the manager as admin with `manager`); a rep reads. */
export function viewerOf(u: { id: string; role: string; manager?: boolean }): Viewer | null {
  if (u.role === "admin") return { id: u.id, kind: u.manager ? "manager" : "owner" };
  return u.role === "sales_rep" ? { id: u.id, kind: "rep" } : null;
}
/** The owner sees every ride; the manager his own and the shared ones; a rep only his own shared rides, never a draft. */
export function canSeeRide(v: Viewer, r: RideAccess) {
  if (v.kind === "owner" || r.coach_id === v.id) return true;
  if (r.status !== "shared") return false;
  return v.kind === "manager" || r.rep_id === v.id;
}
/** Only the coach who wrote a ride edits it. */
export const canEditRide = (v: Viewer, r: RideAccess) => v.kind !== "rep" && r.coach_id === v.id;
/** The same rule as canSeeRide in SQL on alias `r`, with the viewer id as parameter `$n`. */
export function seeRideSql(v: Viewer, n: number, r = "r") {
  if (v.kind === "owner") return "true";
  if (v.kind === "manager") return `(${r}.coach_id=$${n} OR ${r}.status='shared')`;
  return `(${r}.rep_id=$${n} AND ${r}.status='shared')`;
}

/* ───── numbers ───── */

const round1 = (n: number) => Math.round(n * 10) / 10;
/** The mean of the scored competencies (one decimal), or null when none was scored. */
export function scoreAverage(scores: Scores | number[]): number | null {
  const xs = (Array.isArray(scores) ? scores : Object.values(scores)).filter((x): x is number => typeof x === "number" && x > 0);
  return xs.length ? round1(xs.reduce((a, x) => a + x, 0) / xs.length) : null;
}

export type TrendPoint = { date: string; score: number };
export type CompetencyTrend = { key: Competency; label: string; points: TrendPoint[]; latest: number | null; delta: number | null };
/** Per competency, its scores across rides in date order; delta = the last score minus the one before it. */
export function competencyTrends(rides: Array<{ date: string; scores: Scores }>): CompetencyTrend[] {
  const sorted = [...rides].sort((a, b) => a.date.localeCompare(b.date));
  return COMPETENCIES.map(({ key, label }) => {
    const points = sorted.flatMap(r => r.scores[key] ? [{ date: r.date, score: r.scores[key]! }] : []);
    const last = points.at(-1)?.score ?? null, prev = points.at(-2)?.score ?? null;
    return { key, label, points, latest: last, delta: last !== null && prev !== null ? last - prev : null };
  });
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

export type CoverageRow = { id: string; name: string; last: string | null; month: number; avg: number | null; open: number };
/** Days since the last shared ride and whether the rep is overdue for one (never coached counts as overdue). */
export function coverageFlag(last: string | null, today: string) {
  const days = last ? daysBetween(last, today) : null;
  return { days, stale: days === null || days > STALE_DAYS };
}
/** Overdue reps first (the longest wait first), then by name. */
export function sortCoverage<T extends CoverageRow>(rows: T[], today: string) {
  return rows.map(r => ({ ...r, ...coverageFlag(r.last, today) }))
    .sort((a, b) => Number(b.stale) - Number(a.stale) || (b.days ?? 1e9) - (a.days ?? 1e9) || a.name.localeCompare(b.name, "ar"));
}
