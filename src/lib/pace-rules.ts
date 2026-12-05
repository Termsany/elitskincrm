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
