import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { pool, query } from "@/lib/db";
import { resolvePlanCreation } from "@/lib/plan-permissions";
import { findFiveDayDuplicate } from "@/lib/plan-workflow";
import { riyadhDateParts } from "@/lib/plan-reminders";
import { doctorsExist, normalizePlanItems } from "@/lib/plan-changes";

/** Plans that still count for their period: a new plan may not overlap any of them (rejected ones are dead). */
const LIVE_PLAN_STATUSES = ["draft","pending","approved","needs_revision"] as const;
const PERIOD_AR: Record<string,string> = { daily:"خطة يومية", weekly:"خطة أسبوعية", monthly:"خطة شهرية" };
function overlapMessage(status:string){
  if(status==="approved") return "توجد خطة معتمدة لك في هذه التواريخ — اطلب تعديلها بدلًا من إنشاء خطة جديدة";
  if(status==="draft") return "توجد مسودة خطة لك في هذه التواريخ — راجعها وأرسلها بدلًا من إنشاء خطة جديدة";
  if(status==="needs_revision") return "توجد خطة أُعيدت إليك للتعديل في هذه التواريخ — عدّلها وأعد إرسالها";
  return "توجد خطة لك بانتظار الاعتماد في هذه التواريخ";
}

export async function GET(req: Request){
  const user=await getCurrentUser();
  if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const { searchParams }=new URL(req.url);
  const isAdmin=user.role==="admin";
  const conds:string[]=[]; const vals:unknown[]=[]; let i=1;
  if(!isAdmin){ conds.push(`p.user_id=$${i++}`); vals.push(user.id); }
  else if(searchParams.get("repId")){ conds.push(`p.user_id=$${i++}`); vals.push(searchParams.get("repId")); }
  if(searchParams.get("status")){ conds.push(`p.status=$${i++}`); vals.push(searchParams.get("status")); }
  if(searchParams.get("period")){ conds.push(`p.period=$${i++}`); vals.push(searchParams.get("period")); }
  const where=conds.length? `WHERE ${conds.join(" AND ")}`:"";
  const r=await query(`
    SELECT p.*, p.period_start::text AS period_start, p.period_end::text AS period_end, u.name user_name, u2.name approved_by_name,
      (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) items_count,
      (SELECT count(*)::int FROM plan_edit_requests r WHERE r.plan_id=p.id AND r.status='pending') pending_changes
    FROM plans p JOIN users u ON u.id=p.user_id LEFT JOIN users u2 ON u2.id=p.approved_by
    ${where} ORDER BY p.created_at DESC LIMIT 100
  `, vals);
  const summaryWhere=isAdmin?"":`WHERE user_id=$1`;
  const summaryValues=isAdmin?[]:[user.id];
  const summaryResult=await query(`SELECT count(*)::int total,count(*) FILTER(WHERE status='pending')::int pending,count(*) FILTER(WHERE status='approved')::int approved,count(*) FILTER(WHERE status='needs_revision')::int needs_revision,count(*) FILTER(WHERE status='rejected')::int rejected,COALESCE(sum((SELECT count(*) FROM plan_items pi WHERE pi.plan_id=plans.id)),0)::int planned_visits,(SELECT count(*)::int FROM plan_edit_requests r JOIN plans p2 ON p2.id=r.plan_id WHERE r.status='pending' ${isAdmin?"":"AND p2.user_id=$1"}) change_requests FROM plans ${summaryWhere}`,summaryValues);
  const repSummary=isAdmin?await query(`SELECT u.id,u.name,u.active,count(p.id)::int total,count(p.id) FILTER(WHERE p.status='pending')::int pending,count(p.id) FILTER(WHERE p.status='approved')::int approved,COALESCE(sum((SELECT count(*) FROM plan_items pi WHERE pi.plan_id=p.id)),0)::int planned_visits FROM users u LEFT JOIN plans p ON p.user_id=u.id WHERE u.role='sales_rep' GROUP BY u.id,u.name,u.active ORDER BY u.active DESC,u.name`):{rows:[]};
  // Return the latest saved plan for each reusable template.
  const templates=await query(`
    SELECT DISTINCT ON (template_name) template_name name, id, period_start, period_end, target_visits
    FROM plans WHERE template_name<>'' AND user_id=$1
    ORDER BY template_name, created_at DESC
  `,[user.id]);
  return NextResponse.json({plans:r.rows,templates:templates.rows,summary:summaryResult.rows[0],repSummary:repSummary.rows});
}

