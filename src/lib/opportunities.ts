import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { inScope, SCOPE_ERROR } from "@/lib/product-scope";
import { amounts, checkProbs, DEFAULT_PROBS, SET_STAGES, type Amounts, type Probs, type SetStage } from "@/lib/opportunity-core";

/**
 * «فرص البيع» against PostgreSQL (see opportunity-core for the rules).
 * A rep works with his own opportunities on his own products. The owner and the sales manager see every one and match
 * Daftra invoice lines to them; only the owner changes the stage chances.
 */
export * from "@/lib/opportunity-core";
export class OppError extends Error { constructor(message: string, public status = 400) { super(message); } }
export type Actor = { id: string; role: string; manager?: boolean; product_ids: string[] };
const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const admin = (a: Actor) => a.role === "admin";
const text = (x: unknown, max: number) => String(x ?? "").trim().slice(0, max);

export type Opp = Amounts & {
  id: string; clinic_id: string; clinic: string; city: string; doctor_id: string | null; doctor: string | null; rep_id: string; rep: string;
  product_id: string; product: string; quantity: number; unit_price: number; set_stage: SetStage; expected_date: string; next_step: string;
  order_ref: string; lost_reason: string; created_at: string; overdue: boolean;
};
type Row = Omit<Opp, keyof Amounts | "overdue" | "set_stage"> & { stage: SetStage; invoiced: number };
const SELECT = `SELECT o.id::text id, o.clinic_id::text clinic_id, c.name clinic, COALESCE(c.city,'') city, o.doctor_id::text doctor_id, d.name doctor, o.rep_id::text rep_id, u.name rep,
    o.product_id::text product_id, p.name product, o.quantity::float8 quantity, o.unit_price::float8 unit_price, o.stage, o.expected_date::text expected_date, o.next_step, o.order_ref, o.lost_reason,
    (o.created_at AT TIME ZONE 'Asia/Riyadh')::date::text created_at, COALESCE((SELECT sum(l.quantity) FROM opportunity_invoice_lines l WHERE l.opportunity_id = o.id), 0)::float8 invoiced
  FROM opportunities o JOIN clinics c ON c.id = o.clinic_id JOIN users u ON u.id = o.rep_id JOIN products p ON p.id = o.product_id LEFT JOIN doctors d ON d.id = o.doctor_id`;
const shape = (r: Row, today: string): Opp => {
  const a = amounts(r, r.invoiced); const { stage: set_stage, invoiced: _i, ...rest } = r; void _i;
  return { ...rest, ...a, set_stage, overdue: a.open_qty > 0 && a.stage !== "lost" && r.expected_date < today };
};

export async function loadProbs(): Promise<Probs> {
  const r = await query<{ probs: Probs }>("SELECT probs FROM opportunity_probabilities ORDER BY set_at DESC, id DESC LIMIT 1").catch(() => ({ rows: [] as Array<{ probs: Probs }> }));
  const ok = r.rows[0] ? checkProbs(r.rows[0].probs) : DEFAULT_PROBS;
  return typeof ok === "string" ? DEFAULT_PROBS : ok;
}
/** The owner's new chances. The earlier versions stay, and a frozen forecast keeps the ones it was made with. */
export async function saveProbs(actor: Actor, body: unknown) {
  if (!admin(actor) || actor.manager) throw new OppError("غير مسموح", 403);
  const p = checkProbs(body);
  if (typeof p === "string") throw new OppError(p);
  await query("INSERT INTO opportunity_probabilities(probs, set_by) VALUES($1,$2)", [JSON.stringify(p), actor.id]);
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','opportunity_probabilities','',$2)", [actor.id, JSON.stringify(p)]);
  return p;
}

/** Every opportunity the caller may see: his own for a rep, all for the owner and the sales manager. Newest expected date first among the open ones. */
export async function listOpps(actor: Actor, today: string, filter: { repId?: string | null } = {}): Promise<Opp[]> {
  const rep = admin(actor) ? (filter.repId && UUID_RE.test(filter.repId) ? filter.repId : null) : actor.id;
  const r = await query<Row>(`${SELECT} WHERE ($1::uuid IS NULL OR o.rep_id = $1) ORDER BY (o.stage = 'lost'), o.expected_date, o.created_at DESC LIMIT 1000`, [rep]);
  return r.rows.map(x => shape(x, today));
}

