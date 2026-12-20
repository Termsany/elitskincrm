/**
 * The one sales-pace scale (no db import, so client code can use it). Pace = projected month-end sales ÷ month target
 * (lib/sales-pace). Every screen, nudge and report colours and flags a rep with these thresholds.
 */
/** Under this % of the month target the rep is behind. */
export const PACE_BEHIND_PCT = 85;
/** From this % the rep is on track. */
export const PACE_GOOD_PCT = 95;
type PaceStatus = "good" | "warn" | "bad" | "none";
export const paceStatus = (pct: number | null): PaceStatus => pct === null ? "none" : pct >= PACE_GOOD_PCT ? "good" : pct >= PACE_BEHIND_PCT ? "warn" : "bad";
export const PACE_COLOR: Record<PaceStatus, string> = { good: "var(--accent-strong)", warn: "var(--warn)", bad: "var(--danger)", none: "var(--muted)" };

/**
 * The pace figures of one month target — the one formula for a rep and for the team (unrounded; round for display).
 * `workDays` are the month's working days and `passed` those up to today. After the last working day `days_left` is 0
 * and the daily need does not apply (`required_per_day` 0): what is still missing is `remaining`. Without working days
 * (a rep on leave all month) there is no pace: `pct` is null.
 */
export function paceFigures(target: number, actual: number, workDays: number, passed: number) {
  const days_left = Math.max(0, workDays - passed), remaining = Math.max(0, target - actual);
  const daily_avg = passed ? actual / passed : 0, projected = passed ? daily_avg * workDays : 0;
  return {
    days_left, remaining, daily_avg, projected, expected_today: workDays ? target * passed / workDays : 0, gap: Math.max(0, target - projected),
    pct: target > 0 && workDays > 0 ? Math.round(projected / target * 100) : null,
    required_per_day: days_left ? remaining / days_left : 0,
  };
}
