import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { sharedKeyOk } from "@/lib/shared-key";
import { visitClinicSql } from "@/lib/visit-clinic";

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Every sample handed out in visits between `from` and `to` (Riyadh days), one row per visit item, for «المالية»:
 * product, doctor, clinic and the Daftra customer the clinic belongs to (clinic link, branch, or collections link).
 * Also the products with the Daftra item names mapped to them, so the finance app can price each sample.
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from") || "", to = sp.get("to") || "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "from/to required (YYYY-MM-DD)" }, { status: 400 });
  const [rows, products] = await Promise.all([
    query<{ id: string; date: string; rep_id: string; rep_name: string; product_id: string; product_name: string; doctor_id: string; doctor_name: string;
      clinic_id: string | null; clinic_name: string; client_id: string | null; quantity: number; purpose: string | null }>(
      `SELECT vi.id, (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date::text date, u.id rep_id, u.name rep_name,
              p.id product_id, p.name product_name, d.id doctor_id, d.name doctor_name,
              c.id clinic_id, COALESCE(c.name, d.clinic_name) clinic_name,
              COALESCE(c.daftra_client_id, b.client_id, l.client_id)::text client_id,
              vi.quantity::int quantity, vi.sample_purpose purpose
       FROM visit_items vi
       JOIN visits v ON v.id = vi.visit_id
       JOIN users u ON u.id = v.sales_rep_id
       JOIN products p ON p.id = vi.product_id
       JOIN doctors d ON d.id = v.doctor_id
       LEFT JOIN clinics c ON c.id = ${visitClinicSql()}
       LEFT JOIN daftra_client_branches b ON b.clinic_id = c.id
       LEFT JOIN LATERAL (SELECT client_id FROM daftra_client_links WHERE clinic_id = c.id ORDER BY updated_at DESC LIMIT 1) l ON true
       WHERE vi.kind = 'sample' AND vi.approval_status <> 'rejected'
         AND (v.visited_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $1::date AND $2::date
       ORDER BY v.visited_at, vi.id`, [from, to]),
    query<{ id: string; name: string; items: string[] }>(
      `SELECT p.id, p.name, COALESCE(array_agg(m.item_key) FILTER (WHERE m.item_key IS NOT NULL), '{}') items
       FROM products p LEFT JOIN daftra_item_products m ON m.product_id = p.id GROUP BY p.id, p.name ORDER BY p.name`),
  ]);
  return NextResponse.json({ from, to,
    products: products.rows,
    rows: rows.rows.map(r => ({ ...r, client_id: r.client_id ? Number(r.client_id) : null })) });
}
