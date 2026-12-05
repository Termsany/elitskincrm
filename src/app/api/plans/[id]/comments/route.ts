import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";
import { canAccessPlan } from "@/lib/task-access";
import { commentSchema } from "@/lib/validation";
import { notifyAdmins } from "@/lib/plan-changes";
export async function POST(req: Request, {params}:{params:Promise<{id:string}>}){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params;
  if(!(await canAccessPlan(id,user))) return NextResponse.json({error:"Not found"},{status:404});
  const parsed=commentSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:"اكتب تعليقًا (2000 حرف كحد أقصى)"},{status:400});
  const b=parsed.data.body;
  await query(`INSERT INTO task_comments(task_id, plan_id, user_id, body) VALUES(NULL,$1,$2,$3)`,[id,user.id,b]);
  // tell the other side: the rep's comment goes to every admin, the admin's to the rep
  const owner=(await query(`SELECT user_id FROM plans WHERE id=$1`,[id])).rows[0]?.user_id;
  if(owner && String(owner)===user.id) await notifyAdmins(id,"plan_comment",`${user.name} علّق على خطته`);
  else if(owner) await query(`INSERT INTO task_notifications(user_id, task_id, plan_id, kind, message, action_url) VALUES($1,NULL,$2,'plan_comment',$3,$4)`,[owner, id, `${user.name} علّق على خطتك`, `/plans?planId=${id}`]);
  return NextResponse.json({ok:true});
}
