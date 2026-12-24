import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { repCatalog } from "@/lib/product-studio";
import { scopeIds } from "@/lib/product-scope";

export async function GET() {
  const { user, denied } = await requireUser();
  if (denied) return denied;
  return NextResponse.json({ products: await repCatalog(scopeIds(user)) });
}
