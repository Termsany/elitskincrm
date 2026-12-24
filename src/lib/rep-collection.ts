/**
 * «التحصيل» for a rep (SRS screen 21): the open invoices of his customers, his own part of each (by his products), aged
 * from the due date, with the calls and payment promises he records. Read from the Daftra mirror; nothing is written to
 * Daftra. A recorded «paid» is the customer's word: the balance changes only when Daftra shows the payment.
 */
import { query, transaction } from "@/lib/db";
import { BUCKETS, bucketOf, needsPromise, RESULTS, type Bucket, type Result } from "@/lib/rep-collection-core";

export * from "@/lib/rep-collection-core";
export class CollectionError extends Error { constructor(message: string, public status = 400) { super(message); } }
type Actor = { id: string; role: string; manager?: boolean };
const r0 = (n: unknown) => Math.round(Number(n ?? 0));

/** SQL: the rep's open invoices with his proportional part of what is unpaid ($1 today, $2 rep). */
const OPEN = `SELECT i.id, i.no, i.client_id::text client_id, i.client_name, i.invoice_date::text AS date, i.due_days,
    (i.unpaid * x.part)::float8 unpaid, ($1::date - (i.invoice_date + i.due_days))::int late
  FROM daftra_invoices i JOIN (SELECT invoice_id, sum(value) v FROM daftra_sales_v WHERE rep_id = $2::uuid GROUP BY invoice_id) s ON s.invoice_id = i.id
  CROSS JOIN LATERAL (SELECT COALESCE(LEAST(1, s.v / NULLIF(i.net * CASE WHEN i.total > 0 THEN GREATEST(0, 1 - i.refund / i.total) ELSE 1 END, 0)), 0) AS part) x
  WHERE i.unpaid > 0 AND i.payment_status IN (0,1) AND i.client_id IS NOT NULL`;

export type Followup = { id: string; result: Result; promise_date: string | null; amount: number | null; note: string; at: string };
export type ClientRow = {
  client_id: string; name: string; unpaid: number; overdue: number; oldest_late: number | null; buckets: Record<Bucket, number>;
  invoices: { no: string; date: string; unpaid: number; late: number; bucket: Bucket }[];
  followups: Followup[];
  /** the latest follow-up is a promise: its date, amount and whether the date has passed with the balance still open */
  promise: { date: string; amount: number | null; broken: boolean } | null;
};
export type RepCollection = { today: string; total: number; overdue: number; buckets: Record<Bucket, number>; clients: ClientRow[]; broken: number };
const emptyBuckets = () => Object.fromEntries(BUCKETS.map(b => [b, 0])) as Record<Bucket, number>;

export async function repCollection(repId: string, today: string): Promise<RepCollection> {
  const [inv, fu] = await Promise.all([
    query<{ no: string; client_id: string; client_name: string; date: string; unpaid: number; late: number }>(`${OPEN} ORDER BY late DESC, i.invoice_date`, [today, repId]),
    query<Followup & { client_id: string }>(`SELECT id::text id, client_id::text client_id, result, promise_date::text promise_date, amount::float8 amount, note, created_at AS at
      FROM collection_followups WHERE rep_id = $1 AND created_at > now() - interval '180 days' ORDER BY created_at DESC`, [repId]),
  ]);
  const map = new Map<string, ClientRow>();
  for (const i of inv.rows) {
    if (i.unpaid < 0.5) continue;
    const c = map.get(i.client_id) ?? { client_id: i.client_id, name: i.client_name, unpaid: 0, overdue: 0, oldest_late: null, buckets: emptyBuckets(), invoices: [], followups: [], promise: null };
    const b = bucketOf(i.late);
    c.unpaid += i.unpaid; c.buckets[b] += i.unpaid; if (i.late > 0) { c.overdue += i.unpaid; c.oldest_late = Math.max(c.oldest_late ?? 0, i.late); }
    c.invoices.push({ no: i.no, date: i.date, unpaid: r0(i.unpaid), late: i.late, bucket: b });
    map.set(i.client_id, c);
  }
  const clients = [...map.values()].map(c => {
    const f = fu.rows.filter(x => x.client_id === c.client_id).slice(0, 5).map(({ client_id: _c, ...x }) => x), last = f[0];
    return { ...c, unpaid: r0(c.unpaid), overdue: r0(c.overdue), buckets: Object.fromEntries(BUCKETS.map(b => [b, r0(c.buckets[b])])) as Record<Bucket, number>, followups: f,
      promise: last && needsPromise(last.result) && last.promise_date ? { date: last.promise_date, amount: last.amount, broken: last.promise_date < today } : null };
  }).sort((a, b) => b.overdue - a.overdue || b.unpaid - a.unpaid);
  const buckets = emptyBuckets(); for (const c of clients) for (const b of BUCKETS) buckets[b] += c.buckets[b];
  return { today, total: clients.reduce((s, c) => s + c.unpaid, 0), overdue: clients.reduce((s, c) => s + c.overdue, 0), buckets, clients, broken: clients.filter(c => c.promise?.broken).length };
}

/** A rep records a call or a payment promise on a customer he has an open invoice with. */
export async function addFollowup(actor: Actor, b: { client_id?: unknown; result?: unknown; promise_date?: unknown; amount?: unknown; note?: unknown }, today: string) {
  if (actor.role !== "sales_rep") throw new CollectionError("متابعة التحصيل يسجّلها المندوب", 403);
  const client = String(b.client_id ?? ""), result = String(b.result ?? "") as Result, note = String(b.note ?? "").trim().slice(0, 500);
  if (!/^\d{1,18}$/.test(client) || !(RESULTS as readonly string[]).includes(result)) throw new CollectionError("طلب غير صحيح");
  let date: string | null = null, amount: number | null = null;
  if (needsPromise(result)) {
    date = String(b.promise_date ?? "");
    if (!/^20\d\d-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw new CollectionError("اختر تاريخ السداد الموعود");
    if (date < today) throw new CollectionError("تاريخ الوعد لا يكون في الماضي");
    amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new CollectionError("اكتب المبلغ الموعود");
    amount = Math.round(amount * 100) / 100;
  } else if (note.length < 3 && result !== "no_answer") throw new CollectionError("اكتب ملاحظة قصيرة عمّا تم");
  return transaction(async c => {
    const open = await c.query<{ unpaid: number }>(`SELECT sum(o.unpaid)::float8 unpaid FROM (${OPEN}) o WHERE o.client_id = $3`, [today, actor.id, client]);
    const unpaid = Number(open.rows[0]?.unpaid ?? 0);
    if (unpaid < 0.5) throw new CollectionError("لا توجد فواتير مفتوحة لك عند هذا العميل", 404);
    if (amount !== null && amount > unpaid + 1) throw new CollectionError(`المبلغ الموعود أكبر من المستحق لك عند العميل (${r0(unpaid)} ر.س)`);
    const id = (await c.query<{ id: string }>("INSERT INTO collection_followups(client_id, rep_id, result, promise_date, amount, note) VALUES($1,$2,$3,$4,$5,$6) RETURNING id::text id", [client, actor.id, result, date, amount, note])).rows[0].id;
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'create','collection_followup',$2,$3)", [actor.id, actor.id, JSON.stringify({ followup: id, client_id: client, result, promise_date: date, amount })]);
    return { id };
  });
}
