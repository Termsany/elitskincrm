import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import { recordOwner } from "@/lib/owner-history";
import { riyadhMonth } from "@/lib/riyadh-day";

/**
 * «eliteSkin»: the company's own line in sales. When a rep no longer sells, the owner moves his sales to it: every month,
 * old and new, is credited to eliteSkin (users.sales_to, followed by daftra_sales_v), his products and their targets go to
 * it until they are given to another rep, and his account is stopped. Nothing stored is rewritten, so a move is undone.
 * It is a row in users that is never active: it cannot sign in and is not in any list of reps (migration 128).
 */
export type House = { id: string; name: string };
/** SQL on users: a rep who sells now, or eliteSkin. */
export const HOUSE_SELLS = "(active OR house)";
/** SQL on users `u`: the active reps, and eliteSkin while it holds a product. */
export const WITH_PRODUCTS = "(u.active OR (u.house AND EXISTS (SELECT 1 FROM products hp WHERE hp.rep_id=u.id AND hp.active)))";

export async function house(): Promise<House | null> {
  return (await query<House>("SELECT id::text id, name FROM users WHERE house").catch(() => ({ rows: [] as House[] }))).rows[0] ?? null;
}

export class HouseError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

type Rep = { name: string; active: boolean; sales_to: string | null };
async function lockRepRow(c: PoolClient, repId: string): Promise<Rep> {
  const r = await c.query<Rep>("SELECT name, active, sales_to::text sales_to FROM users WHERE id=$1 AND role='sales_rep' AND NOT house FOR UPDATE", [repId]);
  if (!r.rows[0]) throw new HouseError("المندوب غير موجود", 404);
  return r.rows[0];
}
const houseOf = async (c: PoolClient) => {
  const h = (await c.query<House>("SELECT id::text id, name FROM users WHERE house")).rows[0];
  if (!h) throw new HouseError("خط eliteSkin غير موجود", 409);
  return h;
};

async function apply(c: PoolClient, repId: string, actorId: string) {
  const rep = await lockRepRow(c, repId), h = await houseOf(c);
  if (rep.sales_to) throw new HouseError("مبيعاته منقولة إلى eliteSkin بالفعل", 409);
  const products = (await c.query<{ id: string; name: string }>("SELECT id::text id, name FROM products WHERE rep_id=$1 ORDER BY sort_order, name FOR UPDATE", [repId])).rows;
  for (const p of products) {
    // a product added after the history began has no first row: write its owner until now, or the earlier months would follow the new one
    await c.query(`INSERT INTO product_owner_history(product_id, valid_from, rep_id, set_by) SELECT $1, DATE '2000-01-01', $2, $3
      WHERE NOT EXISTS (SELECT 1 FROM product_owner_history WHERE product_id=$1)`, [p.id, repId, actorId]);
    await recordOwner(c, p.id, h.id, actorId);
  }
  await c.query("UPDATE products SET rep_id=$2 WHERE rep_id=$1", [repId, h.id]);
  await c.query("UPDATE users SET active=false, sales_to=$2 WHERE id=$1", [repId, h.id]);
  await c.query("DELETE FROM sessions WHERE user_id=$1", [repId]);
  await c.query("INSERT INTO house_moves(rep_id, was_active, product_ids, moved_by) VALUES($1,$2,$3::uuid[],$4)", [repId, rep.active, products.map(p => p.id), actorId]);
  await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'sales_to_house','sales_rep',$2,$3)",
    [actorId, repId, JSON.stringify({ name: rep.name, was_active: rep.active, products: products.map(p => p.name) })]);
  return { rep, house: h, products };
}

export type MovePreview = {
  name: string; active: boolean; house: string; products: string[];
  /** what eliteSkin gains: all months, this month, and the first month with a sale */
  total: number; month: number; since: string | null;
  /** company sales before and after: the same figure, shown so the owner sees nothing is lost */
  company: number;
};

class Undo extends Error {}
/** What the move would do, worked out by making it and rolling it back, so the figures are the ones the owner will get. */
export async function previewMove(repId: string, actorId: string): Promise<MovePreview> {
  let out: MovePreview | null = null;
  await transaction(async c => {
    const sums = async (id: string) => (await c.query<{ total: number; month: number; company: number }>(`SELECT COALESCE(sum(value) FILTER (WHERE rep_id=$1),0)::float8 total,
      COALESCE(sum(value) FILTER (WHERE rep_id=$1 AND month=$2::date),0)::float8 AS month, COALESCE(sum(value),0)::float8 company FROM daftra_sales_v`, [id, `${riyadhMonth()}-01`])).rows[0];
    const h = await houseOf(c), before = await sums(h.id);
    const since = (await c.query<{ m: string | null }>("SELECT to_char(min(month),'YYYY-MM') m FROM daftra_sales_v WHERE rep_id=$1", [repId])).rows[0].m;
    const moved = await apply(c, repId, actorId), after = await sums(h.id);
    out = { name: moved.rep.name, active: moved.rep.active, house: h.name, products: moved.products.map(p => p.name), total: Math.round(after.total - before.total), month: Math.round(after.month - before.month), since, company: Math.round(after.company) };
    throw new Undo();
  }).catch(e => { if (!(e instanceof Undo)) throw e; });
  return out!;
}

export async function moveToHouse(repId: string, actorId: string) {
  const r = await transaction(c => apply(c, repId, actorId));
  return { name: r.rep.name, house: r.house.name, products: r.products.length };
}

/** Puts a move back: his sales are his again, the products still with eliteSkin return to him, and his account opens if it was open. */
export async function undoMove(repId: string, actorId: string) {
  return transaction(async c => {
    const rep = await lockRepRow(c, repId), h = await houseOf(c);
    const m = (await c.query<{ id: string; was_active: boolean; product_ids: string[] }>("SELECT id, was_active, product_ids::text[] product_ids FROM house_moves WHERE rep_id=$1 AND undone_at IS NULL FOR UPDATE", [repId])).rows[0];
    if (!rep.sales_to || !m) throw new HouseError("مبيعاته غير منقولة إلى eliteSkin", 409);
    // a product the owner gave to another rep since then stays with that rep
    const back = (await c.query<{ id: string }>("UPDATE products SET rep_id=$2 WHERE id = ANY($1::uuid[]) AND rep_id=$3 RETURNING id::text id", [m.product_ids, repId, h.id])).rows;
    for (const p of back) await recordOwner(c, p.id, repId, actorId);
    await c.query("UPDATE users SET sales_to=NULL, active=$2 WHERE id=$1", [repId, m.was_active]);
    await c.query("UPDATE house_moves SET undone_at=now(), undone_by=$2 WHERE id=$1", [m.id, actorId]);
    await c.query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'sales_from_house','sales_rep',$2,$3)", [actorId, repId, JSON.stringify({ name: rep.name, products: back.length, active: m.was_active })]);
    return { name: rep.name, products: back.length, kept: m.product_ids.length - back.length, active: m.was_active };
  });
}
