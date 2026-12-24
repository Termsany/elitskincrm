import { mkdir, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pool } from "@/lib/db";
import { countedExpenseSql } from "@/lib/expense-rules";
import { notify, type NotifyDb } from "@/lib/notifications/notify";
import { riyadhToday } from "@/lib/riyadh-day";
import { sniffUpload } from "@/lib/upload-sniff";
import { UUID_RE } from "@/lib/ids";

/**
 * «العهدة»: cash, samples and products, and assets the owner hands a rep. The one place balances are computed.
 *
 * Cash (current period = after the latest cash settlement):
 *   balance   = issued − returned − spent      (spent = custody-paid expenses that are approved or reimbursed, see expense-rules)
 *   available = balance − pending              (pending custody-paid expenses: shown as «معلّق», reserved but not settled)
 * Products, per product (current period = after the latest product settlement):
 *   balance = issued − returned + adjusted − used   (used = the rep's visit samples of that product since its first issue in the period)
 * Assets: open = not returned.
 *
 * Which date counts («تاريخ السريان») — one rule, also what /api/shared/custody tells «المالية»:
 * - A period is cut by the moment a move was RECORDED (created_at), never by the date typed on it (move_date). A
 *   settlement closes everything recorded before it; a move recorded after it belongs to the new period even when its
 *   move_date is earlier. So a back-dated move never reopens a settled period.
 * - Visit samples count as `used` from the moment the period's first issue of that product was recorded, by the
 *   visit's own time (visited_at). The settlement row keeps the balance as it was settled (its qty); rejecting or
 *   editing a sample of a settled period afterwards changes neither that row nor the new period.
 * - Not counted anywhere, and shown apart as `unplaced` so the owner can settle it with an adjustment: samples of a
 *   visit dated before the period's first issue but recorded after the last settlement (a visit synced late from a
 *   phone that was offline, or a sample given between a settlement and the next handover).
 * - move_date stays the business date shown on the move and used for the monthly sample budgets.
 */
type Db = NotifyDb;
export class CustodyError extends Error { constructor(message: string, public status = 400) { super(message); } }

const r2 = (n: number) => Math.round(n * 100) / 100;

export type CashSums = { issued: number; returned: number; spent: number; pending: number };
export const cashBalance = (s: CashSums) => { const balance = r2(s.issued - s.returned - s.spent); return { ...s, balance, available: r2(balance - s.pending) }; };
export type ProductSums = { product_id: string; product_name: string; issued: number; returned: number; adjusted: number; used: number;
  /** samples no period counts (see «تاريخ السريان» above); not part of the balance */
  unplaced?: number };
export const productBalance = <T extends ProductSums>(l: T) => ({ ...l, balance: l.issued - l.returned + l.adjusted - l.used });
export type Cash = ReturnType<typeof cashBalance> & { since: string | null; entries: number };
export type ProductLine = ReturnType<typeof productBalance<ProductSums>>;

/** Anything that must be closed before the rep's operational data is wiped: deleting his visits would change sample usage. */
export function custodyBlocker(c: { cash: Cash; products: ProductLine[]; openAssets: number }): string | null {
  const open: string[] = [];
  if (c.cash.balance !== 0 || c.cash.pending > 0) open.push("رصيد نقدي");
  if (c.products.some(p => p.balance !== 0 || p.used > 0)) open.push("عينات ومنتجات غير مُسوّاة");
  if (c.openAssets > 0) open.push(`${c.openAssets} من الأصول لم تُسترد`);
  return open.length ? `لدى المندوب عهدة مفتوحة (${open.join("، ")}). سوِّ العهدة واسترد الأصول من تبويب «العهدة» قبل التصفير.` : null;
}

const since = (kind: "cash" | "product") => `(SELECT max(created_at) FROM custody_moves s WHERE s.rep_id=r.rep_id AND s.kind='${kind}' AND s.direction='settle')`;

