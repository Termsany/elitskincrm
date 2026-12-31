import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { notify, pushSoon } from "@/lib/notifications/notify";
import { UUID_RE } from "@/lib/ids";
import type { SessionUser } from "@/lib/session";
import { allowed, floorOf, isLow, isOpen, minProblem, NEXT, STAGE_AR, STAGES, timing, waitsOn, workHours,
  type Action, type Hours, type OpenStage, type Order, type OrderClient, type OrderEvent, type OrderLine, type OrdersData, type PriceItem, type Stage, type Viewer } from "@/lib/orders-core";

/** «الأوردرات» against PostgreSQL. Prices and customers are read from the Daftra mirror; nothing here writes to Daftra. */
export class OrderError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

type Settings = { hours: Hours; printers: string[] };
export async function settings(): Promise<Settings> {
  const r = (await query<Record<string, number> & { printers: string[] }>("SELECT returned_h, manager_h, approval_h, print_h, deliver_h, supply_h, printers::text[] printers FROM order_settings WHERE id=1")).rows[0];
  return { hours: { returned: r.returned_h, manager: r.manager_h, approval: r.approval_h, print: r.print_h, deliver: r.deliver_h, supply: r.supply_h }, printers: r.printers };
}
/** With nobody named to print, printing is the owner's. */
export function viewerOf(u: SessionUser, s: Settings): Viewer {
  const kind = u.role === "admin" ? (u.manager ? "manager" : "owner") : u.role === "sales_manager" ? "manager" : "rep";
  return { id: u.id, kind, printer: s.printers.includes(u.id) || (kind === "owner" && !s.printers.length) };
}

/* ── prices ── */
/** Shown to the reps unless the owner chose otherwise: active Daftra items linked to an active product, by link or by name. */
const SHOWN = `COALESCE(pi.shown, EXISTS (SELECT 1 FROM products p LEFT JOIN daftra_item_products m ON m.product_id = p.id AND m.item_key = lower(btrim(dp.name))
  WHERE p.active AND (p.daftra_product_id = dp.id OR m.item_key IS NOT NULL
    OR dp.name ~* ('(^|[^[:alnum:]])' || regexp_replace(p.name, '([.^$*+?()\\[\\]{}|\\\\])', '\\\\\\1', 'g') || '([^[:alnum:]]|$)'))))`;
export async function priceItems(v: Viewer, all = false): Promise<PriceItem[]> {
  const owner = v.kind === "owner";
  const r = await query<{ id: string; name: string; price: number; min: number | null; min_qty: number; shown: boolean; stock: number | null }>(`
    SELECT dp.id::text id, dp.name, dp.list_price::float8 price, dp.min_price::float8 min, COALESCE(pi.min_qty, 1) min_qty, ${SHOWN} shown, dp.stock_balance::float8 stock
    FROM daftra_products dp LEFT JOIN order_price_items pi ON pi.daftra_product_id = dp.id WHERE dp.active ORDER BY dp.name`);
  return r.rows.filter(x => x.shown || (all && owner)).map(x => ({ id: Number(x.id), name: x.name, price: x.price, min_qty: x.min_qty, min: minProblem(x.price, x.min) ? null : x.min, shown: x.shown,
    // the stock and the gaps in Daftra's lowest prices are the owner's alone
    ...(owner ? { stock: x.stock, problem: minProblem(x.price, x.min) } : {}) }));
}

