/**
 * «المخزون» (pure part): what Daftra holds per item against how fast it sells.
 *   daily = units sold in the last 30 days ÷ 30 (after returns) · cover = balance ÷ daily, in days
 * States, worst first: out (nothing left and it sold in the last 90 days), low (cover under LOW_COVER_DAYS, or at or
 * under Daftra's own low-stock limit), ok, idle (stock on hand but no sale in 90 days), none (no stock, no sales),
 * unknown (Daftra sent no balance). A cover is never invented when nothing sold in the 30 days.
 */
export const LOW_COVER_DAYS = 14;
export type StockState = "out" | "low" | "ok" | "idle" | "none" | "unknown";
export const STOCK_AR: Record<StockState, string> = { out: "نفد", low: "يقارب النفاد", ok: "متوفر", idle: "راكد", none: "لا رصيد ولا مبيعات", unknown: "الرصيد غير متاح من دفترة" };
const ORDER: StockState[] = ["out", "low", "ok", "idle", "unknown", "none"];
export const stateRank = (s: StockState) => ORDER.indexOf(s);

export function stockState(x: { balance: number | null; sold30: number; sold90: number; low: number | null }): { state: StockState; cover: number | null } {
  if (x.balance === null) return { state: "unknown", cover: null };
  const cover = x.sold30 > 0 ? Math.floor(Math.max(0, x.balance) / (x.sold30 / 30)) : null;
  if (x.balance <= 0) return { state: x.sold90 > 0 ? "out" : "none", cover: x.sold90 > 0 ? 0 : null };
  if ((cover !== null && cover < LOW_COVER_DAYS) || (x.low !== null && x.low > 0 && x.balance <= x.low)) return { state: "low", cover };
  if (!(x.sold90 > 0)) return { state: "idle", cover: null };
  return { state: "ok", cover };
}