/** Cash sums of the current period for each rep. */
async function cashOf(db: Db, ids: string[]): Promise<Map<string, Cash>> {
  const r = await db.query(`
    SELECT r.rep_id::text rep_id, p.since, COALESCE(m.issued,0)::float8 issued, COALESCE(m.returned,0)::float8 returned,
      COALESCE(e.spent,0)::float8 spent, COALESCE(e.pending,0)::float8 pending, (COALESCE(m.n,0) + COALESCE(e.n,0))::int entries
    FROM unnest($1::uuid[]) r(rep_id)
    CROSS JOIN LATERAL (SELECT ${since("cash")} since) p
    CROSS JOIN LATERAL (SELECT sum(amount) FILTER (WHERE direction='issue') issued, sum(amount) FILTER (WHERE direction='return') returned, count(*) n
      FROM custody_moves m WHERE m.rep_id=r.rep_id AND m.kind='cash' AND m.direction IN ('issue','return') AND (p.since IS NULL OR m.created_at > p.since)) m
    CROSS JOIN LATERAL (SELECT sum(x.amount) FILTER (WHERE ${countedExpenseSql("x")}) spent, sum(x.amount) FILTER (WHERE x.status='pending') pending, count(*) FILTER (WHERE x.status<>'rejected') n
      FROM expenses x WHERE x.rep_id=r.rep_id AND x.paid_from_custody AND (p.since IS NULL OR x.created_at > p.since)) e`, [ids]);
  return new Map((r.rows as Array<CashSums & { rep_id: string; since: Date | null; entries: number }>).map(({ rep_id, since, entries, issued, returned, spent, pending }) =>
    [rep_id, { ...cashBalance({ issued, returned, spent, pending }), since: since ? new Date(since).toISOString() : null, entries }]));
}

/** Product lines of the current period for each rep. */
async function productsOf(db: Db, ids: string[]): Promise<Map<string, ProductLine[]>> {
  const r = await db.query(`
    WITH p AS (SELECT r.rep_id, ${since("product")} since FROM unnest($1::uuid[]) r(rep_id)),
    m AS (SELECT cm.rep_id, cm.product_id, max(p.since) since, COALESCE(sum(qty) FILTER (WHERE direction='issue'),0) issued, COALESCE(sum(qty) FILTER (WHERE direction='return'),0) returned,
        COALESCE(sum(qty) FILTER (WHERE direction='adjust'),0) adjusted, min(created_at) FILTER (WHERE direction='issue') first_issue
      FROM custody_moves cm JOIN p ON p.rep_id=cm.rep_id
      WHERE cm.kind='product' AND cm.direction<>'settle' AND (p.since IS NULL OR cm.created_at > p.since) GROUP BY 1, 2)
    SELECT m.rep_id::text rep_id, m.product_id::text product_id, pr.name product_name, m.issued::int issued, m.returned::int returned, m.adjusted::int adjusted,
      COALESCE((SELECT sum(vi.quantity) FROM visit_items vi JOIN visits v ON v.id=vi.visit_id
        WHERE v.sales_rep_id=m.rep_id AND vi.product_id=m.product_id AND vi.kind='sample' AND vi.approval_status<>'rejected' AND v.visited_at >= m.first_issue),0)::int used,
      COALESCE((SELECT sum(vi.quantity) FROM visit_items vi JOIN visits v ON v.id=vi.visit_id
        WHERE v.sales_rep_id=m.rep_id AND vi.product_id=m.product_id AND vi.kind='sample' AND vi.approval_status<>'rejected'
          AND m.since IS NOT NULL AND v.visited_at < m.first_issue AND v.created_at > m.since),0)::int unplaced
    FROM m JOIN products pr ON pr.id=m.product_id ORDER BY pr.name`, [ids]);
  const out = new Map<string, ProductLine[]>();
  for (const x of r.rows as Array<ProductSums & { rep_id: string }>) { const { rep_id, ...l } = x; out.set(rep_id, [...(out.get(rep_id) || []), productBalance(l)]); }
  return out;
}

