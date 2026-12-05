import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { repCatalog } from "@/lib/product-studio";

export async function GET() {
  const { denied } = await requireUser();
  if (denied) return denied;
  return NextResponse.json({ products: await repCatalog() });
}
