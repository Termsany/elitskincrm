import { riyadhNow } from "@/lib/fmt";
type ForecastLine = { clinic_id: string; product_id: string; quantity: number };
export const monthKey = (s: unknown): string => { if (typeof s !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw new Error('Invalid month'); return s; };
export { riyadhNow };
export const validateLines = (lines: unknown): ForecastLine[] => { if (!Array.isArray(lines) || lines.length > 1000 || !lines.length) throw new Error('Lines required'); const seen = new Set<string>(); return lines.map(x => { if (!x || typeof x !== 'object' || typeof x.clinic_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.clinic_id) || typeof x.product_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.product_id) || !Number.isSafeInteger(x.quantity) || x.quantity <= 0 || x.quantity > 1000000) throw new Error('Invalid line'); const key = `${x.clinic_id}:${x.product_id}`; if (seen.has(key)) throw new Error('Duplicate line'); seen.add(key); return { clinic_id:x.clinic_id, product_id:x.product_id, quantity:x.quantity }; }); };
export const canSubmit = (month: string, now = new Date(), exception = false) => { const today = riyadhNow(now); return month === today.month && (today.day <= 3 || exception); };
export const paceWarning = (day: number, actual: number, target: number, daysInMonth = 30) => day > 10 && target > 0 && actual < target * day / daysInMonth;
export const deadlineReminder = (submitted: Date, now = new Date()) => now.getTime() - submitted.getTime() >= 48*60*60*1000;

export const canCloseAfter = (month: string, now = new Date()) => { const today = riyadhNow(now); const lastDay = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate(); return monthKey(month) < today.month || (month === today.month && today.day >= lastDay); };
