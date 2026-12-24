import {NextResponse} from "next/server";import {query} from "@/lib/db";import { requireUser } from "@/lib/guard";
import { badId, validIds } from "@/lib/ids";
import { scopeIds, scopeSql } from "@/lib/product-scope";
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){if(!validIds(await params))return badId();const { user, denied } = await requireUser();
  if (denied) return denied;const{id}=await params;const r=await query(`SELECT image_data,image_name,image_mime FROM products WHERE id=$1 AND active=true AND ${scopeSql("id", 2)}`,[id, scopeIds(user)]);const p=r.rows[0];if(!p?.image_data)return NextResponse.json({error:"لا توجد صورة"},{status:404});return new NextResponse(p.image_data,{headers:{"content-type":p.image_mime||"image/jpeg","content-disposition":`inline; filename*=UTF-8''${encodeURIComponent(p.image_name||"product-image")}`,"cache-control":"private, max-age=300","x-content-type-options":"nosniff"}})}
