/** Small shared helpers used across the CRM — one definition each, safe in the browser and on the server. */
export { riyadhToday, riyadhNow, riyadhMonth } from "@/lib/riyadh-day";

/** The display locale: Arabic month and day names with Latin digits. */
export const L = "ar-EG-u-nu-latn";

/** Any canonical UUID text (8-4-4-4-12 hex), as accepted by PostgreSQL's uuid type. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** YYYY-MM-DD plus n days (calendar days, no time-zone drift). */
export const addDays = (d: string, n: number) => { const t = new Date(`${d.slice(0, 10)}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

/** Number with thousands separators: 12,400 (whole unless d decimals are asked for; 0 when empty). */
export const num = (n: number | string | null | undefined, d = 0) => { const v = Number(n) || 0; return d ? v.toLocaleString("en-US", { maximumFractionDigits: d }) : Math.round(v).toLocaleString("en-US"); };
/** Riyals: 12,400 ر.س, or with d decimals 12,400.50 ر.س (— when empty). */
export const sar = (n: number | null | undefined, d = 0) => n === null || n === undefined || !Number.isFinite(n) ? "—"
  : `${d ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : Math.round(n).toLocaleString("en-US")} ر.س`;
/** Riyals keeping halalas only when there are any (expenses, custody). */
export const sarExact = (n: number) => sar(n, n % 1 ? 2 : 0);
/** Compact amount for tiles and charts: 1.2M, 350K, 900. */
export const short = (n: number) => { const a = Math.abs(n || 0); return a >= 1e6 ? `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0)); };
/**
 * Whole percent of a over b. With no base (b = 0) the share is undefined, so this returns null and the screen shows «—»;
 * a caller that wants 0 there writes `pct(a, b) ?? 0`.
 */
export const pct = (a: number, b: number): number | null => b ? Math.round((a / b) * 100) : null;

/** «مندوب واحد»، «مندوبان»، «3 مناديب»، «12 مندوبًا»: an Arabic counted noun from its [one, two, plural, accusative] forms. */
export const counted = (n: number, [one, two, few, many]: readonly [string, string, string, string]) => n === 1 ? `${one} واحد` : n === 2 ? two : `${n} ${n <= 10 ? few : many}`;
export const REPS = ["مندوب", "مندوبان", "مناديب", "مندوبًا"] as const;