/* ── customers ── */
/** «d:12» a Daftra customer, «n:<uuid>» one typed here that Daftra does not have yet. */
export async function orderClients(): Promise<OrderClient[]> {
  return (await query<OrderClient>(`
    SELECT 'd:' || c.id AS key, c.name, c.city, false AS is_new FROM (
      SELECT id, name, city FROM daftra_clients WHERE active
      UNION ALL SELECT DISTINCT ON (i.client_id) i.client_id, btrim(i.client_name), COALESCE(i.client_city, '') FROM daftra_invoices i
        WHERE i.client_id IS NOT NULL AND btrim(i.client_name) <> '' AND NOT EXISTS (SELECT 1 FROM daftra_clients)) c
    UNION ALL SELECT 'n:' || id, name, city, true FROM order_clients WHERE daftra_client_id IS NULL
    ORDER BY is_new DESC, name`)).rows;
}
type ClientRef = { daftra: number | null; own: string | null; name: string; city: string };
async function findClient(c: Pick<PoolClient, "query">, key: string): Promise<ClientRef> {
  const [kind, id] = [key.slice(0, 2), key.slice(2)];
  if (kind === "d:" && /^\d{1,15}$/.test(id)) {
    const r = await c.query("SELECT name, city FROM (SELECT name, city FROM daftra_clients WHERE id=$1 UNION ALL (SELECT btrim(client_name), COALESCE(client_city,'') FROM daftra_invoices WHERE client_id=$1 ORDER BY invoice_date DESC LIMIT 1)) x LIMIT 1", [id]);
    if (r.rows[0]) return { daftra: Number(id), own: null, name: r.rows[0].name, city: r.rows[0].city };
  }
  if (kind === "n:" && UUID_RE.test(id)) {
    const r = await c.query("SELECT name, city, daftra_client_id FROM order_clients WHERE id=$1", [id]);
    if (r.rows[0]) return { daftra: r.rows[0].daftra_client_id === null ? null : Number(r.rows[0].daftra_client_id), own: id, name: r.rows[0].name, city: r.rows[0].city };
  }
  throw new OrderError("اختر العميل من القائمة");
}
export async function addClient(u: SessionUser, b: Record<string, unknown>): Promise<OrderClient> {
  const s = (k: string, n: number) => String(b[k] ?? "").trim().slice(0, n), name = s("name", 160), city = s("city", 80);
  if (name.length < 3) throw new OrderError("اكتب اسم العميل كما في السجل");
  const same = (await orderClients()).find(c => c.name.trim().toLowerCase() === name.toLowerCase());
  if (same) return same;
  const id = (await query<{ id: string }>("INSERT INTO order_clients(name, city, phone, vat_no, created_by) VALUES($1,$2,$3,$4,$5) RETURNING id", [name, city, s("phone", 30), s("vat_no", 20), u.id])).rows[0].id;
  return { key: `n:${id}`, name, city, is_new: true };
}
/** What this customer last paid per item, distributor invoices counted for the clinic behind them. */
export async function lastPrices(key: string): Promise<Array<{ product_id: number; price: number; at: string }>> {
  const c = await findClient({ query } as unknown as PoolClient, key);
  if (c.daftra === null) return [];
  return (await query<{ product_id: string; price: number; at: string }>(`
    SELECT DISTINCT ON (it.product_id) it.product_id::text product_id, round(it.net / it.quantity, 2)::float8 price, i.invoice_date::text at
    FROM daftra_invoices i JOIN daftra_invoice_items it ON it.invoice_id = i.id LEFT JOIN daftra_invoice_ends en ON en.invoice_id = i.id
    WHERE COALESCE(en.client_id, i.client_id) = $1 AND it.product_id IS NOT NULL AND it.quantity > 0 AND it.net > 0
    ORDER BY it.product_id, i.invoice_date DESC, i.id DESC`, [c.daftra])).rows.map(x => ({ ...x, product_id: Number(x.product_id) }));
}

/* ── reading ── */
type Row = { id: string; no: string; rep_id: string; rep: string; client: string; city: string; client_key: string; is_new: boolean; stage: Stage; since: Date; created_at: Date; reason: string; note: string;
  invoice_no: string; bill_to: string; received_by: string; nudged_at: Date | null; short: boolean };
