/**
 * The one rule for rep expense totals (no db import, so client screens use it too).
 * Spent = approved or reimbursed: the rep's expense total on the rep board, the system pulse, the expenses screens and the shared field feed.
 * Pending is always shown on its own. A category's monthly cap counts every expense not rejected, so a pending one that would break the cap is flagged.
 */
export const EXPENSE_COUNTED = ["approved", "reimbursed"] as const;
export const isCountedExpense = (status: string) => (EXPENSE_COUNTED as readonly string[]).includes(status);
export const countedExpenseSql = (e = "e") => `${e}.status IN ('approved','reimbursed')`;
export const capExpenseSql = (e = "e") => `${e}.status<>'rejected'`;
export const countsTowardCap = (status: string) => status !== "rejected";
