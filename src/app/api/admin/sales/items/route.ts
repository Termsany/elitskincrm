import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { query } from "@/lib/db";
import { HOUSE_SELLS } from "@/lib/house";
import { UUID_RE } from "@/lib/ids";
import { riyadhToday } from "@/lib/fmt";
import { TargetError, isOwner, productList, setDaftraLink, setProductOwner, setProductShare } from "@/lib/targets";

/**
 * «الربط» — the one place where the owner sets, per product: its one rep (products.rep_id, who daftra_sales_v credits),
 * the Daftra product its price comes from, and which Daftra invoice items count as it. The sales manager reads only.
 */
export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const year = Number(new URL(req.url).searchParams.get("year")) || Number(riyadhToday().slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return NextResponse.json({ error: "سنة غير صحيحة" }, { status: 400 });
  const [items, products, reps, daftra] = await Promise.all([
    query<{ item: string; value: number; lines: number; product_id: string | null; mapped: boolean; rep: string | null }>(`
      SELECT min(v.item) item, sum(v.value)::float8 value, count(DISTINCT v.invoice_id || '-' || v.id)::int lines, (array_agg(v.product_id::text))[1] product_id,
        bool_or(m.item_key IS NOT NULL) mapped, string_agg(DISTINCT u.name, '، ') rep
      FROM daftra_sales_v v LEFT JOIN daftra_item_products m ON m.item_key = lower(btrim(v.item)) LEFT JOIN users u ON u.id = v.rep_id
      WHERE v.month >= $1::date AND v.month < $2::date GROUP BY lower(btrim(v.item)) ORDER BY (array_agg(v.product_id))[1] IS NOT NULL, 2 DESC`, [`${year}-01-01`, `${year + 1}-01-01`]),
    productList(),
    query<{ id: string; name: string; house: boolean }>(`SELECT id::text id, name, house FROM users WHERE role='sales_rep' AND ${HOUSE_SELLS} ORDER BY house, name`),
    query<{ id: string; name: string; price: number | null; lines: number }>(`SELECT dp.id::text id, dp.name, NULLIF(dp.list_price,0)::float8 price,
        COALESCE(n.lines, 0)::int lines
      FROM daftra_products dp LEFT JOIN (SELECT product_id, count(*) lines FROM daftra_invoice_items GROUP BY product_id) n ON n.product_id = dp.id
      ORDER BY lines DESC, dp.name LIMIT 500`).catch(() => ({ rows: [] })),
  ]);
  return NextResponse.json({
    year, items: items.rows, products, reps: reps.rows, daftra: daftra.rows.map(d => ({ ...d, id: Number(d.id) })),
    unassigned: items.rows.filter(i => !i.rep).reduce((s, i) => s + i.value, 0),
  });
}

/**
 * PUT {item, product_id|null}                       — a Daftra item counts as this product (null = automatic name match)
 * PUT {action:"owner", product_id, rep_id|null}      — the product's one rep
 * PUT {action:"price", product_id, daftra_product_id|null} — where the product's price comes from
 * PUT {action:"share", product_id, rep_id|null, pct}   — the shared product's second rep (pct optional, recorded only)
 */
export async function PUT(req: Request) {
  const { user: u, denied } = await requireAdmin();
  if (denied) return denied;
  if (!isOwner(u)) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const b = await req.json().catch(() => null) as { item?: unknown; product_id?: unknown; action?: unknown; rep_id?: unknown; daftra_product_id?: unknown; pct?: unknown } | null;
  try {
    if (b?.action === "owner" || b?.action === "price" || b?.action === "share") {
      const pid = String(b.product_id || "");
      if (!UUID_RE.test(pid)) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
      if (b.action === "owner") {
        const rep = b.rep_id ? String(b.rep_id) : null;
        if (rep && !UUID_RE.test(rep)) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
        await setProductOwner(u, pid, rep);
      } else if (b.action === "share") {
        const rep = b.rep_id ? String(b.rep_id) : null;
        if (rep && !UUID_RE.test(rep)) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
        await setProductShare(u, pid, rep, rep && b.pct !== undefined && b.pct !== null && b.pct !== "" ? Number(b.pct) : null);
      } else {
        const d = b.daftra_product_id === null || b.daftra_product_id === "" ? null : Number(b.daftra_product_id);
        if (d !== null && !(Number.isSafeInteger(d) && d > 0)) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
        await setDaftraLink(u, pid, d);
      }
      return NextResponse.json({ ok: true });
    }
  } catch (e) {
    if (e instanceof TargetError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const key = String(b?.item || "").trim().toLowerCase().slice(0, 300), pid = b?.product_id ? String(b.product_id) : null;
  if (!key || (pid && !UUID_RE.test(pid))) return NextResponse.json({ error: "طلب غير صحيح" }, { status: 400 });
  if (!pid) await query("DELETE FROM daftra_item_products WHERE item_key=$1", [key]);
  else {
    if (!(await query("SELECT 1 FROM products WHERE id=$1", [pid])).rows[0]) return NextResponse.json({ error: "المنتج غير موجود" }, { status: 400 });
    await query(`INSERT INTO daftra_item_products(item_key, product_id, updated_by) VALUES($1,$2,$3) ON CONFLICT (item_key) DO UPDATE SET product_id=EXCLUDED.product_id, updated_by=EXCLUDED.updated_by, updated_at=now()`, [key, pid, u.id]);
  }
  await query("INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'map','daftra_item',$2,$3)", [u.id, key.slice(0, 120), JSON.stringify({ product_id: pid })]).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