async function openAssetsOf(db: Db, ids: string[]): Promise<Map<string, number>> {
  const r = await db.query("SELECT rep_id::text rep_id, count(*)::int n FROM custody_assets WHERE rep_id = ANY($1::uuid[]) AND returned_on IS NULL GROUP BY 1", [ids]);
  return new Map((r.rows as Array<{ rep_id: string; n: number }>).map(x => [x.rep_id, x.n]));
}

const EMPTY_CASH: Cash = { ...cashBalance({ issued: 0, returned: 0, spent: 0, pending: 0 }), since: null, entries: 0 };

/** Balances of one rep (cash, product lines, open assets): the numbers every screen and guard reads. */
export async function custodyState(db: Db, repId: string) {
  // one after the other: inside a transaction `db` is a single client
  const cash = await cashOf(db, [repId]), products = await productsOf(db, [repId]), assets = await openAssetsOf(db, [repId]);
  return { cash: cash.get(repId) || EMPTY_CASH, products: products.get(repId) || [], openAssets: assets.get(repId) || 0 };
}

export type CashEntry = { id: string; type: "issue" | "return" | "settle" | "expense"; date: string; amount: number; note: string; status: string | null;
  file: boolean; acknowledged_at: string | null; created_at: string; by: string | null };
export type ProductMove = { id: string; direction: "issue" | "return" | "adjust" | "settle"; date: string; product_name: string; qty: number; note: string;
  file: boolean; acknowledged_at: string | null; created_at: string; by: string | null };
export type Asset = { id: string; name: string; category: AssetCategory; serial: string; condition: Condition; issued_on: string; note: string; acknowledged_at: string | null;
  returned_on: string | null; return_condition: ReturnCondition | null; return_note: string };
export type CustodyView = Awaited<ReturnType<typeof custodyOf>>;

/** One rep's custody: balances plus the history behind them (latest first). */
export async function custodyOf(repId: string, db: Db = pool) {
  const [state, cashRows, productRows, assets] = await Promise.all([
    custodyState(db, repId),
    db.query(`
      SELECT * FROM (
        SELECT m.id::text id, m.direction "type", m.move_date::text date, m.amount::float8 amount, m.note, NULL::text status, m.file_path IS NOT NULL file,
          m.acknowledged_at, m.created_at, u.name "by"
        FROM custody_moves m LEFT JOIN users u ON u.id=m.created_by WHERE m.rep_id=$1 AND m.kind='cash'
        UNION ALL
        SELECT e.id::text, 'expense', e.expense_date::text, e.amount::float8, e.description, e.status, false, NULL, e.created_at, NULL
        FROM expenses e WHERE e.rep_id=$1 AND e.paid_from_custody AND e.status<>'rejected'
      ) h ORDER BY created_at DESC LIMIT 80`, [repId]),
    db.query(`
      SELECT m.id::text id, m.direction, m.move_date::text date, p.name product_name, m.qty, m.note, m.file_path IS NOT NULL file, m.acknowledged_at, m.created_at, u.name "by"
      FROM custody_moves m JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.created_by
      WHERE m.rep_id=$1 AND m.kind='product' ORDER BY m.created_at DESC, p.name LIMIT 80`, [repId]),
    db.query(`
      SELECT id::text id, name, category, serial, condition, issued_on::text issued_on, note, acknowledged_at, returned_on::text returned_on, return_condition, return_note
      FROM custody_assets WHERE rep_id=$1 ORDER BY returned_on IS NOT NULL, issued_on DESC, created_at DESC`, [repId]),
  ]);
  const iso = (v: unknown) => v ? new Date(v as string).toISOString() : null;
  return {
    ...state,
    cashHistory: (cashRows.rows as CashEntry[]).map(x => ({ ...x, acknowledged_at: iso(x.acknowledged_at), created_at: iso(x.created_at)! })),
    productMoves: (productRows.rows as ProductMove[]).map(x => ({ ...x, acknowledged_at: iso(x.acknowledged_at), created_at: iso(x.created_at)! })),
    assets: (assets.rows as Asset[]).map(x => ({ ...x, acknowledged_at: iso(x.acknowledged_at) })),
    has: cashRows.rows.length + productRows.rows.length + assets.rows.length > 0,
  };
}