const UNDO_MS = 60_000;
/** Every open order, and the closed ones of the last 60 days. Everyone sees all of them; the stock goes to the owner only. */
export async function ordersFor(u: SessionUser): Promise<OrdersData> {
  const set = await settings(), me = viewerOf(u, set), now = Date.now(), owner = me.kind === "owner";
  const rows = (await query<Row>(`SELECT o.id, o.no::text no, o.rep_id::text rep_id, u.name rep, o.client_name client, o.client_city city,
      CASE WHEN o.daftra_client_id IS NOT NULL THEN 'd:' || o.daftra_client_id ELSE 'n:' || o.order_client_id END client_key, o.daftra_client_id IS NULL is_new,
      o.stage, o.stage_since since, o.created_at, o.reason, o.note, o.invoice_no, o.bill_to, o.received_by, o.nudged_at, o.short_stock short
    FROM sale_orders o JOIN users u ON u.id = o.rep_id WHERE o.stage = ANY($1::text[]) OR o.created_at > now() - interval '60 days' ORDER BY o.no DESC LIMIT 1000`, [[...STAGES]])).rows;
  const ids = rows.map(r => r.id);
  const [lines, events, names] = await Promise.all([
    query<OrderLine & { order_id: string }>(`SELECT l.order_id, l.daftra_product_id::float8 product_id, l.name, l.quantity, l.unit_price::float8 price, l.list_price::float8 list, l.floor_price::float8 floor, dp.stock_balance::float8 stock
      FROM sale_order_lines l LEFT JOIN daftra_products dp ON dp.id = l.daftra_product_id WHERE l.order_id = ANY($1::uuid[]) ORDER BY l.order_id, l.line`, [ids]),
    query<{ order_id: string; action: string; from: Stage | null; to: Stage; at: Date; by: string | null; actor_id: string | null; note: string }>(`SELECT e.order_id, e.action, e.from_stage "from", e.to_stage "to", e.at, u.name by, e.actor_id::text actor_id, e.note
      FROM sale_order_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.order_id = ANY($1::uuid[]) ORDER BY e.id`, [ids]),
    query<{ id: string; name: string; role: string }>("SELECT id::text id, name, role::text role FROM users WHERE active AND (role IN ('admin','sales_manager') OR id = ANY($1::uuid[])) ORDER BY name", [set.printers]),
  ]);
  const role = (x: string) => names.rows.filter(n => n.role === x).map(n => n.name).join("، ");
  const printer = names.rows.filter(n => set.printers.includes(n.id)).map(n => n.name).join("، ");
  const holder = (r: Row) => r.stage === "returned" || r.stage === "deliver" ? r.rep : r.stage === "manager" ? role("sales_manager") || "المدير" : r.stage === "approval" ? "الإدارة" : r.stage === "print" ? printer || "الإدارة" : "";
  const by = <T extends { order_id: string }>(xs: T[]) => { const m = new Map<string, T[]>(); for (const x of xs) m.set(x.order_id, [...(m.get(x.order_id) ?? []), x]); return m; };
  const L = by(lines.rows), E = by(events.rows);
  const spentIn: Partial<Record<OpenStage, number[]>> = {};
  const orders = rows.map((r): Order => {
    const ls = (L.get(r.id) ?? []).map(({ order_id: _o, stock, ...l }) => { void _o; return owner ? { ...l, stock } : l; }), ev = E.get(r.id) ?? [], last = ev.at(-1);
    const t = timing({ stage: r.stage, since: r.since.getTime(), short: r.short }, set.hours, now);
    ev.forEach((e, i) => { const next = ev[i + 1]; if (next && isOpen(e.to) && next.action !== "undo" && e.action !== "undo") (spentIn[e.to] ??= []).push(workHours(e.at.getTime(), next.at.getTime())); });
    if (isOpen(r.stage)) (spentIn[r.stage] ??= []).push(t.spent);
    return { id: r.id, no: Number(r.no), rep_id: r.rep_id, rep: r.rep, client: r.client, city: r.city, client_key: r.client_key, is_new: r.is_new, stage: r.stage, since: r.since.toISOString(), created_at: r.created_at.toISOString(),
      reason: r.reason, note: r.note, invoice_no: r.invoice_no, bill_to: r.bill_to, received_by: r.received_by, nudged: !!r.nudged_at && r.nudged_at > r.since, ...(owner ? { short: r.short } : {}),
      lines: ls, total: Math.round(ls.reduce((s, l) => s + l.quantity * l.price, 0) * 100) / 100, low: ls.some(isLow), spent: t.spent, limit: t.limit, late: t.late, eta: t.eta ? new Date(t.eta).toISOString() : null,
      holder: holder(r), can: allowed(me, r), mine: waitsOn(me, r), undo: canUndo(last, u.id, now),
      events: ev.map((e): OrderEvent => ({ action: e.action, from: e.from, to: e.to, at: e.at.toISOString(), by: e.by ?? "", note: e.note })) };
  });
  const averages = STAGES.filter(s => s !== "returned").map(stage => { const x = spentIn[stage]; return { stage, hours: x?.length ? x.reduce((a, b) => a + b, 0) / x.length : null }; });
  return { me, hours: set.hours, orders, averages, ...(owner ? { need: needOf(orders) } : {}) };
}
const canUndo = (e: { action: string; actor_id: string | null; at: Date } | undefined, user: string, now: number) =>
  !!e && e.actor_id === user && !["create", "undo", "nudge"].includes(e.action) && now - e.at.getTime() < UNDO_MS;