async function one(db: Pick<PoolClient, "query">, id: string, lock = false): Promise<Row | null> {
  if (!UUID_RE.test(id)) return null;
  if (lock) await db.query("SELECT 1 FROM opportunities WHERE id=$1 FOR UPDATE", [id]);
  return ((await db.query(`${SELECT} WHERE o.id = $1`, [id])).rows[0] as Row | undefined) ?? null;
}
const mayEdit = (a: Actor, o: Row) => { if (!admin(a) && o.rep_id !== a.id) throw new OppError("غير مسموح", 403); };

/** Creates an opportunity. A rep creates his own, on a product of his; the owner or manager names the rep. */
export async function createOpp(actor: Actor, b: Record<string, unknown>, today: string): Promise<string> {
  const clinic = String(b.clinic_id || ""), product = String(b.product_id || ""), doctor = b.doctor_id ? String(b.doctor_id) : null;
  const repId = admin(actor) ? String(b.rep_id || "") : actor.id;
  const qty = Number(b.quantity), price = Number(b.unit_price), date = String(b.expected_date || ""), step = text(b.next_step, 300);
  if (![clinic, product, repId].every(x => UUID_RE.test(x)) || (doctor && !UUID_RE.test(doctor))) throw new OppError("اختر العيادة والمنتج والمندوب");
  if (!(qty > 0) || qty > 100000) throw new OppError("الكمية يجب أن تكون أكبر من صفر");
  if (!(price > 0) || price > 1000000) throw new OppError("سعر الوحدة قبل الضريبة يجب أن يكون أكبر من صفر");
  if (!DAY.test(date) || date < today) throw new OppError("الموعد المتوقع يجب أن يكون اليوم أو بعده");
  if (step.length < 3) throw new OppError("اكتب الخطوة التالية");
  if (!inScope(actor, [product])) throw new OppError(SCOPE_ERROR, 403);
  return transaction(async c => {
    if (!(await c.query("SELECT 1 FROM clinics WHERE id=$1 AND active AND merged_into IS NULL", [clinic])).rowCount) throw new OppError("العيادة غير موجودة", 404);
    if (!(await c.query("SELECT 1 FROM products WHERE id=$1 AND active", [product])).rowCount) throw new OppError("المنتج غير موجود", 404);
    if (!(await c.query("SELECT 1 FROM users WHERE id=$1 AND role='sales_rep' AND active", [repId])).rowCount) throw new OppError("المندوب غير موجود", 404);
    if (doctor && !(await c.query("SELECT 1 FROM doctor_clinic_links WHERE doctor_id=$1 AND clinic_id=$2", [doctor, clinic])).rowCount) throw new OppError("الطبيب ليس في هذه العيادة");
    const id = (await c.query(`INSERT INTO opportunities(clinic_id, doctor_id, rep_id, product_id, quantity, unit_price, expected_date, next_step, created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text id`, [clinic, doctor, repId, product, qty, price, date, step, actor.id])).rows[0].id as string;
    await c.query("INSERT INTO opportunity_events(opportunity_id, kind, detail, actor_id) VALUES($1,'create',$2,$3)", [id, JSON.stringify({ quantity: qty, unit_price: price, expected_date: date }), actor.id]);
    return id;
  });
}

/** Moves the stage. «مؤكد» needs the order reference, «خاسر» a reason; an opportunity with invoiced units cannot be lost. */
export async function setStage(actor: Actor, id: string, b: Record<string, unknown>) {
  const stage = String(b.stage || "") as SetStage, ref = text(b.order_ref, 80), reason = text(b.reason, 300), step = text(b.next_step, 300);
  if (!(SET_STAGES as readonly string[]).includes(stage)) throw new OppError("مرحلة غير معروفة");
  await transaction(async c => {
    const o = await one(c, id, true);
    if (!o) throw new OppError("الفرصة غير موجودة", 404);
    mayEdit(actor, o);
    if (stage === o.stage) throw new OppError("الفرصة في هذه المرحلة بالفعل");
    if (stage === "confirmed" && ref.length < 2) throw new OppError("التأكيد يحتاج إلى مرجع الطلب");
    if (stage === "lost" && reason.length < 3) throw new OppError("اكتب سبب الخسارة");
    if (stage === "lost" && o.invoiced > 0) throw new OppError("صدرت فواتير لهذه الفرصة؛ فُكّ مطابقتها أولًا");
    if (o.stage === "lost" && reason.length < 3) throw new OppError("إعادة فتح فرصة خاسرة تحتاج إلى سبب: طلب تعويض أو نية شراء جديدة");
    await c.query("UPDATE opportunities SET stage=$2, order_ref=CASE WHEN $2='confirmed' THEN $3 ELSE order_ref END, lost_reason=CASE WHEN $2='lost' THEN $4 ELSE '' END, next_step=CASE WHEN $5<>'' THEN $5 ELSE next_step END, updated_at=now() WHERE id=$1",
      [id, stage, ref, reason, step]);
    await c.query("INSERT INTO opportunity_events(opportunity_id, kind, detail, actor_id) VALUES($1,'stage',$2,$3)", [id, JSON.stringify({ from: o.stage, to: stage, order_ref: stage === "confirmed" ? ref : undefined, reason: reason || undefined }), actor.id]);
  });
}