export type OverviewRow = { id: string; name: string; active: boolean; cash: Cash; products: ProductLine[]; openAssets: number };
/** Every rep with custody records, or an active rep: the owner's overview. */
export async function custodyOverview(db: Db = pool): Promise<OverviewRow[]> {
  const reps = (await db.query(`SELECT u.id::text id, u.name, u.active FROM users u WHERE u.role='sales_rep'
    AND (u.active OR EXISTS (SELECT 1 FROM custody_moves m WHERE m.rep_id=u.id) OR EXISTS (SELECT 1 FROM custody_assets a WHERE a.rep_id=u.id AND a.returned_on IS NULL))
    ORDER BY u.active DESC, u.name`)).rows as Array<{ id: string; name: string; active: boolean }>;
  const ids = reps.map(r => r.id);
  const [cash, products, assets] = await Promise.all([cashOf(db, ids), productsOf(db, ids), openAssetsOf(db, ids)]);
  return reps.map(r => ({ ...r, cash: cash.get(r.id) || EMPTY_CASH, products: products.get(r.id) || [], openAssets: assets.get(r.id) || 0 }));
}

/* ───────── writes (owner) ───────── */

export const ASSET_CATEGORIES = ["device", "tablet", "stand", "marketing", "other"] as const;
export const CONDITIONS = ["new", "good", "fair", "damaged"] as const;
export const RETURN_CONDITIONS = [...CONDITIONS, "lost"] as const;
export type AssetCategory = typeof ASSET_CATEGORIES[number];
export type Condition = typeof CONDITIONS[number];
export type ReturnCondition = typeof RETURN_CONDITIONS[number];

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MAX_CASH = 1_000_000, MAX_QTY = 100_000, MAX_FILE = 10 * 1024 * 1024;
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/tmp/elite-crm-uploads";
const str = (v: unknown, max = 500) => (typeof v === "string" ? v : "").trim().slice(0, max);
function day(v: unknown, today: string) {
  const s = str(v, 10) || today;
  if (!DAY.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw new CustodyError("تاريخ غير صحيح");
  if (s > today) throw new CustodyError("لا يمكن تسجيل حركة بتاريخ مستقبلي");
  return s;
}
const money = (v: unknown) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? r2(n) : NaN; };
const pick = <T extends string>(v: unknown, list: readonly T[], msg: string) => { if (!list.includes(v as T)) throw new CustodyError(msg); return v as T; };

export type CustodyInput = Record<string, unknown>;
type File_ = { name: string; bytes: Buffer } | null;

/** Serialises every custody change of one rep (and his custody-paid expenses) so a balance check and its write never race. */
export const lockRep = (db: Db, repId: string) => db.query("SELECT pg_advisory_xact_lock(hashtext('custody:' || $1::text))", [repId]);

/** Cash still free to spend from the rep's custody; `release` is a pending custody expense being edited (its old amount is freed). */
export async function custodyAvailable(db: Db, repId: string, release = 0) {
  return r2((await custodyState(db, repId)).cash.available + release);
}

/**
 * The owner records one custody action for a rep, in one transaction.
 * kind cash: issue | return | settle · product: issue | return | adjust | settle · asset: issue | return.
 */
