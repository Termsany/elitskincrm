import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { badId, validIds } from "@/lib/ids";
import { requireAdmin } from "@/lib/guard";
import { doctorUpdateFields, DOCTOR_REQUEST_FIELDS } from "@/lib/doctor-request-apply";
import { notify } from "@/lib/notifications/notify";

const DUPLICATE = "يوجد طبيب مسجَّل بالاسم والعيادة ورقم الهاتف نفسها — عدّل البيانات أو ارفض الطلب";

export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
 const { user, denied } = await requireAdmin();
  if (denied) return denied;
 if(!validIds(await params))return badId();
 const {id}=await params; const body=await req.json().catch(()=>null) as {status?:string;admin_note?:string;payload?:Record<string,unknown>}|null; const status=body?.status;
 if(status!==undefined&&status!=="approved"&&status!=="rejected")return NextResponse.json({error:"حالة غير صالحة"},{status:400});
 const clean=(input:Record<string,unknown>)=>Object.fromEntries(DOCTOR_REQUEST_FIELDS.map(k=>[k,String(input[k]??"").trim()]));
 const client=await pool.connect(); try{await client.query("BEGIN"); const r=await client.query(`SELECT * FROM doctor_requests WHERE id=$1 FOR UPDATE`,[id]); if(!r.rowCount){await client.query("ROLLBACK");return NextResponse.json({error:"الطلب غير موجود"},{status:404});} const reqRow=r.rows[0]; if(reqRow.status!=="pending"){await client.query("ROLLBACK");return NextResponse.json({error:"تمت مراجعة الطلب سابقا"},{status:409});}
  const payload=body?.payload?clean(body.payload):reqRow.payload;
  if(!payload.name||String(payload.name).length<2){await client.query("ROLLBACK");return NextResponse.json({error:"اسم الطبيب مطلوب"},{status:400});}
  if(status==="approved"){const p=payload;
   if(reqRow.kind==="create"){await client.query(`INSERT INTO doctors(name,clinic_name,city,specialty,classification,phone,email,status) VALUES($1,$2,$3,$4,$5,$6,$7,'active')`,[p.name||"",p.clinic_name||"",p.city||"",p.specialty||"",p.classification||"",p.phone||"",p.email||""]);}
   else{
    const cur=await client.query(`SELECT name,clinic_name,city,specialty,classification,phone,email FROM doctors WHERE id=$1 FOR UPDATE`,[reqRow.doctor_id]);
    if(!cur.rowCount){await client.query("ROLLBACK");return NextResponse.json({error:"الطبيب غير موجود"},{status:404});}
    // only what the request changes; an empty field in the request never blanks the doctor's data
    const changes=doctorUpdateFields(cur.rows[0],p);
    const keys=Object.keys(changes);
    if(keys.length){
     const sets=keys.map((k,i)=>`${k}=$${i+1}`);
     // a new clinic name/city re-links the clinic automatically (the sync trigger skips manual links)
     if(keys.includes("clinic_name")||keys.includes("city"))sets.push("clinic_link_manual=false");
     await client.query(`UPDATE doctors SET ${sets.join(",")} WHERE id=$${keys.length+1}`,[...keys.map(k=>changes[k]),reqRow.doctor_id]);
    }
   }}
  const nextStatus=status||reqRow.status;
  await client.query(`UPDATE doctor_requests SET status=$1,payload=$2::jsonb,admin_note=$3,reviewed_by=$4,reviewed_at=CASE WHEN $1<>'pending' THEN now() ELSE reviewed_at END WHERE id=$5`,[nextStatus,JSON.stringify(payload),String(body?.admin_note||reqRow.admin_note||""),user.id,id]);
  await notify({kind:nextStatus==="approved"?"doctor_request_approved":nextStatus==="rejected"?"doctor_request_rejected":"doctor_request_pending",to:reqRow.requester_id,entity:{type:"doctor_request",id},message:nextStatus==="approved"?"تمت الموافقة على طلب الطبيب وتطبيقه":nextStatus==="rejected"?`تم رفض طلب الطبيب: ${String(body?.admin_note||"")}`:"تم تعديل طلب الطبيب من الإدارة، وهو بانتظار الاعتماد"},client);
  await client.query(`INSERT INTO audit_logs(actor_id,action,entity,entity_id,details) VALUES($1,$2,'doctor_request',$3,$4)`,[user.id,status?status==="approved"?"approve":"reject":"update",id,JSON.stringify({payload,admin_note:body?.admin_note||""})]);
  await client.query("COMMIT"); return NextResponse.json({ok:true});
 }catch(e){await client.query("ROLLBACK");if((e as {code?:string})?.code==="23505")return NextResponse.json({error:DUPLICATE},{status:409});throw e;}finally{client.release();}
}