/** Changes the expected date: the old date and the reason are kept. */
export async function setDate(actor: Actor, id: string, b: Record<string, unknown>, today: string) {
  const date = String(b.expected_date || ""), reason = text(b.reason, 300), step = text(b.next_step, 300);
  if (!DAY.test(date) || date < today) throw new OppError("الموعد الجديد يجب أن يكون اليوم أو بعده");
  if (reason.length < 3) throw new OppError("اكتب سبب تغيير الموعد");
  await transaction(async c => {
    const o = await one(c, id, true);
    if (!o) throw new OppError("الفرصة غير موجودة", 404);
    mayEdit(actor, o);
    if (o.expected_date === date) throw new OppError("هذا هو الموعد الحالي");
    await c.query("UPDATE opportunities SET expected_date=$2, next_step=CASE WHEN $3<>'' THEN $3 ELSE next_step END, updated_at=now() WHERE id=$1", [id, date, step]);
    await c.query("INSERT INTO opportunity_events(opportunity_id, kind, detail, actor_id) VALUES($1,'date',$2,$3)", [id, JSON.stringify({ from: o.expected_date, to: date, reason }), actor.id]);
  });
}

export type Candidate = { invoice_id: string; line: number; invoice_no: string; date: string; item: string; quantity: number; unit_price: number; free: number; matched: number };
/** Invoice lines of the clinic's Daftra customer for the same product, from 30 days before the opportunity was made, with what is still free on each. */
async function candidates(db: Pick<PoolClient, "query">, o: Row): Promise<Candidate[]> {
  return (await db.query(`
    WITH ln AS (
      SELECT s.invoice_id, split_part(s.id, '-', 2)::int AS line, max(s.invoice_no) invoice_no, max(s.invoice_date) d, max(s.item) item, sum(s.quantity) quantity, max(s.unit_price) unit_price
      FROM daftra_sales_v s WHERE s.clinic_id = $2 AND s.product_id = $3 AND s.invoice_date >= $4::date - 30
      GROUP BY 1, 2)
    SELECT ln.invoice_id::text invoice_id, ln.line, ln.invoice_no, ln.d::text date, ln.item, ln.quantity::float8 quantity, ln.unit_price::float8 unit_price,
      COALESCE((SELECT sum(l.quantity) FROM opportunity_invoice_lines l WHERE l.invoice_id = ln.invoice_id AND l.line = ln.line AND l.opportunity_id = $1), 0)::float8 matched,
      GREATEST(0, ln.quantity - COALESCE((SELECT sum(l.quantity) FROM opportunity_invoice_lines l WHERE l.invoice_id = ln.invoice_id AND l.line = ln.line), 0))::float8 free
    FROM ln ORDER BY ln.d DESC, ln.invoice_id DESC LIMIT 50`, [o.id, o.clinic_id, o.product_id, o.created_at])).rows as Candidate[];
}

/** One opportunity with its history and, for the owner and the sales manager, the invoice lines that could answer it. */
export async function oppDetail(actor: Actor, id: string, today: string) {
  const o = await one({ query: query as PoolClient["query"] }, id);
  if (!o) throw new OppError("الفرصة غير موجودة", 404);
  mayEdit(actor, o);
  const [events, lines] = await Promise.all([
    query<{ id: string; kind: string; detail: Record<string, unknown>; actor: string | null; at: string }>(`SELECT e.id::text id, e.kind, e.detail, u.name actor, e.at FROM opportunity_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.opportunity_id=$1 ORDER BY e.id DESC LIMIT 100`, [id]),
    admin(actor) ? candidates({ query: query as PoolClient["query"] }, o) : Promise.resolve([] as Candidate[]),
  ]);
  return { opp: shape(o, today), events: events.rows, candidates: lines.filter(l => l.free > 0 || l.matched > 0), canMatch: admin(actor) };
}

