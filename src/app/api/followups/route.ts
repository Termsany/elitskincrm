import { UUID_RE } from "@/lib/fmt";
import {NextResponse} from 'next/server';import { requireUser } from "@/lib/guard";import {query} from '@/lib/db';

const date=/^\d{4}-\d{2}-\d{2}$/;
export async function POST(req:Request){const { user: u, denied } = await requireUser();
  if (denied) return denied;if(u.role!=='sales_rep')return NextResponse.json({error:'إنشاء المتابعة متاح للمندوب فقط'},{status:403});const b=await req.json().catch(()=>null);if(!b||typeof b!=='object')return NextResponse.json({error:'بيانات غير صحيحة'},{status:400});const doctorId=String(b.doctor_id||''),title=String(b.title||'').trim(),note=String(b.note||'').trim(),dueAt=String(b.due_at||'');if(!UUID_RE.test(doctorId)||!title||title.length>160||!date.test(dueAt))return NextResponse.json({error:'أدخل عنوان المتابعة وتاريخًا صحيحًا'},{status:400});if(b.product_id&&!UUID_RE.test(String(b.product_id)))return NextResponse.json({error:'المنتج غير صحيح'},{status:400});const d=await query('SELECT id FROM doctors WHERE id=$1 AND status=\'active\'',[doctorId]);if(!d.rows[0])return NextResponse.json({error:'الطبيب غير موجود أو غير نشط'},{status:404});const r=await query(`INSERT INTO doctor_followups(doctor_id,sales_rep_id,visit_id,product_id,title,note,due_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,doctor_id,sales_rep_id,title,note,due_at::text,status`,[doctorId,u.id,b.visit_id||null,b.product_id||null,title,note,dueAt]);return NextResponse.json({followup:r.rows[0]},{status:201})}

/** «تراجع» after a visit closed follow-up tasks: reopen them. Only the rep's own, and only ones closed in the last hour. */
export async function PATCH(req:Request){const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role!=='sales_rep') return NextResponse.json({error:'متاح للمندوب فقط'},{status:403});
  const b=await req.json().catch(()=>null) as {action?:unknown;ids?:unknown}|null;
  const ids=Array.isArray(b?.ids)?b.ids.map(String):[];
  if(b?.action!=='reopen'||!ids.length||ids.length>20||!ids.every(x=>UUID_RE.test(x))) return NextResponse.json({error:'بيانات غير صحيحة'},{status:400});
  const r=await query(`UPDATE doctor_followups SET status='open', completed_at=NULL WHERE id = ANY($1::uuid[]) AND sales_rep_id=$2 AND status='completed' AND completed_at > now() - interval '1 hour' RETURNING id`,[ids,u.id]);
  return NextResponse.json({reopened:r.rowCount??0});
}
