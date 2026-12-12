import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { MergeError, mergeClinics, mergeDoctors, mergePreview, mergeSuggestions } from "@/lib/merge";
import { UUID_RE } from "@/lib/fmt";

async function admin() { const u = await getCurrentUser(); return u && u.role === "admin" && !u.manager ? u : null; }

/**
 * Duplicate clinics / doctors: suggestions (GET), what a merge would move (GET ?kind&keep&drop), merge (POST; a doctor
 * merge may keep the other record's spelling: {name}),
 * "not the same" (PUT). The owner only.
 */
export async function GET(req: Request) {
  if (!await admin()) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const sp = new URL(req.url).searchParams, kind = sp.get("kind"), keep = sp.get("keep") || "", drop = sp.get("drop") || "";
  if (!kind) return NextResponse.json(await mergeSuggestions());
  if ((kind !== "clinic" && kind !== "doctor") || !UUID_RE.test(keep) || !UUID_RE.test(drop)) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  try { return NextResponse.json({ moves: await mergePreview(kind, keep, drop) }); }
  catch (e) { if (e instanceof MergeError) return NextResponse.json({ error: e.message }, { status: 409 }); throw e; }
}

export async function POST(req: Request) {
  const u = await admin(); if (!u) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const b = await req.json().catch(() => null) as { kind?: string; keep?: string; drop?: string; name?: unknown } | null;
  if (!b || (b.kind !== "clinic" && b.kind !== "doctor") || !UUID_RE.test(b.keep || "") || !UUID_RE.test(b.drop || "")) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  try {
    const result = b.kind === "clinic" ? await mergeClinics(b.keep!, b.drop!, u.id) : await mergeDoctors(b.keep!, b.drop!, u.id, typeof b.name === "string" ? b.name : undefined);
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    if (e instanceof MergeError) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("merge failed", e); return NextResponse.json({ error: "تعذر الدمج — لم يتغير شيء" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  const u = await admin(); if (!u) return NextResponse.json({ error: "غير مسموح" }, { status: 403 });
  const b = await req.json().catch(() => null) as { kind?: string; a?: string; b?: string } | null;
  if (!b || (b.kind !== "clinic" && b.kind !== "doctor") || !UUID_RE.test(b.a || "") || !UUID_RE.test(b.b || "")) return NextResponse.json({ error: "بيانات غير صحيحة" }, { status: 400 });
  const [x, y] = [b.a!, b.b!].sort();
  await query("INSERT INTO merge_dismissals(kind, a, b, by_user) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", [b.kind, x, y, u.id]);
  return NextResponse.json({ ok: true });
}