/** Units ordered but not invoiced yet against Daftra's balance: once an order is printed its invoice has already taken them. */
export function needOf(orders: Pick<Order, "stage" | "lines">[]) {
  const m = new Map<number, { name: string; wanted: number; stock: number | null }>();
  for (const o of orders) if (o.stage === "manager" || o.stage === "approval" || o.stage === "print") for (const l of o.lines) {
    const x = m.get(l.product_id) ?? { name: l.name, wanted: 0, stock: l.stock ?? null }; x.wanted += l.quantity; m.set(l.product_id, x);
  }
  return [...m.values()].flatMap(x => x.stock !== null && x.wanted > x.stock ? [{ name: x.name, wanted: x.wanted, stock: x.stock }] : []);
}

/* ── writing ── */
type LineIn = { product_id: number; quantity: number; price: number };
export function readLines(raw: unknown): LineIn[] {
  if (!Array.isArray(raw) || !raw.length) throw new OrderError("أضف منتجًا واحدًا على الأقل");
  if (raw.length > 30) throw new OrderError("30 منتجًا في الأوردر كحد أقصى");
  const out = raw.map(x => { const l = (x ?? {}) as Record<string, unknown>; return { product_id: Number(l.product_id), quantity: Number(l.quantity), price: Math.round(Number(l.price) * 100) / 100 }; });
  if (out.some(l => !Number.isSafeInteger(l.product_id) || l.product_id <= 0)) throw new OrderError("اختر المنتج من القائمة");
  if (out.some(l => !Number.isSafeInteger(l.quantity) || l.quantity < 1 || l.quantity > 100000)) throw new OrderError("راجع الكمية");
  if (out.some(l => !Number.isFinite(l.price) || l.price <= 0 || l.price > 10_000_000)) throw new OrderError("راجع السعر");
  if (new Set(out.map(l => l.product_id)).size !== out.length) throw new OrderError("المنتج مكرر في الأوردر، اجمع الكمية في سطر واحد");
  return out;
}
async function saveLines(c: PoolClient, orderId: string, lines: LineIn[], reason: string, items: PriceItem[]) {
  const priced = lines.map(l => { const p = items.find(i => i.id === l.product_id); if (!p) throw new OrderError("منتج غير موجود في قائمة الأسعار"); return { ...l, p, floor: floorOf(p.price, p.min, p.min_qty, l.quantity) }; });
  if (priced.some(l => isLow(l)) && reason.length < 3) throw new OrderError("السعر أقل من أقل سعر: اكتب السبب ليراجعه صاحب الاعتماد");
  await c.query("DELETE FROM sale_order_lines WHERE order_id=$1", [orderId]);
  for (const [i, l] of priced.entries()) await c.query("INSERT INTO sale_order_lines(order_id, line, daftra_product_id, name, quantity, unit_price, list_price, floor_price) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [orderId, i + 1, l.product_id, l.p.name, l.quantity, l.price, l.p.price, l.floor]);
}
type Head = { id: string; no: string; rep_id: string; client_name: string; stage: Stage };
/** Tells whoever holds the order now. */
async function tell(c: PoolClient, o: Head, to: Stage, by: SessionUser, note = "") {
  const url = `/orders?order=${o.id}`, entity = { type: "sale_order", id: o.id }, name = `أوردر ${o.no}، ${o.client_name}`;
  if (to === "manager" || to === "approval") {
    // with no active sales manager the first approval falls to the owner
    const managers = to === "manager" ? (await c.query("SELECT id::text id FROM users WHERE active AND role='sales_manager'")).rows.map(r => r.id as string) : [];
    await notify({ kind: "sale_order_waiting", to: managers.length ? managers : { group: "admins" }, message: `${name}: ينتظر ${to === "manager" ? "موافقة المدير" : "الاعتماد"}`, url, entity, except: by.id }, c);
  } else if (to === "print") {
    const p = (await settings()).printers;
    await notify({ kind: "sale_order_waiting", to: p.length ? p : { group: "admins" }, message: `${name}: جاهز للطباعة`, url, entity, except: by.id }, c);
  } else if (to === "returned") await notify({ kind: "sale_order_returned", to: o.rep_id, message: `${name}: ${note}`, url, entity, except: by.id }, c);
  else if (to === "deliver") await notify({ kind: "sale_order_waiting", to: o.rep_id, message: `${name}: تمت الطباعة، جاهز للتسليم`, url, entity, except: by.id }, c);
  else await notify({ kind: "sale_order_update", to: to === "done" ? { group: "admins" } : o.rep_id, message: `${name}: ${STAGE_AR[to]}${note ? `، ${note}` : ""}`, url, entity, except: by.id }, c);
}
const event = (c: PoolClient, id: string, action: string, from: Stage | null, to: Stage, prev: Date | null, u: SessionUser, note = "") =>
  c.query("INSERT INTO sale_order_events(order_id, action, from_stage, to_stage, prev_since, actor_id, note, at) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())", [id, action, from, to, prev, u.id, note]);

export async function createOrder(u: SessionUser, b: Record<string, unknown>): Promise<{ id: string; no: number; duplicate?: true }> {
  const lines = readLines(b.lines), reason = String(b.reason ?? "").trim().slice(0, 1000), key = /^[\w-]{8,64}$/.test(String(b.client_key ?? "")) ? String(b.client_key) : null;
  const items = await priceItems(viewerOf(u, await settings()));
  const out = await transaction(async c => {
    if (key) { // the same press sent twice is one order
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`sale_order:${u.id}:${key}`]);
      const seen = (await c.query("SELECT id, no::text no FROM sale_orders WHERE rep_id=$1 AND client_key=$2", [u.id, key])).rows[0];
      if (seen) return { id: seen.id as string, no: Number(seen.no), duplicate: true as const };
    }
    const cl = await findClient(c, String(b.client ?? ""));
    const o = (await c.query(`INSERT INTO sale_orders(rep_id, daftra_client_id, order_client_id, client_name, client_city, reason, client_key) VALUES($1,$2,$3,$4,$5,$6,$7)
      RETURNING id, no::text no, rep_id::text rep_id, client_name, stage`, [u.id, cl.daftra, cl.own, cl.name, cl.city, reason, key])).rows[0] as Head;
    await saveLines(c, o.id, lines, reason, items);
    await event(c, o.id, "create", null, "manager", null, u);
    await tell(c, o, "manager", u);
    return { id: o.id, no: Number(o.no) };
  });
  pushSoon();
  return out;
}

