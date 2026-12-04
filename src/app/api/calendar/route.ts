import {NextResponse} from "next/server";import {getCurrentUser} from "@/lib/session";import {query} from "@/lib/db";
import {UUID_RE} from "@/lib/ids";
import {canAccessTask} from "@/lib/task-access";
import {calendarEventSchema} from "@/lib/validation";
function validDates(start:unknown,end:unknown){const s=new Date(String(start||"")),e=new Date(String(end||""));return Number.isFinite(s.getTime())&&Number.isFinite(e.getTime())&&e>s?{s,e}:null}
const bad=(error:string)=>NextResponse.json({error},{status:400});
/** A rep may only link his own visits/requests and tasks he can see; an admin may link any. */
async function linksAccessible(user:{id:string;role:string},b:{task_id?:string|null;visit_id?:string|null;service_request_id?:string|null;doctor_id?:string|null}){
  const admin=user.role==="admin";
  if(b.task_id&&!(await canAccessTask(b.task_id,user)))return false;
  if(b.visit_id&&!(await query("SELECT 1 FROM visits WHERE id=$1 AND ($3::boolean OR sales_rep_id=$2)",[b.visit_id,user.id,admin])).rowCount)return false;
  if(b.service_request_id&&!(await query("SELECT 1 FROM service_requests WHERE id=$1 AND ($3::boolean OR requester_id=$2)",[b.service_request_id,user.id,admin])).rowCount)return false;
  if(b.doctor_id&&!(await query("SELECT 1 FROM doctors WHERE id=$1",[b.doctor_id])).rowCount)return false;
  return true;
}
export async function GET(req:Request){const user=await getCurrentUser();if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});const sp=new URL(req.url).searchParams;const from=sp.get("from")||new Date().toISOString(),to=sp.get("to")||new Date(Date.now()+7*86400000).toISOString(),owner=sp.get("owner");
  if(!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to)))return bad("الفترة الزمنية غير صحيحة");if(owner&&!UUID_RE.test(owner))return bad("معرّف غير صحيح");
  const vals:unknown[]=[from,to];let extra="";if(user.role!=="admin"){vals.push(user.id);extra=`AND (e.owner_id=$${vals.length} OR EXISTS (SELECT 1 FROM collaboration_requests cr WHERE cr.id=e.collaboration_request_id AND (cr.requester_id=$${vals.length} OR cr.target_user_id=$${vals.length})))`}else if(owner){vals.push(owner);extra=`AND e.owner_id=$${vals.length}`}const r=await query(`SELECT e.*,u.name owner_name,d.name doctor_name,COALESCE(t.title,'') task_title,COALESCE(sr.title,'') service_request_title FROM calendar_events e JOIN users u ON u.id=e.owner_id LEFT JOIN doctors d ON d.id=e.doctor_id LEFT JOIN tasks t ON t.id=e.task_id LEFT JOIN visits v ON v.id=e.visit_id LEFT JOIN service_requests sr ON sr.id=e.service_request_id WHERE e.starts_at < $2::timestamptz AND e.ends_at > $1::timestamptz ${extra} ORDER BY e.starts_at`,vals);return NextResponse.json({events:r.rows})}
export async function POST(req:Request){const user=await getCurrentUser();if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const p=calendarEventSchema.safeParse(await req.json().catch(()=>null));if(!p.success)return bad(p.error.issues[0]?.message||"بيانات غير صحيحة");const b=p.data;
  const dates=validDates(b.starts_at,b.ends_at);if(!dates)return bad("الفترة الزمنية غير صحيحة");
  const owner=user.role==="admin"&&b.owner_id?b.owner_id:user.id,title=b.title;
  if(owner!==user.id&&!(await query("SELECT 1 FROM users WHERE id=$1 AND active=true",[owner])).rowCount)return bad("المستخدم غير موجود");
  if(!(await linksAccessible(user,b)))return bad("السجل المرتبط غير موجود أو غير متاح لك");
  const conflict=await query(`SELECT id,title,starts_at,ends_at FROM calendar_events WHERE owner_id=$1 AND status='scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1`,[owner,dates.s.toISOString(),dates.e.toISOString()]);if(conflict.rows[0])return NextResponse.json({error:"يوجد تعارض مع موعد آخر",conflict:conflict.rows[0]},{status:409});const r=await query(`INSERT INTO calendar_events(owner_id,created_by,title,description,event_type,starts_at,ends_at,task_id,doctor_id,visit_id,service_request_id,location) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[owner,user.id,title,b.description,b.event_type,dates.s.toISOString(),dates.e.toISOString(),b.task_id||null,b.doctor_id||null,b.visit_id||null,b.service_request_id||null,b.location||null]);await query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,'create','calendar_event',$2,$3)`,[user.id,r.rows[0].id,title]);return NextResponse.json({event:r.rows[0]},{status:201})}
