import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { studioProducts } from "@/lib/product-studio";

export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json({ products: await studioProducts() });
}