export async function moveOrder(u: SessionUser, id: string, b: Record<string, unknown>): Promise<{ stage: Stage }> {
  if (!UUID_RE.test(id)) throw new OrderError("الأوردر غير موجود", 404);
  const action = String(b.action ?? "") as Action | "undo", note = String(b.note ?? "").trim().slice(0, 1000), set = await settings(), me = viewerOf(u, set);
  const out = await transaction(async c => {
    const o = (await c.query(`SELECT id, no::text no, rep_id::text rep_id, client_name, stage, stage_since FROM sale_orders WHERE id=$1 FOR UPDATE`, [id])).rows[0] as (Head & { stage_since: Date }) | undefined;
    if (!o) throw new OrderError("الأوردر غير موجود", 404);
    if (action === "undo") {
      const e = (await c.query("SELECT action, from_stage, actor_id::text actor_id, at, prev_since FROM sale_order_events WHERE order_id=$1 ORDER BY id DESC LIMIT 1", [id])).rows[0];
      if (!canUndo(e, u.id, Date.now())) throw new OrderError("انتهى وقت التراجع", 409);
      const back = e.from_stage as Stage;
      await c.query(`UPDATE sale_orders SET stage=$2, stage_since=$3, invoice_no=CASE WHEN $4='print' THEN '' ELSE invoice_no END, received_by=CASE WHEN $4='deliver' THEN '' ELSE received_by END,
        short_stock=CASE WHEN $2 IN ('manager','approval') THEN false ELSE short_stock END, note=CASE WHEN $4 IN ('return','reject') THEN '' ELSE note END WHERE id=$1`, [id, back, e.prev_since, e.action]);
      // whoever was told about the step that did not stand is no longer asked for it
      await c.query("UPDATE task_notifications SET is_read=true, read_at=now() WHERE entity_type='sale_order' AND entity_id=$1 AND is_read=false", [id]);
      await event(c, id, "undo", o.stage, back, null, u);
      return { stage: back };
    }
    // the screen may be older than the order: say so instead of moving another step
    if (b.stage !== undefined && b.stage !== o.stage) throw new OrderError(`تغيّر الأوردر، وهو الآن في خطوة ${STAGE_AR[o.stage]}`, 409);
    if (!allowed(me, o).includes(action)) throw new OrderError("هذه الخطوة ليست لك", 403);
    if (action === "nudge") {
      await c.query("UPDATE sale_orders SET nudged_at=now() WHERE id=$1", [id]);
      await tell(c, o, o.stage, u, "تذكير: الأوردر ينتظر تعديلك");
      return { stage: o.stage };
    }
    const to = NEXT[action](o.stage);
    if ((action === "return" || action === "reject") && note.length < 3) throw new OrderError("اكتب السبب");
    if (action === "print") {
      const no = String(b.invoice_no ?? "").trim().slice(0, 60);
      if (!no) throw new OrderError("اكتب رقم الفاتورة في دفترة");
      await c.query("UPDATE sale_orders SET invoice_no=$2, bill_to=$3 WHERE id=$1", [id, no, b.bill_to === "distributor" ? "distributor" : "client"]);
    }
    if (action === "deliver") {
      const by = String(b.received_by ?? "").trim().slice(0, 120);
      if (by.length < 2) throw new OrderError("اكتب اسم المستلم");
      await c.query("UPDATE sale_orders SET received_by=$2 WHERE id=$1", [id, by]);
    }
    if (action === "resubmit") {
      const reason = String(b.reason ?? "").trim().slice(0, 1000);
      await saveLines(c, id, readLines(b.lines), reason, await priceItems(me));
      await c.query("UPDATE sale_orders SET reason=$2 WHERE id=$1", [id, reason]);
    }
    if (action === "approve" && to === "print") {
      // short: this order with the approved ones not invoiced yet is more than Daftra's balance, so the supplier's days are allowed
      await c.query(`UPDATE sale_orders SET short_stock = EXISTS (SELECT 1 FROM sale_order_lines l JOIN daftra_products dp ON dp.id = l.daftra_product_id WHERE l.order_id=$1 AND dp.stock_balance IS NOT NULL
        AND l.quantity + COALESCE((SELECT sum(x.quantity) FROM sale_order_lines x JOIN sale_orders y ON y.id = x.order_id WHERE y.stage='print' AND y.id<>$1 AND x.daftra_product_id = l.daftra_product_id), 0) > dp.stock_balance) WHERE id=$1`, [id]);
    }
    await c.query("UPDATE sale_orders SET stage=$2, stage_since=clock_timestamp(), note=$3, nudged_at=NULL WHERE id=$1", [id, to, action === "return" || action === "reject" || action === "cancel" ? note : ""]);
    // the step is done: its request leaves the bell of everyone who had it
    await c.query("UPDATE task_notifications SET is_read=true, read_at=now() WHERE entity_type='sale_order' AND entity_id=$1 AND is_read=false AND kind IN ('sale_order_waiting','sale_order_returned')", [id]);
    await event(c, id, action, o.stage, to, o.stage_since, u, note);
    await tell(c, o, to, u, note);
    return { stage: to };
  });
  pushSoon();
  return out;
}

