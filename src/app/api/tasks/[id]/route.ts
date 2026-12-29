import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { requireUser } from "@/lib/guard";
import { query, transaction } from "@/lib/db";
import { addDays, UUID_RE } from "@/lib/fmt";
import { taskReminderDateWindow } from "@/lib/plan-reminders";
import { badId, validIds } from "@/lib/ids";
import { notify } from "@/lib/notifications/notify";
import { share } from "@/lib/task-measure-core";
import { measuredCounts, syncMeasuredTasks } from "@/lib/task-measure";

function isAdmin(user:{role:string}){ return user.role==="admin"; }

export async function GET(_req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const {id}=await params;
  const r=await query(`
    SELECT t.*, u2.name creator_name, d.name doctor_name, d.clinic_name, d.city doctor_city, mp.name metric_product, t.metric_from::text metric_from, t.due_date::text due_date,
      (SELECT json_agg(json_build_object('user_id', ta.user_id, 'name', u.name, 'status', ta.status, 'failure_note', ta.failure_note) ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) assignees
    FROM tasks t JOIN users u2 ON u2.id=t.created_by LEFT JOIN doctors d ON d.id=t.doctor_id LEFT JOIN products mp ON mp.id=t.metric_product_id WHERE t.id=$1
  `,[id]);
  if(!r.rows[0]) return NextResponse.json({error:"المهمة غير موجودة"},{status:404});
  const task=r.rows[0] as Record<string,unknown>;
  // Check access
  const assignees=task.assignees as Array<{user_id:string}>|null;
  const isAssignee = assignees?.some(a=> a.user_id===user.id);
  if(!isAdmin(user) && !isAssignee && String(task.created_by)!==user.id) return NextResponse.json({error:"غير مسموح"},{status:403});
  if(task.metric){
    const all=(await measuredCounts([id])).get(id)??{};
    // a rep sees his own count only
    if(isAdmin(user)||!isAssignee) task.counts=all;
    else { task.counts={[user.id]:all[user.id]??0}; task.progress=share(all[user.id]??0, Number(task.metric_target)); }
  }
  const checklist=await query(`SELECT * FROM task_checklist WHERE task_id=$1 ORDER BY created_at`,[id]);
  const comments=await query(`SELECT c.*, u.name user_name FROM task_comments c JOIN users u ON u.id=c.user_id WHERE c.task_id=$1 ORDER BY c.created_at`,[id]);
  const atts=await query(`SELECT id,file_name,mime_type,size_bytes,created_at FROM task_attachments WHERE task_id=$1 ORDER BY created_at`,[id]);
  return NextResponse.json({ task, checklist: checklist.rows, comments: comments.rows, attachments: atts.rows });
}

const STATUSES = new Set(["pending","in_progress","completed","failed"]);
const PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
const REPEATS = new Set(["none", "weekly", "monthly"]);
const DAY = /^20\d\d-\d\d-\d\d$/;
type Fail = { status: number; error: string };
const fail = (status: number, error: string): Fail => ({ status, error });

