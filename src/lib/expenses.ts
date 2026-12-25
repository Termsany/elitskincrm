import { riyadhToday } from "@/lib/fmt";
import { query, pool } from "@/lib/db";
import { UUID_RE } from "@/lib/ids";
import { capExpenseSql } from "@/lib/expense-rules";
import { notify } from "@/lib/notifications/notify";
import { custodyAvailable, lockRep } from "@/lib/custody";

const VAT_RATE = 0.15;
const MAX_AGE_DAYS = 60;
type ExpenseStatus = "pending" | "approved" | "rejected" | "reimbursed";
/** The rep pays an expense out of his cash custody only up to what is still free there (checked under the custody lock). */
export async function checkCustodyFunds(db: Parameters<typeof custodyAvailable>[0], repId: string, amount: number, release = 0) {
  await lockRep(db, repId);
  const free = await custodyAvailable(db, repId, release);
  if (amount > free) throw new ExpenseError(free > 0 ? `المبلغ أكبر من رصيد العهدة المتاح (${free.toLocaleString("en-US")} ر.س). سجّله دون العهدة أو قسّمه.` : "لا يوجد رصيد متاح في عهدتك؛ سجّل المصروف دون العهدة", 409);
}
export const STATUS_LABEL: Record<ExpenseStatus, string> = { pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", reimbursed: "تم الصرف" };

export type Category = { id: string; code: string; name: string; icon: string; monthly_cap: number | null; receipt_required_above: number; allows_doctor: boolean; active: boolean; sort: number; destinations?: Destination[] };
/** A fixed trip: the rep picks the place, the amount is the agreed one. */
export type Destination = { id: string; name: string; amount: number; active: boolean };
type ExpenseRow = {
  id: string; rep_id: string; rep_name: string; category_id: string; category_code: string; category_name: string; category_icon: string;
  expense_date: string; amount: number; vat_amount: number; merchant: string; description: string; doctor_id: string | null; doctor_name: string | null;
  status: ExpenseStatus; review_note: string; reviewer_name: string | null; reviewed_at: string | null; reimbursed_at: string | null; payment_ref: string;
  created_at: string; receipts: Array<{ id: string; file_name: string; mime_type: string }>; paid_from_custody: boolean; destination_id: string | null;
  flags: string[];
};

export class ExpenseError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** Riyadh calendar date (YYYY-MM-DD). */
const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const validDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const money = (v: unknown) => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

type ExpenseInput = { category_id: string; expense_date: string; amount: number; vat_amount: number; merchant: string; description: string; doctor_id: string | null; paid_from_custody: boolean; destination_id: string | null };

/** Validates a rep's expense payload against policy. `today` is injectable for tests. */
export function parseExpense(body: unknown, cats: Category[], today = riyadhToday()): ExpenseInput {
  if (!body || typeof body !== "object") throw new ExpenseError("بيانات غير صحيحة");
  const b = body as Record<string, unknown>;
  const cat = cats.find(c => c.id === b.category_id && c.active);
  if (!cat) throw new ExpenseError("اختر بند المصروف");
  // a fixed trip: the amount is the agreed one, whatever the device sent
  let dest: Destination | null = null;
  if (b.destination_id) {
    dest = (cat.destinations || []).find(d => d.id === b.destination_id && d.active) || null;
    if (!dest) throw new ExpenseError("هذه الوجهة غير متاحة. اختر وجهة من القائمة أو «وجهة أخرى»");
  }
  const amount = dest ? dest.amount : money(b.amount);
  if (!(amount > 0) || amount > 100000) throw new ExpenseError("يجب أن يكون المبلغ أكبر من صفر وأقل من 100,000");
  const date = String(b.expense_date ?? "");
  if (!validDay(date)) throw new ExpenseError("تاريخ غير صحيح");
  if (date > today) throw new ExpenseError("لا يمكن تسجيل مصروف بتاريخ مستقبلي");
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 864e5;
  if (age > MAX_AGE_DAYS) throw new ExpenseError(`لا تُقبل المصروفات الأقدم من ${MAX_AGE_DAYS} يومًا`);
  const taxInvoice = b.tax_invoice === true || b.tax_invoice === "true";
  const vat = taxInvoice ? Math.round((amount * VAT_RATE / (1 + VAT_RATE)) * 100) / 100 : 0;
  const merchant = String(b.merchant ?? "").trim().slice(0, 120);
  const description = (String(b.description ?? "").trim() || (dest ? `سفر إلى ${dest.name}` : "")).slice(0, 500);
  if (description.length < 3) throw new ExpenseError("اكتب وصفًا موجزًا للمصروف");
  let doctor: string | null = null;
  if (b.doctor_id) {
    if (!cat.allows_doctor) throw new ExpenseError("هذا البند لا يرتبط بطبيب");
    if (typeof b.doctor_id !== "string" || !UUID_RE.test(b.doctor_id)) throw new ExpenseError("طبيب غير صحيح");
    doctor = b.doctor_id;
  }
  const custody = b.paid_from_custody === true || b.paid_from_custody === "true";
  return { category_id: cat.id, expense_date: date, amount, vat_amount: vat, merchant, description, doctor_id: doctor, paid_from_custody: custody, destination_id: dest ? dest.id : null };
}

export async function categories(all = false): Promise<Category[]> {
  const r = await query(`SELECT c.id, c.code, c.name, c.icon, c.monthly_cap::float8 monthly_cap, c.receipt_required_above::float8 receipt_required_above, c.allows_doctor, c.active, c.sort,
      COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'amount', d.amount::float8, 'active', d.active) ORDER BY d.sort, d.name)
                FROM expense_destinations d WHERE d.category_id=c.id ${all ? "" : "AND d.active"}), '[]') destinations
    FROM expense_categories c ${all ? "" : "WHERE c.active"} ORDER BY c.sort, c.name`);
  return r.rows as Category[];
}

/** Rows one expenses screen loads; the screen says so when it reaches it. Exports pass limit: null for every row. */
export const EXPENSE_LIST_CAP = 300;
type ListFilter = { repId?: string; status?: string; from?: string; to?: string; categoryId?: string; limit?: number | null };
export async function listExpenses(f: ListFilter): Promise<ExpenseRow[]> {
  const where: string[] = []; const vals: unknown[] = [];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace("?", `$${vals.length}`)); };
  if (f.repId) add("e.rep_id=?", f.repId);
  if (f.status && f.status !== "all") add("e.status=?", f.status);
  if (f.from) add("e.expense_date>=?::date", f.from);
  if (f.to) add("e.expense_date<=?::date", f.to);
  if (f.categoryId) add("e.category_id=?", f.categoryId);
  if (f.limit !== null) vals.push(Math.min(Math.max(f.limit ?? EXPENSE_LIST_CAP, 1), 2000));
  const r = await query(`
    SELECT e.id, e.rep_id, u.name rep_name, e.category_id, c.code category_code, c.name category_name, c.icon category_icon,
           e.expense_date::text expense_date, e.amount::float8 amount, e.vat_amount::float8 vat_amount, e.merchant, e.description,
           e.doctor_id, d.name doctor_name, e.status, e.review_note, rv.name reviewer_name, e.reviewed_at, e.reimbursed_at, e.payment_ref, e.created_at, e.paid_from_custody, e.destination_id,
           (e.destination_id IS NOT NULL AND EXISTS(SELECT 1 FROM expenses x WHERE x.id<>e.id AND x.rep_id=e.rep_id AND x.destination_id=e.destination_id AND x.status<>'rejected'
              AND date_trunc('month', x.expense_date)=date_trunc('month', e.expense_date))) dest_again,
           COALESCE((SELECT json_agg(json_build_object('id', r.id, 'file_name', r.file_name, 'mime_type', r.mime_type) ORDER BY r.created_at) FROM expense_receipts r WHERE r.expense_id=e.id), '[]') receipts,
           c.receipt_required_above::float8 receipt_required_above, c.monthly_cap::float8 monthly_cap,
           (SELECT COALESCE(sum(x.amount),0)::float8 FROM expenses x WHERE x.rep_id=e.rep_id AND x.category_id=e.category_id AND ${capExpenseSql("x")}
              AND date_trunc('month', x.expense_date)=date_trunc('month', e.expense_date)) month_used,
           EXISTS(SELECT 1 FROM expenses x WHERE x.id<>e.id AND x.rep_id=e.rep_id AND x.amount=e.amount AND x.expense_date=e.expense_date AND x.status<>'rejected') dup
    FROM expenses e JOIN users u ON u.id=e.rep_id JOIN expense_categories c ON c.id=e.category_id
    LEFT JOIN doctors d ON d.id=e.doctor_id LEFT JOIN users rv ON rv.id=e.reviewer_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY e.expense_date DESC, e.created_at DESC${f.limit === null ? "" : ` LIMIT $${vals.length}`}`, vals);
  return (r.rows as Array<ExpenseRow & { receipt_required_above: number; monthly_cap: number | null; month_used: number; dup: boolean; dest_again: boolean }>).map(x => {
    const flags: string[] = [];
    // a fixed trip has an agreed amount: no receipt is asked for
    if (!x.receipts.length && !x.destination_id && x.amount > x.receipt_required_above) flags.push("بدون إيصال");
    if (x.dest_again) flags.push("الوجهة نفسها مسجلة أكثر من مرة هذا الشهر");
    if (x.monthly_cap !== null && x.month_used > x.monthly_cap) flags.push(`تجاوز سقف البند (${Math.round(x.month_used)} / ${Math.round(x.monthly_cap)})`);
    if (x.dup) flags.push("مكرر محتمل");
    const { receipt_required_above: _a, monthly_cap: _b, month_used: _c, dup: _d, dest_again: _e, ...row } = x; void _a; void _b; void _c; void _d; void _e;
    return { ...row, flags };
  });
}

