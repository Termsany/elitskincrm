import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { badId, validIds, UUID_RE } from "@/lib/ids";
import { canAccessTask } from "@/lib/task-access";
import { checklistSchema } from "@/lib/validation";
export async function POST(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params;
  if(!(await canAccessTask(id,user))) return NextResponse.json({error:"Not found"},{status:404});
  const parsed=checklistSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:"العنوان مطلوب (200 حرف كحد أقصى)"},{status:400});
  const r=await query(`INSERT INTO task_checklist(task_id, title) VALUES($1,$2) RETURNING id`,[id,parsed.data.title]);
  return NextResponse.json({id:r.rows[0].id},{status:201});
}
export async function PATCH(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params;
  if(!(await canAccessTask(id,user))) return NextResponse.json({error:"Not found"},{status:404});
  const body=await req.json().catch(()=>null) as Record<string,unknown>|null;
  const cid=String(body?.checklist_id||"");
  if(!UUID_RE.test(cid)) return badId();
  const done=body?.is_done===true;
  const u=await query(`UPDATE task_checklist SET is_done=$1 WHERE id=$2 AND task_id=$3`,[done,cid,id]);
  if(!u.rowCount) return NextResponse.json({error:"Not found"},{status:404});
  // Update progress
  const prog=await query(`SELECT count(*)::int total, count(*) FILTER (WHERE is_done=true)::int done FROM task_checklist WHERE task_id=$1`,[id]);
  const pct=prog.rows[0].total? Math.round(prog.rows[0].done/prog.rows[0].total*100):0;
  await query(`UPDATE tasks SET progress=$1 WHERE id=$2`,[pct,id]);
  return NextResponse.json({ok:true});
}
export async function DELETE(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user || user.role!=="admin") return NextResponse.json({error:"Forbidden"},{status:403});
  const {id}=await params;
  const cid=new URL(req.url).searchParams.get("id")||"";
  if(!UUID_RE.test(cid)) return badId();
  await query(`DELETE FROM task_checklist WHERE id=$1 AND task_id=$2`,[cid,id]);
  return NextResponse.json({ok:true});
}