export async function PATCH(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user = await getCurrentUser();
  if(!user) return NextResponse.json({error:"غير مسجل الدخول"},{status:401});
  const {id}=await params;
  const body = await req.json().catch(()=>null) as Record<string,unknown>|null;
  if(!body) return NextResponse.json({error:"بيانات غير صالحة"},{status:400});
  const admin=isAdmin(user);
  const newStatus = body.status as string|undefined;
  const failureNote = String(body.failure_note||"").trim();
  if(newStatus!==undefined && !STATUSES.has(newStatus)) return NextResponse.json({error:"حالة غير صحيحة"},{status:400});
  if(newStatus==="failed" && failureNote.length<5) return NextResponse.json({error:"اكتب سبب عدم الاكتمال (5 أحرف على الأقل)"},{status:400});
  const newIds = admin && Array.isArray(body.assigned_ids) ? [...new Set((body.assigned_ids as unknown[]).map(String))] : null;
  if(newIds && (!newIds.length || newIds.some(x=>!UUID_RE.test(x)))) return NextResponse.json({error:"اختر مندوبًا واحدًا على الأقل"},{status:400});
  if(admin){
    if(body.priority!==undefined && !PRIORITIES.has(String(body.priority))) return NextResponse.json({error:"أولوية غير صالحة"},{status:400});
    if(body.repeat_interval!==undefined && !REPEATS.has(String(body.repeat_interval))) return NextResponse.json({error:"تكرار غير صالح"},{status:400});
    if(body.due_date && !DAY.test(String(body.due_date))) return NextResponse.json({error:"تاريخ الاستحقاق غير صالح"},{status:400});
    if(body.doctor_id && !UUID_RE.test(String(body.doctor_id))) return NextResponse.json({error:"الطبيب المحدد غير صالح"},{status:400});
  }

  // one transaction: the task, its assignees' states, progress, the next repeat and the audit row move together
  const out = await transaction(async (c): Promise<Fail | { notes: Array<() => Promise<unknown>> }> => {
    const existing = await c.query(`SELECT * FROM tasks WHERE id=$1 FOR UPDATE`, [id]);
    const task = existing.rows[0] as Record<string,unknown>|undefined;
    if(!task) return fail(404, "المهمة غير موجودة");
    // a measured task follows the visits alone: nobody closes it by hand (the owner may archive or delete it)
    if(task.metric && newStatus) return fail(409, "هذه المهمة تُقاس من الزيارات المسجلة وتكتمل تلقائيًا، فلا تُغيَّر حالتها يدويًا");
    if(task.metric && (body.due_date!==undefined || body.doctor_id!==undefined)) return fail(409, "لا تتغير مدة مهمة تُقاس تلقائيًا أو طبيبها بعد إنشائها. أرشِفها وأنشئ مهمة جديدة");
    const assigneeRows = await c.query(`SELECT user_id::text user_id, status FROM task_assignees WHERE task_id=$1`,[id]);
    const priorStatuses=new Map<string,string>(assigneeRows.rows.map((r:Record<string,unknown>)=>[String(r.user_id),String(r.status)]));
    const isAssignee=priorStatuses.has(user.id);
    const notes: Array<() => Promise<unknown>> = [];

    // Reassign first (admin): keep the state and failure note of everyone who stays; add the new ones; drop the rest.
    if(newIds){
      const known = await c.query(`SELECT count(*)::int n FROM users WHERE id = ANY($1::uuid[]) AND active`, [newIds]);
      if(known.rows[0].n!==newIds.length) return fail(400, "أحد المناديب المحددين غير موجود أو غير نشط");
      await c.query(`DELETE FROM task_assignees WHERE task_id=$1 AND NOT (user_id = ANY($2::uuid[]))`, [id, newIds]);
      await c.query(`INSERT INTO task_assignees(task_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [id, newIds]);
      await c.query(`UPDATE tasks SET assigned_to=$1 WHERE id=$2`, [newIds[0], id]);
      const added = newIds.filter(x => !priorStatuses.has(x));
      if(added.length) notes.push(() => notify({ kind: "assigned", to: added, except: user.id, taskId: id, message: `مهمة جديدة: ${task.title}` }));
    }
    const assigneeIds = newIds ? new Set(newIds) : new Set(priorStatuses.keys());

    if(newStatus){
      if(!admin && !isAssignee) return fail(403, "غير مسموح");
      const done = newStatus==="completed"||newStatus==="failed" ? new Date().toISOString() : null;
      const note = newStatus==="failed" ? failureNote : "";
      let statusChanged=false;
      if(admin && body.assigned_to){
        // admin sets the state of named assignees
        const ids = (Array.isArray(body.assigned_to)? body.assigned_to: [body.assigned_to]).map(String).filter(x=>assigneeIds.has(x));
        statusChanged=ids.some(uid=>priorStatuses.get(uid)!==newStatus);
        await c.query(`UPDATE task_assignees SET status=$1, failure_note=$2, completed_at=$3, updated_at=now() WHERE task_id=$4 AND user_id = ANY($5::uuid[])`, [newStatus, note, done, id, ids]);
      } else if(isAssignee){
        statusChanged=priorStatuses.get(user.id)!==newStatus;
        await c.query(`UPDATE task_assignees SET status=$1, failure_note=$2, completed_at=$3, updated_at=now() WHERE task_id=$4 AND user_id=$5`, [newStatus, note, done, id, user.id]);
      } else {
        // admin without named assignees: the task and every assignee
        statusChanged=task.status!==newStatus||[...priorStatuses.values()].some(st=>st!==newStatus);
        await c.query(`UPDATE tasks SET status=$1 WHERE id=$2`, [newStatus, id]);
        await c.query(`UPDATE task_assignees SET status=$1, failure_note=$2, completed_at=$3, updated_at=now() WHERE task_id=$4`, [newStatus, note, done, id]);
      }
      if(statusChanged&&(newStatus==="completed"||newStatus==="failed")){
        const creatorId=String(task.created_by);
        const msg=newStatus==="completed"? `أكمل ${user.name} مهمة: ${task.title}`: `${user.name} لم يكمل: ${task.title} — ${failureNote}`;
        notes.push(() => notify({ kind: newStatus==="completed"?"completed":"failed", to: creatorId, except: user.id, taskId: id, message: msg }));
        // the other assignees see the progress too
        notes.push(() => notify({ kind: "update", to: [...assigneeIds].filter(uid => uid !== creatorId), except: user.id, taskId: id, message: msg }));
      }
    }

    if((newStatus || newIds) && !task.metric){
      // progress = share of assignees who completed; the task follows it
      const prog=await c.query(`SELECT count(*)::int total, count(*) FILTER (WHERE status='completed')::int done FROM task_assignees WHERE task_id=$1`,[id]);
      const {total, done} = prog.rows[0] as {total:number; done:number};
      const pct = total ? Math.round(done/total*100) : 0;
      await c.query(`UPDATE tasks SET progress=$1, status=CASE WHEN $1=100 THEN 'completed' WHEN $1>0 THEN 'in_progress' ELSE status END WHERE id=$2`,[pct,id]);
      if(newStatus==="completed"&&total>0&&done===total&&task.repeat_interval&&String(task.repeat_interval)!=="none"){
        const nextDue=addDays(taskReminderDateWindow().today, String(task.repeat_interval)==="weekly"?7:30);
        const nr=await c.query(`INSERT INTO tasks(title,description,assigned_to,created_by,priority,due_date,doctor_id,repeat_interval,recurrence_parent_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (recurrence_parent_id) WHERE recurrence_parent_id IS NOT NULL DO NOTHING RETURNING id`,[task.title,task.description,task.assigned_to,task.created_by,task.priority,nextDue,task.doctor_id,task.repeat_interval,id]);
        if(nr.rows[0]) await c.query(`INSERT INTO task_assignees(task_id,user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,[nr.rows[0].id,[...assigneeIds]]);
      }
    }

    // Admin-only fields
    if(admin){
      const sets:string[]=[]; const vals:unknown[]=[];
      const set=(col:string,v:unknown)=>{ vals.push(v); sets.push(`${col}=$${vals.length}`); };
      if(body.title!==undefined){ const t=String(body.title).trim().slice(0,200); if(t.length<3) return fail(400, "يجب ألا يقل العنوان عن 3 أحرف"); set("title", t); }
      if(body.description!==undefined) set("description", String(body.description).slice(0,5000));
      if(body.priority!==undefined) set("priority", String(body.priority));
      if(body.due_date!==undefined) set("due_date", String(body.due_date||"")||null);
      if(body.doctor_id!==undefined) set("doctor_id", String(body.doctor_id||"")||null);
      if(body.repeat_interval!==undefined) set("repeat_interval", String(body.repeat_interval));
      if(body.archived!==undefined) set("archived", !!body.archived);
      if(body.rating!==undefined) set("rating", body.rating===null ? null : Math.max(1, Math.min(5, Math.round(Number(body.rating))||1)));
      if(sets.length){ sets.push("updated_at=now()"); vals.push(id); await c.query(`UPDATE tasks SET ${sets.join(", ")} WHERE id=$${vals.length}`, vals); }
    }

    await c.query(`INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'update','task',$2,$3)`, [user.id, id, JSON.stringify(body).slice(0,1000)]);
    return { notes };
  });
  if("error" in out) return NextResponse.json({error:out.error},{status:out.status});
  for(const n of out.notes) await n();
  if(newIds || body.archived===false) await syncMeasuredTasks({ taskId: id }).catch(e=>console.error("measured task", e));
  return NextResponse.json({ok:true});
}

export async function DELETE(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user = await getCurrentUser();
  if(!user || !isAdmin(user)) return NextResponse.json({error:"غير مسموح"},{status:403});
  const {id}=await params;
  await query(`DELETE FROM tasks WHERE id=$1`, [id]);
  return NextResponse.json({ok:true});
}