/** Admin decision on many expenses at once, atomically. */
export async function review(actor: string, ids: string[], action: "approve" | "reject" | "reimburse", note: string, paymentRef: string) {
  if (!ids.length || ids.length > 200 || ids.some(i => !UUID_RE.test(i))) throw new ExpenseError("اختيار غير صحيح");
  if (action === "reject" && note.trim().length < 3) throw new ExpenseError("اكتب سبب الرفض");
  const from = action === "reimburse" ? "approved" : "pending";
  const to = action === "approve" ? "approved" : action === "reject" ? "rejected" : "reimbursed";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rows = await client.query("SELECT id, rep_id, status, amount::float8 amount, paid_from_custody FROM expenses WHERE id = ANY($1::uuid[]) FOR UPDATE", [ids]);
    if (rows.rowCount !== ids.length) throw new ExpenseError("بعض المصروفات غير موجودة", 404);
    // paid out of the rep's custody: the company's cash already covered it, so it is never paid to him again
    if (action === "reimburse" && rows.rows.some((r: { paid_from_custody?: boolean }) => r.paid_from_custody)) throw new ExpenseError("المصروفات المدفوعة من العهدة لا تُصرف للمندوب، فهي مخصومة من رصيد عهدته", 409);
    const wrong = rows.rows.filter((r: { status: string }) => r.status !== from);
    if (wrong.length) throw new ExpenseError(action === "reimburse" ? "الصرف للمصروفات المعتمدة فقط" : "بعض المصروفات تمت مراجعتها بالفعل", 409);
    if (action === "reimburse") await client.query("UPDATE expenses SET status='reimbursed', reimbursed_by=$2, reimbursed_at=now(), payment_ref=$3, updated_at=now() WHERE id = ANY($1::uuid[])", [ids, actor, paymentRef.slice(0, 120)]);
    else await client.query("UPDATE expenses SET status=$2, reviewer_id=$3, reviewed_at=now(), review_note=$4, updated_at=now() WHERE id = ANY($1::uuid[])", [ids, to, actor, note.slice(0, 500)]);
    // one notification per rep summarising the decision
    const byRep = new Map<string, { n: number; sum: number }>();
    for (const r of rows.rows as Array<{ rep_id: string; amount: number }>) { const x = byRep.get(r.rep_id) || { n: 0, sum: 0 }; x.n++; x.sum += r.amount; byRep.set(r.rep_id, x); }
    const verb = to === "approved" ? "تم اعتماد" : to === "rejected" ? "تم رفض" : "تم صرف";
    for (const [rep, x] of byRep) await notify({ kind: `expense_${to}`, to: rep, message: `${verb} ${x.n} مصروف بقيمة ${x.sum.toLocaleString("en-US")} ريال${to === "rejected" && note ? `: ${note}` : ""}` }, client);
    await client.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'expense',$3,$4)", [actor, action, ids[0], JSON.stringify({ ids, note, paymentRef }).slice(0, 2000)]);
    await client.query("COMMIT");
    return { updated: ids.length };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
}