/** Matches a quantity of an invoice line to the opportunity (owner or sales manager). Never more than the line has free or the opportunity has open. */
export async function matchLine(actor: Actor, id: string, b: Record<string, unknown>) {
  if (!admin(actor)) throw new OppError("غير مسموح", 403);
  const invoice = String(b.invoice_id || ""), line = Math.round(Number(b.line)), qty = Number(b.quantity);
  if (!/^\d{1,18}$/.test(invoice) || !(line >= 0) || !(qty > 0)) throw new OppError("طلب غير صحيح");
  await transaction(async c => {
    const o = await one(c, id, true);
    if (!o) throw new OppError("الفرصة غير موجودة", 404);
    if (o.stage === "lost") throw new OppError("الفرصة خاسرة؛ أعد فتحها أولًا");
    // one matcher at a time per invoice line, so two opportunities cannot both take its last units
    await c.query("SELECT pg_advisory_xact_lock(hashtext('opp-line'), hashtext($1))", [`${invoice}-${line}`]);
    const cand = (await candidates(c, o)).find(x => x.invoice_id === invoice && x.line === line);
    if (!cand) throw new OppError("سطر الفاتورة ليس لهذه العيادة وهذا المنتج", 404);
    if (qty > cand.free + 0.0005) throw new OppError(`المتاح في سطر الفاتورة ${cand.free} فقط`);
    if (qty > o.quantity - o.invoiced + 0.0005) throw new OppError(`المتبقي في الفرصة ${Math.round((o.quantity - o.invoiced) * 1000) / 1000} فقط`);
    await c.query(`INSERT INTO opportunity_invoice_lines(opportunity_id, invoice_id, line, quantity, linked_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT (opportunity_id, invoice_id, line) DO UPDATE SET quantity = opportunity_invoice_lines.quantity + EXCLUDED.quantity, linked_by = EXCLUDED.linked_by, linked_at = now()`, [id, invoice, line, qty, actor.id]);
    await c.query("INSERT INTO opportunity_events(opportunity_id, kind, detail, actor_id) VALUES($1,'match',$2,$3)", [id, JSON.stringify({ invoice_no: cand.invoice_no, line, quantity: qty }), actor.id]);
  });
}

/** Removes a match (a wrong invoice, or one cancelled by mistake): the units return to the opportunity. */
export async function unmatchLine(actor: Actor, id: string, b: Record<string, unknown>) {
  if (!admin(actor)) throw new OppError("غير مسموح", 403);
  const invoice = String(b.invoice_id || ""), line = Math.round(Number(b.line)), reason = text(b.reason, 300);
  if (!/^\d{1,18}$/.test(invoice) || !(line >= 0)) throw new OppError("طلب غير صحيح");
  if (reason.length < 3) throw new OppError("اكتب سبب فك المطابقة");
  await transaction(async c => {
    if (!(await one(c, id, true))) throw new OppError("الفرصة غير موجودة", 404);
    const r = await c.query("DELETE FROM opportunity_invoice_lines WHERE opportunity_id=$1 AND invoice_id=$2 AND line=$3 RETURNING quantity::float8 quantity", [id, invoice, line]);
    if (!r.rowCount) throw new OppError("لا توجد مطابقة بهذا السطر", 404);
    await c.query("INSERT INTO opportunity_events(opportunity_id, kind, detail, actor_id) VALUES($1,'unmatch',$2,$3)", [id, JSON.stringify({ invoice_id: invoice, line, quantity: r.rows[0].quantity, reason }), actor.id]);
  });
}

/** What the form needs: clinics, the caller's products, and the reps for the owner and the sales manager. */
export async function oppOptions(actor: Actor) {
  const ids = actor.role === "sales_rep" ? actor.product_ids : null;
  const [clinics, products, reps] = await Promise.all([
    query<{ id: string; name: string; city: string }>("SELECT id::text id, name, COALESCE(city,'') city FROM clinics WHERE active AND merged_into IS NULL ORDER BY name LIMIT 3000"),
    query<{ id: string; name: string; rep_id: string | null }>("SELECT id::text id, name, rep_id::text rep_id FROM products WHERE active AND ($1::uuid[] IS NULL OR id = ANY($1::uuid[])) ORDER BY sort_order, name", [ids]),
    admin(actor) ? query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE role='sales_rep' AND active ORDER BY name") : Promise.resolve({ rows: [] as Array<{ id: string; name: string }> }),
  ]);
  return { clinics: clinics.rows, products: products.rows, reps: reps.rows };
}
