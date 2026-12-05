import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const city = (searchParams.get("city") || "").trim();
  const classification = (searchParams.get("classification") || "").trim();
  if (Number(searchParams.get("limit")) < 0 || Number(searchParams.get("offset")) < 0) return NextResponse.json({ error: "قيمة غير صحيحة" }, { status: 400 });
  const limit = Math.min(parseInt(searchParams.get("limit") || "50", 10) || 50, 2000);
  const offset = Math.max(parseInt(searchParams.get("offset") || "0", 10) || 0, 0);

  // Archived (inactive) and merged doctors stay out of pickers unless asked for with ?all=1.
  const conds: string[] = searchParams.get("all") === "1" ? [] : ["COALESCE(status,'active')='active'", "merged_into IS NULL"];
  const vals: unknown[] = [];
  let idx = 1;
  if (q) { conds.push(`(name ILIKE $${idx} OR clinic_name ILIKE $${idx} OR city ILIKE $${idx} OR phone ILIKE $${idx} OR email ILIKE $${idx})`); vals.push(`%${q}%`); idx++; }
  if (city) { conds.push(`city ILIKE $${idx}`); vals.push(`%${city}%`); idx++; }
  if (classification) { conds.push(`classification = $${idx}`); vals.push(classification); idx++; }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const rows = await query(`SELECT id, name, clinic_name, city, specialty, classification, phone, email, status FROM doctors ${where} ORDER BY name ASC LIMIT $${idx} OFFSET $${idx+1}`, [...vals, limit, offset]);
  const count = await query<{count:string}>(`SELECT count(*)::text AS count FROM doctors ${where}`, vals);
  return NextResponse.json({ doctors: rows.rows, total: parseInt(count.rows[0].count,10) });
}
