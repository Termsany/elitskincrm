import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { requireUser } from "@/lib/guard";
import { query, transaction } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { notify } from "@/lib/notifications/notify";
import { insertTask } from "@/lib/task-create";

export async function GET(req: Request){
  const { user, denied } = await requireUser();
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  if(status && !/^[a-z_]{1,30}$/.test(status)) return NextResponse.json({error:"حالة غير صالحة"},{status:400});
  const showArchived = searchParams.get("archived")==="true";
  const isAdmin = user.role==="admin";
  const conds:string[]=[]; const vals:unknown[]=[]; let i=1;
  if(!isAdmin){ conds.push(`EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.user_id=$${i++})`); vals.push(user.id); }
  else if(UUID_RE.test(searchParams.get("repId")||"")){ conds.push(`EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id=t.id AND ta.user_id=$${i++})`); vals.push(searchParams.get("repId")); }
  if(!showArchived) conds.push(`t.archived=false`);
  if(status){
    if(isAdmin) conds.push(`t.status::text = $${i++}`); else { conds.push(`EXISTS (SELECT 1 FROM task_assignees ta2 WHERE ta2.task_id=t.id AND ta2.user_id=$${i++} AND ta2.status::text=$${i++})`); vals.push(user.id, status); }
    if(isAdmin) vals.push(status);
  }
  // Search
  const q=(searchParams.get("q")||"").trim();
  if(q){ conds.push(`(t.title ILIKE $${i} OR t.description ILIKE $${i})`); vals.push(`%${q}%`); i++; }
  const where = conds.length? `WHERE ${conds.join(" AND ")}`:"";
  const r = await query(`
    SELECT t.*, u2.name creator_name, d.name doctor_name, d.clinic_name,
      (SELECT json_agg(json_build_object('user_id', ta.user_id, 'name', u.name, 'status', ta.status) ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) assignees,
      (SELECT count(*)::int FROM task_checklist c WHERE c.task_id=t.id) checklist_total,
      (SELECT count(*)::int FROM task_checklist c WHERE c.task_id=t.id AND c.is_done=true) checklist_done,
      (SELECT count(*)::int FROM task_comments c WHERE c.task_id=t.id) comments_count,
      (SELECT count(*)::int FROM task_attachments a WHERE a.task_id=t.id) attachments_count
    FROM tasks t JOIN users u2 ON u2.id=t.created_by LEFT JOIN doctors d ON d.id=t.doctor_id
    ${where} ORDER BY t.created_at DESC LIMIT 100
  `, vals);
  return NextResponse.json({ tasks: r.rows });
}

const PRIORITIES = new Set(["low", "medium", "high", "urgent"]);
const REPEATS = new Set(["none", "weekly", "monthly"]);
const DAY = /^20\d\d-\d\d-\d\d$/;

export async function POST(req: Request){
  const user = await getCurrentUser();
  if(!user || user.role!=="admin") return NextResponse.json({error:"غير مسموح"},{status:403});
  const body = await req.json().catch(()=>null) as Record<string,unknown>|null;
  if(!body) return NextResponse.json({error:"بيانات غير صالحة"},{status:400});
  const title=String(body.title||"").trim().slice(0,200);
  if(title.length<3) return NextResponse.json({error:"يجب ألا يقل العنوان عن 3 أحرف"},{status:400});
  const idsRaw = Array.isArray(body.assigned_ids) ? body.assigned_ids : [];
  const assignedIds=[...new Set(idsRaw.map(String))];
  if(!assignedIds.length) return NextResponse.json({error:"اختر مندوبًا واحدًا على الأقل"},{status:400});
  if(assignedIds.some(x=>!UUID_RE.test(x))) return NextResponse.json({error:"المندوب المحدد غير صالح"},{status:400});
  const due = String(body.due_date||"").trim() || null;
  if(due && !DAY.test(due)) return NextResponse.json({error:"تاريخ الاستحقاق غير صالح"},{status:400});
  const doctorId = String(body.doctor_id||"").trim() || null;
  if(doctorId && !UUID_RE.test(doctorId)) return NextResponse.json({error:"الطبيب المحدد غير صالح"},{status:400});
  const priority=String(body.priority||"medium");
  const repeat=String(body.repeat_interval||"none");
  if(!PRIORITIES.has(priority) || !REPEATS.has(repeat)) return NextResponse.json({error:"بيانات غير صالحة"},{status:400});
  const checklist = (Array.isArray(body.checklist) ? body.checklist : []).map(x=>String(x).trim().slice(0,200)).filter(Boolean).slice(0,20);
  const known = await query(`SELECT count(*)::int n FROM users WHERE id = ANY($1::uuid[]) AND active`, [assignedIds]);
  if(known.rows[0].n!==assignedIds.length) return NextResponse.json({error:"أحد المناديب المحددين غير موجود أو غير نشط"},{status:400});

  // the task, its assignees, checklist, audit and notifications are written together or not at all
  const taskId = await transaction(async c => {
    const id = await insertTask(c, { title, description: String(body.description||"").slice(0,5000), assignees: assignedIds, createdBy: user.id, priority, due, doctorId, repeat, checklist });
    await c.query(`INSERT INTO audit_logs(actor_id, action, entity, entity_id, details) VALUES($1,'create','task',$2,$3)`, [user.id, id, title]);
    await notify({ kind: "assigned", to: assignedIds, except: user.id, taskId: id, message: `مهمة جديدة: ${title}` }, c);
    return id;
  });
  return NextResponse.json({id:taskId},{status:201});
}
