import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { productSchema } from "@/lib/validation";
export async function POST(req:Request){const { denied } = await requireAdmin();
  if (denied) return denied;const body=await req.json().catch(()=>null);const parsed=productSchema.safeParse(body);if(!parsed.success)return NextResponse.json({error:parsed.error.flatten()},{status:400});try{const r=await query("INSERT INTO products(name,active) VALUES($1,COALESCE($2,true)) RETURNING id",[parsed.data.name,parsed.data.active]);return NextResponse.json({id:r.rows[0].id},{status:201});}catch(e:unknown){const msg=e instanceof Error?e.message:String(e);if(msg.includes("duplicate")||msg.includes("unique"))return NextResponse.json({error:"المنتج موجود"},{status:409});throw e;}}
