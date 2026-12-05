import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { productSchema } from "@/lib/validation";
export async function POST(req:Request){const user=await getCurrentUser();if(!user||user.role!=="admin")return NextResponse.json({error:"Forbidden"},{status:403});const body=await req.json().catch(()=>null);const parsed=productSchema.safeParse(body);if(!parsed.success)return NextResponse.json({error:parsed.error.flatten()},{status:400});try{const r=await query("INSERT INTO products(name,active) VALUES($1,COALESCE($2,true)) RETURNING id",[parsed.data.name,parsed.data.active]);return NextResponse.json({id:r.rows[0].id},{status:201});}catch(e:unknown){const msg=e instanceof Error?e.message:String(e);if(msg.includes("duplicate")||msg.includes("unique"))return NextResponse.json({error:"المنتج موجود"},{status:409});throw e;}}
