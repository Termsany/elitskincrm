/**
 * «الأوردرات», the rules (pure, shared by the server and the screen): the steps, who may move an order at each one, the
 * lowest price, and lateness in working hours (Sunday to Thursday, 9:00 to 17:00 in Riyadh).
 */
export const STAGES = ["returned", "manager", "approval", "print", "deliver"] as const;
export type OpenStage = (typeof STAGES)[number];
export type Stage = OpenStage | "done" | "rejected" | "cancelled";
export const STAGE_AR: Record<Stage, string> = { returned: "المندوب", manager: "المدير", approval: "الاعتماد", print: "الطباعة", deliver: "التسليم", done: "تم التسليم", rejected: "مرفوض", cancelled: "ملغي" };
export const isOpen = (s: string): s is OpenStage => (STAGES as readonly string[]).includes(s);

export type Hours = Record<OpenStage, number> & { supply: number };
export const HOURS: Hours = { returned: 8, manager: 4, approval: 4, print: 8, deliver: 16, supply: 24 };

/* ── working hours ── */
const H = 3600_000, OFFSET = 3 * H, DAY = 24 * H, OPEN = 9, CLOSE = 17; // Riyadh is UTC+3 all year
/** Sunday (0) to Thursday (4). */
const works = (day: number) => new Date(day * DAY).getUTCDay() < 5;
/** Working hours between two moments (0 when b is not after a). */
export function workHours(a: number, b: number): number {
  if (!(b > a)) return 0;
  const x = a + OFFSET, y = b + OFFSET; let sum = 0;
  for (let d = Math.floor(x / DAY); d <= Math.floor(y / DAY); d++) if (works(d)) sum += Math.max(0, Math.min(y, d * DAY + CLOSE * H) - Math.max(x, d * DAY + OPEN * H));
  return sum / H;
}
/** The moment `hours` working hours after `from`. */
export function addWorkHours(from: number, hours: number): number {
  let t = from + OFFSET, left = hours * H;
  for (let i = 0; i < 2000; i++) {
    const d = Math.floor(t / DAY), open = Math.max(t, d * DAY + OPEN * H), room = d * DAY + CLOSE * H - open;
    if (works(d) && room > 0) { if (left <= room) return open + left - OFFSET; left -= room; }
    t = (d + 1) * DAY;
  }
  return t - OFFSET;
}

/* ── the lowest price ── */
/**
 * The price under which the owner's approval is needed: Daftra's «أقل سعر», or the list price when Daftra has none.
 * It holds from the item's quantity up («أقل سعر للكميات»); a smaller order has the list price.
 * A lowest price above the list price cannot be right (a box typed against a vial): it is not used.
 */
export const floorOf = (list: number, min: number | null, minQty = 1, qty = minQty) => min && min > 0 && (!list || min <= list) && qty >= minQty ? min : list;
export const minProblem = (list: number, min: number | null): "none" | "above" | null => !min || min <= 0 ? "none" : list > 0 && min > list ? "above" : null;
export type PriceLine = { quantity: number; price: number; floor: number };
export const isLow = (l: Pick<PriceLine, "price" | "floor">) => l.price < l.floor - 0.001;