/** The owner's settings: hours per step, who prints, and which items the reps see. */
export async function saveSettings(u: SessionUser, b: Record<string, unknown>) {
  if (b.item !== undefined) {
    const id = Number(b.item);
    if (b.min_qty !== undefined) {
      const n = Number(b.min_qty);
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(n) || n < 1 || n > 100000) throw new OrderError("الكمية من 1 فأكثر");
      const set = await query(`INSERT INTO order_price_items(daftra_product_id, shown, min_qty, updated_by) SELECT dp.id, ${SHOWN}, $2, $3 FROM daftra_products dp LEFT JOIN order_price_items pi ON pi.daftra_product_id = dp.id WHERE dp.id=$1
        ON CONFLICT (daftra_product_id) DO UPDATE SET min_qty=$2, updated_by=$3, updated_at=now()`, [id, n, u.id]);
      if (!set.rowCount) throw new OrderError("المنتج غير موجود");
      return;
    }
    if (!Number.isSafeInteger(id) || typeof b.shown !== "boolean" || !(await query("SELECT 1 FROM daftra_products WHERE id=$1", [id])).rowCount) throw new OrderError("طلب غير صحيح");
    await query("INSERT INTO order_price_items(daftra_product_id, shown, updated_by) VALUES($1,$2,$3) ON CONFLICT (daftra_product_id) DO UPDATE SET shown=$2, updated_by=$3, updated_at=now()", [id, b.shown, u.id]);
    return;
  }
  const h = (b.hours ?? {}) as Record<string, unknown>, keys = ["returned", "manager", "approval", "print", "deliver", "supply"] as const, v = keys.map(k => Number(h[k]));
  if (v.some((n, i) => !Number.isSafeInteger(n) || n < (i === 5 ? 0 : 1) || n > 200)) throw new OrderError("الساعات من 1 إلى 200");
  const printers = Array.isArray(b.printers) ? [...new Set(b.printers.map(String))] : [];
  if (printers.some(p => !UUID_RE.test(p)) || (printers.length && (await query("SELECT 1 FROM users WHERE id = ANY($1::uuid[]) AND active", [printers])).rowCount !== printers.length)) throw new OrderError("اختر الموظف من القائمة");
  await query("UPDATE order_settings SET returned_h=$1, manager_h=$2, approval_h=$3, print_h=$4, deliver_h=$5, supply_h=$6, printers=$7::uuid[] WHERE id=1", [...v, printers]);
}
export const people = async () => (await query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE active AND NOT house ORDER BY name")).rows;

/** After a sync: a customer typed here who is now in Daftra under the same name takes Daftra's record, and his orders with him. */
export async function linkOrderClients() {
  await query(`UPDATE order_clients o SET daftra_client_id = d.id FROM daftra_clients d WHERE o.daftra_client_id IS NULL AND lower(btrim(o.name)) = lower(btrim(d.name))`);
  await query(`UPDATE sale_orders s SET daftra_client_id = o.daftra_client_id FROM order_clients o WHERE s.order_client_id = o.id AND s.daftra_client_id IS NULL AND o.daftra_client_id IS NOT NULL`);
}
