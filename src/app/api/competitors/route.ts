import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/guard";
import { riyadhToday } from "@/lib/riyadh-day";
import { CompetitorError, catalogView, competitorReport, resolveUnknown, saveCompany, saveProduct } from "@/lib/competitors";

/**
 * Competitor intelligence for the owner and the sales manager (a rep gets 403; he reports from the visit form).
 * GET ?view=report&days=30|90|180|365 · ?view=catalog
 * POST {action:"company", id?, name, active?} · {action:"product", id?, companyId, name, targets[], active?}
 *   · {action:"resolve", key, productId} merge a waiting name · {action:"resolve", key, companyId, name, targets[]} add it to the catalog
 */
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const name = z.string().trim().min(2, "الاسم حرفان على الأقل").max(80);
const product = z.object({ companyId: z.string().uuid("اختر الشركة"), name, targets: z.array(z.string().uuid()).max(30).default([]) });
const company = z.object({ action: z.literal("company"), id: z.string().uuid().optional(), name, active: z.boolean().optional() });
const productSave = product.extend({ action: z.literal("product"), id: z.string().uuid().optional(), active: z.boolean().optional() });
const key = z.string().min(2).max(80);
const merge = z.object({ action: z.literal("resolve"), key, productId: z.string().uuid() });
const add = product.extend({ action: z.literal("resolve"), key });
const schemaOf = (b: { action?: unknown; productId?: unknown } | null) =>
  b?.action === "company" ? company : b?.action === "product" ? productSave : b?.action === "resolve" ? (b.productId ? merge : add) : null;

export async function GET(req: Request) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  if (sp.get("view") === "catalog") return NextResponse.json(await catalogView());
  const days = [30, 90, 180, 365].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 90;
  return NextResponse.json(await competitorReport(days, riyadhToday()));
}

export async function POST(req: Request) {
  const { user, denied } = await requireAdmin();
  if (denied) return denied;
  const raw = await req.json().catch(() => null), schema = schemaOf(raw);
  if (!schema) return bad("طلب غير صحيح");
  const p = schema.safeParse(raw);
  if (!p.success) return bad(p.error.issues[0]?.message || "بيانات غير صالحة");
  const b = p.data;
  try {
    const id = b.action === "company" ? await saveCompany(user.id, b)
      : b.action === "product" ? await saveProduct(user.id, b)
      : await resolveUnknown(user.id, b.key, "productId" in b ? { productId: b.productId } : { companyId: b.companyId, name: b.name, targets: b.targets });
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof CompetitorError) return bad(e.message, e.status);
    throw e;
  }
}
