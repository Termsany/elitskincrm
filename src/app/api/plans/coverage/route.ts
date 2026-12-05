import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { coverageRows, frequencies, monthDays, monthFrac } from "@/lib/rep-metrics";
import { coverageSummary } from "@/lib/plan-week-core";

/**
 * Admin: this month's coverage. Every rep owes every active doctor his class's visits (A/B/C, plan_frequencies), counted per rep per doctor;
 * doctors a rep paused for the month are left out for that rep. ?month=YYYY-MM for an earlier month.
 */
export async function GET(req: Request) {
  const u = await getCurrentUser();
  if (!u || u.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const today = riyadhToday(), m = new URL(req.url).searchParams.get("month") || "";
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(m) && m <= today.slice(0, 7) ? m : today.slice(0, 7);
  const end = month === today.slice(0, 7) ? today : `${month}-${String(monthDays(month)).padStart(2, "0")}`;
  const reps = (await query<{ id: string; name: string }>(`SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY name`)).rows;
  const [rows, freq, docs] = await Promise.all([
    coverageRows(reps.map(r => r.id), month, end),
    frequencies(),
    query<{ id: string; name: string; clinic: string; city: string }>(`SELECT id, name, COALESCE(clinic_name,'') clinic, btrim(COALESCE(city,'')) city FROM doctors WHERE status='active'`),
  ]);
  const s = coverageSummary(rows, freq, monthFrac(today, month));
  const info = new Map(docs.rows.map(d => [d.id, d]));
  return NextResponse.json({ month, end, freq,
    reps: reps.map(r => ({ ...r, ...(s.reps.get(r.id) || { classes: [], required: 0, done: 0 }) })),
    doctors: s.doctors.filter(d => info.has(d.id)).map(d => ({ ...info.get(d.id)!, ...d })) });
}
