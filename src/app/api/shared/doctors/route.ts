import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { sharedKeyOk } from "@/lib/shared-key";

/**
 * Doctors for «المالية» to pick who attended a promotional activity: name, clinic and the clinic's Daftra customer.
 * `q` searches the doctor's or clinic's name; at most 30 rows. `ids` (comma-separated) returns those doctors.
 */
export async function GET(req: Request) {
  if (!sharedKeyOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") || "").trim().slice(0, 80);
  const ids = (sp.get("ids") || "").split(",").map(s => s.trim()).filter(s => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 100);
  if (!q && !ids.length) return NextResponse.json({ doctors: [] });
  const r = await query<{ id: string; name: string; specialty: string; clinic_name: string; city: string; client_id: string | null }>(
    `SELECT d.id, d.name, d.specialty, COALESCE(c.name, d.clinic_name) clinic_name, COALESCE(c.city, d.city) city,
            COALESCE(c.daftra_client_id, b.client_id, l.client_id)::text client_id
     FROM doctors d
     LEFT JOIN clinics c ON c.id = d.clinic_id
     LEFT JOIN daftra_client_branches b ON b.clinic_id = c.id
     LEFT JOIN LATERAL (SELECT client_id FROM daftra_client_links WHERE clinic_id = c.id ORDER BY updated_at DESC LIMIT 1) l ON true
     WHERE ${ids.length ? "d.id = ANY($1::uuid[])" : "(d.name ILIKE $1 OR COALESCE(c.name, d.clinic_name) ILIKE $1)"}
     ORDER BY (d.status = 'active') DESC, d.name LIMIT ${ids.length ? 100 : 30}`, [ids.length ? ids : `%${q.replace(/[%_\\]/g, "\\$&")}%`]);
  return NextResponse.json({ doctors: r.rows.map(d => ({ ...d, client_id: d.client_id ? Number(d.client_id) : null })) });
}