export async function POST(req: Request){
  const user=await getCurrentUser();
  if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  let creation:{ownerId:string;status:"pending"};
  try{ creation=resolvePlanCreation({actorId:user.id,role:user.role}); }
  catch(e){ return NextResponse.json({error:e instanceof Error?e.message:"غير مسموح"},{status:403}); }
  const body=await req.json().catch(()=>null) as Record<string,unknown>|null;
  if(!body) return NextResponse.json({error:"Invalid"},{status:400});
  const period=String(body.period||"");
  if(!["daily","weekly","monthly"].includes(period)) return NextResponse.json({error:"الفترة مطلوبة"},{status:400});
  if(!Array.isArray(body.items) || !body.items.length) return NextResponse.json({error:"أضف زيارة واحدة على الأقل"},{status:400});
  const period_start=String(body.period_start||"");
  const period_end=String(body.period_end||"");
  if(period==="daily" && period_start!==period_end) return NextResponse.json({error:"الخطة اليومية يجب أن تكون في يوم واحد"},{status:400});
  if(!/^\d{4}-\d{2}-\d{2}$/.test(period_start)||!/^\d{4}-\d{2}-\d{2}$/.test(period_end)||period_start>period_end) return NextResponse.json({error:"تواريخ الخطة غير صحيحة"},{status:400});
  const parsed=normalizePlanItems(body.items,period_start,period_end);
  if("error" in parsed) return NextResponse.json({error:parsed.error},{status:400});
  const items=parsed.items;
  const todayRiyadh=riyadhDateParts().date;
  if(period_start<todayRiyadh) return NextResponse.json({error:`لا يمكن إنشاء خطة تبدأ قبل تاريخ اليوم (${todayRiyadh})`},{status:400});
  if(items.some(it=>it.planned_date<todayRiyadh)) return NextResponse.json({error:`لا يمكن إضافة زيارة بتاريخ سابق لليوم (${todayRiyadh})`},{status:400});
  if(!(await doctorsExist({query},items))) return NextResponse.json({error:"يوجد طبيب غير موجود"},{status:400});
  const warnings:string[]=[];
  for(const it of items){
    const within=findFiveDayDuplicate(it.doctor_id,it.planned_date,items.filter(x=>x!==it));
    if(within) warnings.push(`تنبيه: الطبيب مكرر داخل الخطة خلال 5 أيام (${within})`);
    const previous=await query(`SELECT pi.planned_date,d.name FROM plan_items pi JOIN plans p ON p.id=pi.plan_id JOIN doctors d ON d.id=pi.doctor_id WHERE p.user_id=$1 AND pi.doctor_id=$2 AND abs(pi.planned_date-$3::date)<=5 AND p.status<>'rejected' ORDER BY abs(pi.planned_date-$3::date) LIMIT 1`,[creation.ownerId,it.doctor_id,it.planned_date]);
    if(previous.rows[0]) warnings.push(`تنبيه: ${previous.rows[0].name} موجود في خطة أخرى بتاريخ ${String(previous.rows[0].planned_date).slice(0,10)} خلال 5 أيام`);
  }
  const client=await pool.connect();
  let planId="";
  try{
    await client.query("BEGIN");
    // same per-rep lock as approval and the auto draft: a double tap cannot open two plans for one week
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`,[creation.ownerId]);
    const overlap=await client.query(`SELECT status::text status FROM plans WHERE user_id=$1 AND status::text IN (${LIVE_PLAN_STATUSES.map(s=>`'${s}'`).join(",")}) AND period_start<=$3::date AND period_end>=$2::date LIMIT 1`,[creation.ownerId,period_start,period_end]);
    if(overlap.rows[0]){await client.query("ROLLBACK");return NextResponse.json({error:overlapMessage(String(overlap.rows[0].status))},{status:409});}
    const r=await client.query(`INSERT INTO plans(user_id, period, period_start, period_end, status, template_name) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [creation.ownerId, period, period_start, period_end, creation.status, String(body.template_name||"").slice(0,80)]);
    planId=r.rows[0].id as string;
    for(let idx=0; idx<items.length; idx++){
      const it=items[idx];
      await client.query(`INSERT INTO plan_items(plan_id, doctor_id, planned_date, product_id, note, priority, sort_order) VALUES($1,$2,$3,$4,$5,$6,$7)`, [planId, it.doctor_id, it.planned_date, it.product_id||null, it.note||"", it.priority||"medium", idx]);
    }
    await client.query(`INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'create','plan',$2,$3)`,[user.id, planId, `${period} ${period_start} owner ${creation.ownerId}`]);
    await client.query("COMMIT");
  }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
  const admins=await query(`SELECT id FROM users WHERE role IN ('admin','sales_manager') AND active`);
  for(const a of admins.rows as Record<string,unknown>[]) await query(`INSERT INTO task_notifications(user_id, task_id, plan_id, kind, message) VALUES($1,NULL,$2,'plan_pending',$3)`, [a.id, planId, `${user.name} أرسل ${PERIOD_AR[period]||"خطة"} للموافقة`]);
  return NextResponse.json({id:planId,warnings:[...new Set(warnings)]},{status:201});
}
