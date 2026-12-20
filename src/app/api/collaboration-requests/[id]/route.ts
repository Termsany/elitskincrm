import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { pool, query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { notify } from "@/lib/notifications/notify";
import { riyadhDay } from "@/lib/riyadh-day";

const DECIDED = "تم اتخاذ قرار بشأن هذا الطلب بالفعل — حدّث الصفحة";

export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const {id}=await params;if(!UUID_RE.test(id))return NextResponse.json({error:"بيانات غير صالحة"},{status:400});const b=await req.json().catch(()=>null) as Record<string,unknown>|null;
  const x=await query(`SELECT * FROM collaboration_requests WHERE id=$1`,[id]);if(!x.rows[0])return NextResponse.json({error:"غير موجود"},{status:404});
  const cr=x.rows[0] as any;const allowed=u.role==="admin"||cr.target_user_id===u.id;if(!allowed)return NextResponse.json({error:"غير مسموح"},{status:403});
  const status=String(b?.status||"");if(!["accepted","rejected","cancelled"].includes(status))return NextResponse.json({error:"حالة غير صحيحة"},{status:400});
  if(cr.status!=="pending")return NextResponse.json({error:DECIDED},{status:409});
  if(status!=="accepted"){
    const done=await query(`UPDATE collaboration_requests SET status=$1,reviewed_by=$2,reviewed_at=now(),review_note=$3,updated_at=now() WHERE id=$4 AND status='pending' RETURNING id`,[status,u.id,String(b?.review_note||""),id]);
    if(!done.rowCount)return NextResponse.json({error:DECIDED},{status:409});
    await notify({kind:"collaboration_update",to:cr.requester_id,entity:{type:"collaboration_request",id},message:`تم ${status==="rejected"?"رفض":"إلغاء"} طلب المساعدة: ${cr.title}`});
    return NextResponse.json({ok:true});
  }
  const ownerIds=[cr.requester_id,cr.target_user_id||u.id];
  const client=await pool.connect();let eventId="";
  try{
    await client.query("BEGIN");
    const locked=await client.query(`SELECT status FROM collaboration_requests WHERE id=$1 FOR UPDATE`,[id]);
    if(locked.rows[0]?.status!=="pending"){await client.query("ROLLBACK");return NextResponse.json({error:DECIDED},{status:409});}
    const conflict=await client.query(`SELECT owner_id,title FROM calendar_events WHERE status='scheduled' AND starts_at < $3 AND ends_at > $2 AND owner_id IN ($1,$4) LIMIT 1`,[cr.requester_id,new Date(cr.starts_at).toISOString(),new Date(cr.ends_at).toISOString(),cr.target_user_id||u.id]);
    if(conflict.rows[0]){await client.query("ROLLBACK");return NextResponse.json({error:"يوجد تعارض في تقويم أحد المشاركين",conflict:conflict.rows[0]},{status:409});}
    const ev=await client.query(`INSERT INTO calendar_events(owner_id,created_by,collaboration_request_id,title,description,event_type,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,'help',$6,$7) RETURNING id`,[ownerIds[0],u.id,id,cr.title,cr.body,cr.starts_at,cr.ends_at]);
    eventId=ev.rows[0].id;
    for(const owner of ownerIds.slice(1))await client.query(`INSERT INTO calendar_events(owner_id,created_by,collaboration_request_id,title,description,event_type,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,'help',$6,$7)`,[owner,u.id,id,cr.title,cr.body,cr.starts_at,cr.ends_at]);
    await client.query(`UPDATE collaboration_requests SET status='accepted',event_id=$1,reviewed_by=$2,reviewed_at=now(),updated_at=now() WHERE id=$3`,[eventId,u.id,id]);
    await notify({kind:"calendar_confirmed",to:ownerIds,calendarEventId:eventId,url:`/calendar?date=${riyadhDay(cr.starts_at)}`,message:`تم تأكيد موعد المساعدة: ${cr.title}`},client);
    await client.query("COMMIT");
  }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
  return NextResponse.json({ok:true,event_id:eventId});
}