export async function recordCustody(actor: string, input: CustodyInput, file: File_ = null, today = riyadhToday()) {
  const kind = pick(input.kind, ["cash", "product", "asset"] as const, "نوع العهدة غير صحيح");
  const action = pick(input.action, ["issue", "return", "adjust", "settle"] as const, "الإجراء غير صحيح");
  const repId = str(input.repId, 40);
  if (!UUID_RE.test(repId)) throw new CustodyError("مندوب غير صحيح");
  if (kind === "asset" && (action === "adjust" || action === "settle")) throw new CustodyError("الإجراء غير صحيح");
  if (kind === "cash" && action === "adjust") throw new CustodyError("الإجراء غير صحيح");
  const note = str(input.note);
  const date = day(input.date, today);
  let saved: { path: string; name: string; mime: string } | null = null;
  if (file && kind === "asset") throw new CustodyError("لا يُرفق ملف بعهدة الأصول");
  if (file) {
    if (file.bytes.length > MAX_FILE) throw new CustodyError("حجم الملف كبير (الحد الأقصى 10MB)");
    const k = sniffUpload(file.bytes);
    if (!k) throw new CustodyError("المسموح: صور (JPG/PNG/HEIC/WEBP) أو PDF", 415);
    const dir = path.join(UPLOAD_DIR, "custody", repId); await mkdir(dir, { recursive: true });
    saved = { path: path.join(dir, `${randomUUID()}.${k.ext}`), name: file.name.replace(/[\\/\0\r\n]/g, "_").slice(0, 150) || "receipt", mime: k.mime };
    await writeFile(saved.path, file.bytes);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rep = (await client.query("SELECT name, active FROM users WHERE id=$1 AND role='sales_rep' FOR SHARE", [repId])).rows[0] as { name: string; active: boolean } | undefined;
    if (!rep) throw new CustodyError("المندوب غير موجود", 404);
    if (action === "issue" && !rep.active) throw new CustodyError("حساب المندوب موقوف، ولا تُسلَّم له عهدة جديدة", 409);
    await lockRep(client, repId);
    const state = await custodyState(client, repId);
    const move = (dir: string, amount: number | null, productId: string | null, qty: number | null, n = note) => client.query(
      `INSERT INTO custody_moves(rep_id, kind, direction, move_date, amount, product_id, qty, note, file_name, file_path, mime_type, created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id::text id`,
      [repId, kind, dir, date, amount, productId, qty, n, saved?.name ?? null, saved?.path ?? null, saved?.mime ?? null, actor]);
    let id = "", message = "";
    if (kind === "cash") {
      if (action === "settle") {
        if (state.cash.pending > 0) throw new CustodyError("اعتمد مصروفات العهدة المعلّقة أو ارفضها قبل التسوية", 409);
        if (!state.cash.entries) throw new CustodyError("لا توجد عهدة نقدية مفتوحة للتسوية", 409);
        id = (await move("settle", state.cash.balance, null, null)).rows[0].id;
      } else {
        const amount = money(input.amount);
        if (!(amount > 0) || amount > MAX_CASH) throw new CustodyError("أدخل مبلغًا صحيحًا");
        if (action === "return" && amount > state.cash.available) throw new CustodyError(`المبلغ أكبر من الرصيد المتاح لدى المندوب (${state.cash.available.toLocaleString("en-US")} ر.س)`, 409);
        id = (await move(action, amount, null, null)).rows[0].id;
        if (action === "issue") message = `عهدة نقدية بمبلغ ${amount.toLocaleString("en-US")} ر.س`;
      }
    } else if (kind === "product") {
      if (action === "settle") {
        if (!state.products.length) throw new CustodyError("لا توجد عهدة عينات مفتوحة للتسوية", 409);
        for (const l of state.products) { const r = await move("settle", null, l.product_id, l.balance); id ||= r.rows[0].id; }
      } else {
        const productId = str(input.productId, 40), qty = Number(input.qty);
        if (!UUID_RE.test(productId)) throw new CustodyError("اختر المنتج");
        const product = (await client.query("SELECT name, active FROM products WHERE id=$1", [productId])).rows[0] as { name: string; active: boolean } | undefined;
        if (!product) throw new CustodyError("المنتج غير موجود", 404);
        if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > MAX_QTY || (action !== "adjust" && qty < 0)) throw new CustodyError("أدخل كمية صحيحة");
        if (action === "issue" && !product.active) throw new CustodyError("المنتج غير مفعّل");
        // a rep carries samples of the products he owns or shares only
        if (action === "issue" && !(await client.query("SELECT 1 FROM products WHERE id=$1 AND (rep_id=$2 OR shared_rep_id=$2)", [productId, repId])).rowCount)
          throw new CustodyError(`${product.name} غير مسند إلى هذا المندوب`, 409);
        if (action === "adjust" && note.length < 3) throw new CustodyError("اكتب سبب التعديل");
        const line = state.products.find(l => l.product_id === productId);
        if (action === "return" && qty > Math.max(0, line?.balance ?? 0)) throw new CustodyError(`الكمية أكبر من رصيد المندوب من هذا المنتج (${Math.max(0, line?.balance ?? 0)})`, 409);
        id = (await move(action, null, productId, qty)).rows[0].id;
        if (action === "issue") message = `عهدة عينات: ${qty} من ${product.name}`;
      }
    } else if (action === "issue") {
      const name = str(input.name, 120);
      if (name.length < 2) throw new CustodyError("اكتب اسم الأصل");
      const category = pick(input.category, ASSET_CATEGORIES, "اختر فئة الأصل"), condition = pick(input.condition, CONDITIONS, "اختر حالة الأصل");
      id = (await client.query(`INSERT INTO custody_assets(rep_id, name, category, serial, condition, issued_on, note, issued_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text id`,
        [repId, name, category, str(input.serial, 120), condition, date, note, actor])).rows[0].id;
      message = `عهدة أصل: ${name}`;
    } else {
      const assetId = str(input.assetId, 40);
      if (!UUID_RE.test(assetId)) throw new CustodyError("أصل غير صحيح");
      const condition = pick(input.condition, RETURN_CONDITIONS, "اختر حالة الأصل عند الاسترداد");
      const r = await client.query(`UPDATE custody_assets SET returned_on=$3, return_condition=$4, return_note=$5, returned_by=$6, returned_at=now()
        WHERE id=$1 AND rep_id=$2 AND returned_on IS NULL AND issued_on <= $3::date RETURNING id::text id`, [assetId, repId, date, condition, note, actor]);
      if (!r.rowCount) throw new CustodyError("الأصل غير موجود، أو استُرد من قبل، أو تاريخ الاسترداد قبل تاريخ التسليم", 409);
      id = r.rows[0].id;
    }
    await client.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,$2,'custody',$3,$4)",
      [actor, `${kind}_${action}`, id, JSON.stringify({ repId, kind, action, amount: input.amount ?? null, productId: input.productId ?? null, qty: input.qty ?? null, note }).slice(0, 2000)]);
    if (message) await notify({ kind: "custody_issued", to: repId, entity: { type: kind === "asset" ? "custody_asset" : "custody_move", id }, message }, client);
    await client.query("COMMIT");
    return { id };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (saved) await unlink(saved.path).catch(() => undefined);
    throw e;
  } finally { client.release(); }
}

/** The rep confirms he received an issued item (a cash or product issue, or an asset). */
export async function acknowledge(repId: string, type: "move" | "asset", id: string, db: Db = pool) {
  if (!UUID_RE.test(id)) throw new CustodyError("معرّف غير صحيح");
  const r = type === "move"
    ? await db.query("UPDATE custody_moves SET acknowledged_at=now() WHERE id=$1 AND rep_id=$2 AND direction='issue' AND acknowledged_at IS NULL", [id, repId])
    : await db.query("UPDATE custody_assets SET acknowledged_at=now() WHERE id=$1 AND rep_id=$2 AND acknowledged_at IS NULL", [id, repId]);
  if (!r.rowCount) throw new CustodyError("لا يوجد استلام بانتظار تأكيدك بهذا المعرّف", 404);
}
