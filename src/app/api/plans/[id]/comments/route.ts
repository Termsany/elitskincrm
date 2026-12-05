import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";
import { canAccessPlan } from "@/lib/task-access";
import { commentSchema } from "@/lib/validation";
import { notify } from "@/lib/notifications/notify";
export async function POST(req: Request, {params}:{params:Promise<{id:string}>}){if(!validIds(await params))return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const {id}=await params;
  if(!(await canAccessPlan(id,user))) return NextResponse.json({error:"غير موجود"},{status:404});
  const parsed=commentSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:"اكتب تعليقًا (2000 حرف كحد أقصى)"},{status:400});
  const b=parsed.data.body;
  await query(`INSERT INTO task_comments(task_id, plan_id, user_id, body) VALUES(NULL,$1,$2,$3)`,[id,user.id,b]);
  // tell the other side: the rep's comment goes to every admin, the admin's to the rep
  const owner=(await query(`SELECT user_id FROM plans WHERE id=$1`,[id])).rows[0]?.user_id;
  if(owner && String(owner)===user.id) await notify({ kind: "plan_comment", to: { group: "staff" }, planId: id, message: `${user.name} علّق على خطته` });
  else if(owner) await notify({ kind: "plan_comment", to: String(owner), planId: id, message: `${user.name} علّق على خطتك` });
  return NextResponse.json({ok:true});
}
