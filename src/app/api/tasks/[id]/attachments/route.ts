import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { writeFile, mkdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { badId, validIds } from "@/lib/ids";
import { canAccessTask } from "@/lib/task-access";
import { sniffDocUpload } from "@/lib/upload-sniff";
const UPLOAD_DIR=process.env.UPLOAD_DIR||"/tmp/elite-crm-uploads";
const MAX_BYTES=10*1024*1024, MAX_FILES_PER_TASK=20;
export async function GET(_req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params;
  if(!(await canAccessTask(id,user))) return NextResponse.json({error:"Not found"},{status:404});
  const r=await query(`SELECT id,file_name,mime_type,size_bytes,created_at FROM task_attachments WHERE task_id=$1 ORDER BY created_at`,[id]);
  return NextResponse.json({attachments:r.rows});
}
export async function POST(req: Request, { params }: { params: Promise<{id:string}> }){if(!validIds(await params))return badId();
  const user=await getCurrentUser(); if(!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const {id}=await params;
  if(!(await canAccessTask(id,user))) return NextResponse.json({error:"Not found"},{status:404});
  const form=await req.formData().catch(()=>null);
  if(!form) return NextResponse.json({error:"Invalid"},{status:400});
  const file=form.get("file");
  if(!(file instanceof File)) return NextResponse.json({error:"الملف مطلوب"},{status:400});
  if(file.size<=0) return NextResponse.json({error:"الملف فارغ"},{status:400});
  if(file.size>MAX_BYTES) return NextResponse.json({error:"حجم الملف كبير (الحد الأقصى 10MB)"},{status:400});
  const buf=Buffer.from(await file.arrayBuffer());
  const kind=sniffDocUpload(buf, file.name||"");
  if(!kind) return NextResponse.json({error:"نوع الملف غير مدعوم. المسموح: صور أو PDF أو ملفات Word وExcel وPowerPoint"},{status:415});
  const count=await query(`SELECT count(*)::int n FROM task_attachments WHERE task_id=$1`,[id]);
  if((count.rows[0]?.n??0)>=MAX_FILES_PER_TASK) return NextResponse.json({error:"تم الوصول إلى الحد الأقصى للمرفقات لهذه المهمة"},{status:400});
  const displayName=(file.name||"attachment").replace(/[\\/\0\r\n]/g,"_").slice(0,150);
  const dir=path.join(UPLOAD_DIR, "tasks", id);
  await mkdir(dir,{recursive:true});
  const fp=path.join(dir,`${randomUUID()}.${kind.ext}`);
  await writeFile(fp, buf);
  try{await query(`INSERT INTO task_attachments(task_id, file_name, file_path, mime_type, size_bytes) VALUES($1,$2,$3,$4,$5)`,[id,displayName,fp,kind.mime,buf.length]);}
  catch(e){await unlink(fp).catch(()=>undefined);throw e;}
  return NextResponse.json({ok:true});
}