/* ── who may do what ── */
export type Viewer = { id: string; kind: "rep" | "manager" | "owner"; printer: boolean };
export const ACTIONS = ["approve", "return", "reject", "print", "deliver", "cancel", "resubmit", "nudge"] as const;
export type Action = (typeof ACTIONS)[number];
export function allowed(v: Viewer, o: { rep_id: string; stage: Stage }): Action[] {
  const own = o.rep_id === v.id, owner = v.kind === "owner", out: Action[] = [];
  if (!isOpen(o.stage)) return out;
  if (o.stage === "returned" && own) out.push("resubmit");
  if (o.stage === "manager" && (v.kind === "manager" || owner)) out.push("approve", "return", "reject");
  if (o.stage === "approval" && owner) out.push("approve", "return", "reject"); // the owner's alone, whatever the price
  if (o.stage === "print" && (owner || v.printer)) out.push("print");
  if (o.stage === "deliver" && (own || owner)) out.push("deliver");
  if (owner || (own && (o.stage === "returned" || o.stage === "manager"))) out.push("cancel");
  if (owner && o.stage !== "approval") out.push("nudge");
  return out;
}
export const NEXT: Record<Exclude<Action, "nudge">, (s: Stage) => Stage> = {
  approve: s => s === "manager" ? "approval" : "print", return: () => "returned", reject: () => "rejected",
  print: () => "deliver", deliver: () => "done", cancel: () => "cancelled", resubmit: () => "manager",
};
/** An order that waits on this viewer (his own step; the owner can also move the others, but they do not wait on him). */
export const waitsOn = (v: Viewer, o: { rep_id: string; stage: Stage }) => o.stage === "returned" || o.stage === "deliver" ? o.rep_id === v.id
  : o.stage === "manager" ? v.kind === "manager" : o.stage === "approval" ? v.kind === "owner" : o.stage === "print" ? v.printer : false;

/* ── lateness ── */
type Timed = { stage: Stage; since: number; short: boolean };
export const limitOf = (o: Timed, h: Hours) => !isOpen(o.stage) ? 0 : h[o.stage] + (o.stage === "deliver" && o.short ? h.supply : 0);
export function timing(o: Timed, h: Hours, now: number) {
  if (!isOpen(o.stage)) return { spent: 0, limit: 0, late: 0, eta: null };
  const spent = workHours(o.since, now), limit = limitOf(o, h);
  let rest = Math.max(0, limit - spent);
  for (const s of STAGES.slice(STAGES.indexOf(o.stage) + 1)) rest += h[s];
  if (o.short && o.stage !== "deliver") rest += h.supply;
  return { spent, limit, late: Math.max(0, spent - limit), eta: addWorkHours(now, rest) };
}
/** «3 ساعات عمل»، «يوم عمل»، «يومي عمل و3 س». */
export function hoursAr(h: number): string {
  const n = Math.floor(h);
  if (n < 1) return "أقل من ساعة";
  if (n < 8) return n === 1 ? "ساعة عمل" : n === 2 ? "ساعتي عمل" : `${n} ساعات عمل`;
  const d = Math.floor(n / 8), r = n % 8;
  return `${d === 1 ? "يوم عمل" : d === 2 ? "يومي عمل" : `${d} ${d < 11 ? "أيام" : "يوم"} عمل`}${r ? ` و${r} س` : ""}`;
}

/** Arabic names compared the way people type them. */
export const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();

/* ── what the API returns ── */
export type OrderLine = { product_id: number; name: string; quantity: number; price: number; list: number; floor: number; stock?: number | null };
export type OrderEvent = { action: string; from: Stage | null; to: Stage; at: string; by: string; note: string };
export type Order = {
  id: string; no: number; rep_id: string; rep: string; client: string; city: string; client_key: string; is_new: boolean; stage: Stage; since: string; created_at: string;
  reason: string; note: string; invoice_no: string; bill_to: string; received_by: string; nudged: boolean; short?: boolean;
  lines: OrderLine[]; total: number; low: boolean; spent: number; limit: number; late: number; eta: string | null; holder: string; can: Action[]; mine: boolean; undo: boolean; events: OrderEvent[];
};
export type NeedLine = { name: string; wanted: number; stock: number };
export type OrdersData = { me: Viewer; hours: Hours; orders: Order[]; averages: Array<{ stage: OpenStage; hours: number | null }>; need?: NeedLine[] };
export type PriceItem = { id: number; name: string; price: number; min: number | null; min_qty: number; problem?: "none" | "above" | null; shown: boolean; stock?: number | null };
export type OrderClient = { key: string; name: string; city: string; is_new: boolean };
