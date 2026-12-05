import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";

/** Admin: visits per month each rep owes a doctor of class A, B or C. */
export async function POST(req: Request) {
  const user = await getCurrentUser(); if (!user || user.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => null) as { frequencies?: Array<{ classification?: unknown; visits_per_month?: unknown }> } | null;
  const list = Array.isArray(body?.frequencies) ? body.frequencies : null;
  const ok = list?.length && list.every(f => ["A", "B", "C"].includes(String(f.classification)) && Number.isInteger(Number(f.visits_per_month)) && Number(f.visits_per_month) >= 0 && Number(f.visits_per_month) <= 30);
  if (!list || !ok) return NextResponse.json({ error: "عدد الزيارات لكل فئة من 0 إلى 30" }, { status: 400 });
  for (const f of list) await query(`INSERT INTO plan_frequencies(classification, visits_per_month) VALUES($1,$2) ON CONFLICT(classification) DO UPDATE SET visits_per_month=$2`, [String(f.classification), Number(f.visits_per_month)]);
  await query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'update','plan_frequencies','',$2)`, [user.id, JSON.stringify(list)]).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
