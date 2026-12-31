"use client";
import { useEffect, useState } from "react";
import { ACCENT_SM, AREA, DANGER_SM, Empty, FIELD, FIELD_SM, INK, LABEL, Note, OVERLAY, Pill, SEG, SEG_BTN, SHEET, SOFT_SM, Track, type Tone } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";

import {personalTask,isTaskOverdue} from "@/lib/task-personal-state";
import {taskReminderDateWindow} from "@/lib/plan-reminders";
import {TASK_STATUS_LABEL as statusLabel} from "@/lib/work-items";
import {GoalProgress,MeasureFields,type MeasureForm,type MeasuredTask,type Product} from "./Measured";
type Task = { id:string; title:string; description:string; status:string; priority:string; due_date:string|null; progress:number; rating:number|null; archived:boolean; repeat_interval:string; created_at:string; creator_name:string; doctor_name:string|null; clinic_name:string|null; assignees:Array<{user_id:string; name:string; status:string}>; checklist_total:number; checklist_done:number; comments_count:number; attachments_count:number } & MeasuredTask;
type Rep = { id:string; name:string };
type Doctor = { id:string; name:string; clinic_name:string };

const statusTone:Record<string,Tone>={pending:"warn", in_progress:"ok", completed:"ok", failed:"bad", archived:"mute"};
const prioTone:Record<string,Tone>={low:"mute", medium:"mute", high:"warn", urgent:"bad"};
/** A block inside the task sheet. */
const ROW_BOX="rounded-2xl bg-[var(--surface-2)] p-3";
const prioLabel:Record<string,string>={low:"منخفضة", medium:"متوسطة", high:"عالية", urgent:"عاجلة"};

export default function TasksClient({ isAdmin, reps, products=[], currentUserId, openTaskId }: { isAdmin:boolean; reps:Rep[]; products?:Product[]; currentUserId:string; openTaskId?:string }){const toast=useToast();
  const [tasks,setTasks]=useState<Task[]>([]);
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState("");
  const {today,tomorrow}=taskReminderDateWindow();
  const [filter,setFilter]=useState(""); const [q,setQ]=useState(""); const [showArchived,setShowArchived]=useState(false);
  const [doctors,setDoctors]=useState<Doctor[]>([]);
  // Create form
  const [title,setTitle]=useState(""); const [desc,setDesc]=useState(""); const [assigned,setAssigned]=useState<string[]>([]); const [prio,setPrio]=useState("medium"); const [due,setDue]=useState(""); const [doctorId,setDoctorId]=useState(""); const [repeat,setRepeat]=useState("none"); const [checklist,setChecklist]=useState<string[]>([]); const [clInput,setClInput]=useState("");
  const blankGoal=():MeasureForm=>({metric:"doctors",target:"",from:today,cls:"",productId:""});
  const [measured,setMeasured]=useState(false),[goal,setGoal]=useState<MeasureForm>(blankGoal),[saving,setSaving]=useState(false);
  const manyDoctors=measured&&(goal.metric==="doctors"||goal.metric==="new_doctors");
  // Detail
  const [detail,setDetail]=useState<{task:Task & Record<string,unknown>; checklist:Array<{id:string; title:string; is_done:boolean}>; comments:Array<{id:string; body:string; user_name:string; created_at:string}>; attachments:Array<{id:string; file_name:string; mime_type?:string}>}|null>(null);
  const [commentBody,setCommentBody]=useState(""); const [rating,setRating]=useState(0);

  async function load(){
    const p=new URLSearchParams();
    if(filter && filter!=="overdue") p.set("status",filter);
    if(q) p.set("q",q);
    if(showArchived) p.set("archived","true");
    setLoading(true);setLoadError("");
    try{
      const response=await fetch(`/api/tasks?${p.toString()}`,{cache:"no-store"});
      if(!response.ok)throw new Error();
      const r=await response.json();if(!Array.isArray(r.tasks))throw new Error();
      const incoming=r.tasks.map((t:Task)=>personalTask(t,currentUserId,isAdmin));
      setTasks(filter==="overdue"?incoming.filter((t:Task)=>isTaskOverdue(t,today)):incoming);
    }catch{setLoadError("تعذر تحديث المهام. البيانات السابقة إن وجدت قديمة؛ أعد المحاولة.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{ load(); },[filter, showArchived]);
  useEffect(()=>{ if(isAdmin) fetch("/api/doctors?limit=2000").then(r=>r.json()).then(j=> setDoctors((j.doctors||[]).map((d:Record<string,unknown>)=> ({id:d.id, name:d.name, clinic_name:d.clinic_name})))).catch(()=>{}); },[]);

  async function createTask(e:React.FormEvent){
    e.preventDefault();
    if(!assigned.length) { toast("اختر مندوبًا واحدًا على الأقل","error"); return; }
    if(!title.trim() && !measured) { toast("العنوان مطلوب","error"); return; }
    setSaving(true);
    const extra=measured?{metric:goal.metric, metric_target:Number(goal.target), metric_from:goal.from, metric_class:goal.cls||undefined, metric_product_id:goal.metric==="product"?goal.productId:undefined}:{};
    const r=await fetch("/api/tasks",{method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({title, description:desc, assigned_ids:assigned, priority:prio, due_date:due, doctor_id:manyDoctors?undefined:doctorId||undefined, repeat_interval:repeat, checklist: checklist.filter(Boolean), ...extra })}).catch(()=>null);
    setSaving(false);
    if(!r){ toast("تعذر الاتصال. لم تُنشأ المهمة","error"); return; }
    if(!r.ok){ const j=await r.json().catch(()=>null); toast(j?.error||"فشل الإنشاء","error"); return; }
    setTitle(""); setDesc(""); setAssigned([]); setPrio("medium"); setDue(""); setDoctorId(""); setRepeat("none"); setChecklist([]); setGoal(blankGoal());
    toast("أُنشئت المهمة","success");
    load();
  }

  async function updateStatus(task:Task, status:string){
    const body:Record<string,unknown>={status};
    if(status==="failed"){
      const note=prompt("اكتب سبب عدم الاكتمال (5 أحرف على الأقل)")||"";
      if(String(note).trim().length<5){ toast("السبب مطلوب (5 أحرف على الأقل)","error"); return; }
      body.failure_note=note;
    }
    const r=await fetch(`/api/tasks/${task.id}`,{method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify(body)});
    if(!r.ok){ const j=await r.json().catch(()=>null); toast(j?.error||"فشل","error"); return; }
    load();
  }

  async function openDetail(task:Pick<Task,"id">){
    const r=await fetch(`/api/tasks/${task.id}`).then(x=>x.ok?x.json():null).catch(()=>null);
    if(r?.task) setDetail({...r,task:personalTask(r.task,currentUserId,isAdmin)});
    else toast("تعذّر فتح المهمة","error");
  }
  // a link to one task (notification, calendar) opens it straight away
  useEffect(()=>{ if(openTaskId) void openDetail({id:openTaskId}); },[openTaskId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addChecklist(){
    if(!clInput.trim()||!detail) return;
    await fetch(`/api/tasks/${detail.task.id}/checklist`,{method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({title:clInput})});
    setClInput(""); const r=await fetch(`/api/tasks/${detail.task.id}`).then(x=>x.json()); setDetail(r); load();
  }
  async function toggleCheck(cid:string, done:boolean){
    if(!detail) return;
    await fetch(`/api/tasks/${detail.task.id}/checklist`,{method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify({checklist_id:cid, is_done:done})});
    const r=await fetch(`/api/tasks/${detail.task.id}`).then(x=>x.json()); setDetail(r); load();
  }
  async function addComment(){
    if(!commentBody.trim()||!detail) return;
    await fetch(`/api/tasks/${detail.task.id}/comments`,{method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({body:commentBody})});
    setCommentBody(""); const r=await fetch(`/api/tasks/${detail.task.id}`).then(x=>x.json()); setDetail(r);
  }
  async function uploadFile(e:React.ChangeEvent<HTMLInputElement>){
    if(!detail||!e.target.files?.[0]) return;
    const fd=new FormData(); fd.append("file", e.target.files[0]);
    await fetch(`/api/tasks/${detail.task.id}/attachments`,{method:"POST", body:fd});
    const r=await fetch(`/api/tasks/${detail.task.id}`).then(x=>x.json()); setDetail(r);
  }

  const isOverdue=(t:Task)=>isTaskOverdue(t,today);
  const isDueSoon=(t:Task)=>Boolean(t.due_date&&t.due_date.slice(0,10)===tomorrow&&["pending","in_progress"].includes(t.status));

  const taskCounts={all:tasks.length,pending:tasks.filter(t=>t.status==="pending").length,in_progress:tasks.filter(t=>t.status==="in_progress").length,completed:tasks.filter(t=>t.status==="completed").length,overdue:tasks.filter(t=>Boolean(isOverdue(t))).length};

  const addCl=()=>{ if(clInput.trim()){setChecklist([...checklist, clInput.trim()]); setClInput("");} };
  const sub="mb-2 text-[13.5px] font-semibold text-[var(--ink)]";
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-[var(--muted)]">{isAdmin?"حالة الفريق لكل مهمة":"الحالات والإجراءات تعبر عن الجزء المسند إليك من المهمة"} · الأعداد تخص النتائج المحملة (حتى 100 مهمة)</p>
      {loading&&<p role="status" className="text-[13px] text-[var(--muted)]">جارٍ تحميل المهام…</p>}
      {loadError&&<Note tone="bad" className="flex flex-wrap items-center gap-3">{loadError}<button type="button" className="es-btn-soft !min-h-10 text-[13px]" onClick={()=>void load()}>إعادة المحاولة</button></Note>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{([["كل المهام","all","text-[var(--ink)]"],["لم تبدأ","pending",INK.warn],["قيد التنفيذ","in_progress",INK.ok],["مكتملة","completed",INK.ok],["متأخرة","overdue",INK.bad]] as const).map(([label,key,tone])=>{const on=(key==="all"?"":key)===filter; return <button key={key} type="button" aria-pressed={on} onClick={()=>setFilter(key==="all"?"":key)} className={`es-card !p-3 text-right transition hover:bg-[var(--surface-2)] ${on?"ring-2 ring-[var(--accent-strong)]":""}`}><div className="text-[12px] text-[var(--muted)]">{label}</div><div className={`es-num es-num-md mt-1 ${tone}`}>{taskCounts[key as keyof typeof taskCounts]}</div></button>;})}</div>
      {isAdmin && (
        <section className="es-card">
          <h2 className="es-card-title mb-4">إنشاء مهمة لمندوب أو أكثر</h2>
          <form onSubmit={createTask} className="space-y-3">
            <div className={SEG} role="group" aria-label="نوع المهمة">
              <button type="button" className={SEG_BTN} aria-pressed={!measured} onClick={()=>setMeasured(false)}>مهمة عادية</button>
              <button type="button" className={SEG_BTN} aria-pressed={measured} onClick={()=>setMeasured(true)}>تُقاس تلقائيًا</button>
            </div>
            {measured && <MeasureFields value={goal} onChange={setGoal} products={products} />}
            <label className="block"><span className={LABEL}>عنوان المهمة {measured? "(اختياري)": <span className="text-[var(--danger)]">*</span>}</span><input className={FIELD} value={title} onChange={e=>setTitle(e.target.value)} placeholder={measured? "يُكتب تلقائيًا من الهدف إن تركته فارغًا": "مثل: زيارة عيادة وعرض المنتج"} required={!measured} /></label>
            <label className="block"><span className={LABEL}>التفاصيل</span><textarea className={AREA} value={desc} onChange={e=>setDesc(e.target.value)} rows={2} placeholder="اشرح المطلوب" /></label>
            <div>
              <span className={LABEL}>المسؤولون <span className="text-[var(--danger)]">*</span> (يمكن اختيار أكثر من مندوب)</span>
              <div className="max-h-[132px] overflow-auto rounded-2xl bg-[var(--surface-2)] p-2">
                {reps.map(r=>(
                  <label key={r.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm text-[var(--ink)] hover:bg-[var(--surface-3)]">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={assigned.includes(r.id)} onChange={e=> setAssigned(e.target.checked? [...assigned, r.id]: assigned.filter(x=> x!==r.id))} />
                    {r.name}
                  </label>
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-xs text-[var(--muted)]"><span>{assigned.length} مندوب محدد</span><button type="button" onClick={()=>setAssigned(assigned.length===reps.length?[]:reps.map(r=>r.id))} className="font-medium text-[var(--accent-text)] underline">{assigned.length===reps.length?"إلغاء تحديد الكل":"تحديد كل المناديب"}</button></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
              <label className="block min-w-0"><span className={LABEL}>الأولوية</span><select className={FIELD} value={prio} onChange={e=>setPrio(e.target.value)}><option value="low">منخفضة</option><option value="medium">متوسطة</option><option value="high">عالية</option><option value="urgent">عاجلة</option></select></label>
              <label className="block min-w-0"><span className={LABEL}>{measured? <>نهاية المدة <span className="text-[var(--danger)]">*</span></>: "الاستحقاق"}</span><input className={FIELD} type="date" required={measured} min={measured? (goal.from>today? goal.from: today): undefined} value={due} onChange={e=>setDue(e.target.value)} /></label>
              <label className="block min-w-0"><span className={LABEL}>الطبيب (اختياري)</span><select className={FIELD} disabled={manyDoctors} value={manyDoctors? "": doctorId} onChange={e=>setDoctorId(e.target.value)}><option value="">بدون ربط</option>{doctors.map(d=> <option key={d.id} value={d.id}>{d.name} · {d.clinic_name}</option>)}</select></label>
              <label className="block min-w-0"><span className={LABEL}>التكرار</span><select className={FIELD} value={repeat} onChange={e=>setRepeat(e.target.value)}><option value="none">بدون</option><option value="weekly">أسبوعي</option><option value="monthly">شهري</option></select></label>
            </div>
            <div>
              <span className={LABEL}>قائمة البنود (اختياري)</span>
              <div className="flex gap-2">
                <input className={`${FIELD} flex-1`} aria-label="بند جديد" value={clInput} onChange={e=>setClInput(e.target.value)} placeholder="بند" onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault(); addCl();}}} />
                <button type="button" className="es-btn-soft" onClick={addCl}>إضافة</button>
              </div>
              {checklist.length>0 && <div className="mt-2 flex flex-wrap gap-1.5">{checklist.map((c,i)=> <span key={i} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] py-0.5 pe-1 ps-2.5 text-xs text-[var(--ink)]">{c}<button type="button" aria-label={`حذف ${c}`} onClick={()=>setChecklist(checklist.filter((_,j)=>j!==i))} className="grid h-5 w-5 place-items-center rounded-full text-[var(--muted)] hover:text-[var(--danger)]"><Icon name="x" size={12} /></button></span>)}</div>}
            </div>
            <button type="submit" disabled={saving} className="es-btn-accent w-full disabled:opacity-50"><Icon name="send" size={17} />إنشاء وإرسال تنبيه للجميع</button>
          </form>
        </section>
      )}

      <div className="es-card flex flex-wrap items-center gap-2 !p-3">
        <input className={`${FIELD} !w-auto min-w-[160px] flex-1`} aria-label="بحث في المهام" value={q} onChange={e=>setQ(e.target.value)} placeholder="بحث بالعنوان" />
        <button type="button" className="es-btn-soft text-[13px]" onClick={load}><Icon name="search" size={16} />بحث</button>
        <select value={filter} onChange={e=>setFilter(e.target.value)} aria-label="الحالة" className={`${FIELD} !w-auto`}>
          <option value="">كل الحالات</option><option value="pending">قيد الانتظار</option><option value="in_progress">قيد التنفيذ</option><option value="completed">مكتملة</option><option value="failed">لم تكتمل</option>
        </select>
        {isAdmin && <label className="flex items-center gap-1.5 text-sm text-[var(--ink)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={showArchived} onChange={e=>{setShowArchived(e.target.checked); setTimeout(load,0);}} /> المؤرشفة</label>}
        {isAdmin && <a href="/api/exports/tasks?format=xlsx" className="es-btn-soft text-[13px]"><Icon name="reports" size={16} />تصدير Excel</a>}
      </div>

      <div className="grid gap-3">
        {tasks.map(t=>{const late=isOverdue(t), soon=isDueSoon(t); return (
          <section key={t.id} className={`es-card !p-4 ${late? "ring-1 ring-[color-mix(in_oklab,var(--danger)_45%,transparent)]": soon? "ring-1 ring-[color-mix(in_oklab,var(--warn)_45%,transparent)]":""}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 cursor-pointer" onClick={()=>openDetail(t)}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[15px] font-semibold text-[var(--ink)] hover:underline">{t.title}</span>
                  {(!t.metric || ["completed","failed"].includes(t.status)) && <Pill tone={statusTone[t.status]||"mute"}>{statusLabel[t.status]||t.status}</Pill>}
                  <Pill tone={prioTone[t.priority]||"mute"}>{prioLabel[t.priority]||t.priority}</Pill>
                  {late && <Pill tone="bad">متأخرة</Pill>}
                  {soon && <Pill tone="warn">تستحق غدًا</Pill>}
                  {t.archived && <Pill>مؤرشفة</Pill>}
                </div>
                {t.description && <div className="mt-1 line-clamp-2 text-sm text-[var(--muted)]">{t.description}</div>}
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                  {!t.metric && <span>المسؤولون: <b className="font-medium text-[var(--ink)]">{t.assignees?.map((a:{name:string;status:string})=>`${a.name} (${statusLabel[a.status]||a.status})`).join("، ")||"—"}</b></span>}
                  {t.doctor_name && <span>الطبيب: {t.doctor_name}{t.clinic_name? ` · ${t.clinic_name}`:""}</span>}
                  {!t.metric && t.due_date && <span>الاستحقاق: {new Date(t.due_date).toLocaleDateString("ar-EG-u-nu-latn")}</span>}
                  {t.checklist_total>0 && <span className="inline-flex items-center gap-1"><Icon name="check" size={13} /> {t.checklist_done}/{t.checklist_total}</span>}
                  {t.comments_count>0 && <span>{t.comments_count} تعليق</span>}
                  {t.attachments_count>0 && <span className="inline-flex items-center gap-1"><Icon name="file" size={13} /> {t.attachments_count}</span>}
                </div>
                {!t.metric && (t.progress>0 || t.checklist_total>0) && <div className="mt-2.5"><Track value={t.progress|| (t.checklist_total? Math.round(t.checklist_done/t.checklist_total*100):0)} /></div>}
                {t.rating && <div className="mt-1.5 flex items-center gap-0.5 text-xs text-[var(--muted)]">التقييم:<span className="ms-1 inline-flex text-[var(--warn)]" aria-label={`${t.rating} من 5`}>{Array.from({length:t.rating},(_,i)=><Icon key={i} name="star" size={13} fill="currentColor" />)}</span></div>}
              </div>
              <div className={`flex shrink-0 gap-x-4 gap-y-1.5 ${t.metric? "items-center": "flex-col items-stretch"}`}>
                {!t.metric && !["completed","failed"].includes(t.status) && (t.assignees?.some((a:{user_id:string})=>a.user_id===currentUserId) || isAdmin) && (
                  <>
                    {t.status==="pending" && <button type="button" onClick={()=>updateStatus(t,"in_progress")} className={SOFT_SM}>بدء</button>}
                    <button type="button" onClick={()=>updateStatus(t,"completed")} className={ACCENT_SM}>إكمال <Icon name="check" size={14} /></button>
                    <button type="button" onClick={()=>updateStatus(t,"failed")} className={DANGER_SM}>لم تكتمل</button>
                  </>
                )}
                <button type="button" onClick={()=>openDetail(t)} className="text-xs font-medium text-[var(--accent-text)] hover:underline">التفاصيل</button>
                {isAdmin && <button type="button" onClick={async()=>{if(!confirm("حذف؟"))return; const r=await fetch(`/api/tasks/${t.id}`,{method:"DELETE"}).catch(()=>null); if(!r?.ok){ const j=await r?.json().catch(()=>null); toast(j?.error||"تعذر حذف المهمة","error"); return; } toast("حُذفت المهمة","success"); load();}} className="text-xs text-[var(--danger)] hover:underline">حذف</button>}
              </div>
            </div>
            {t.metric && <GoalProgress task={t} today={today} currentUserId={currentUserId} isAdmin={isAdmin} />}
          </section>
        );})}
        {!loading&&!loadError&&tasks.length===0 && <div className="es-card"><Empty icon="tasks" title="لا توجد مهام مطابقة للفلاتر الحالية" /></div>}
      </div>

      {detail && (
        <div className={`${OVERLAY} z-50`} onClick={()=>setDetail(null)}>
          <div className={`${SHEET} max-w-[640px] !p-0`} onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label={String(detail.task.title)}>
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-[var(--page)] p-4">
              <span className="text-[17px] font-semibold text-[var(--ink)]">{String(detail.task.title)}</span>
              <button type="button" onClick={()=>setDetail(null)} aria-label="إغلاق" className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={17} /></button>
            </div>
            <div className="space-y-3 p-4 pt-0">
              <div className="whitespace-pre-wrap text-sm text-[var(--ink-soft)]">{String(detail.task.description||"—")}</div>
              <div className="flex flex-wrap gap-1.5">
                <Pill tone={statusTone[String(detail.task.status)]||"mute"}>{statusLabel[String(detail.task.status)]||String(detail.task.status)}</Pill>
                {detail.task.doctor_name && <Pill>الطبيب: {String(detail.task.doctor_name)}{detail.task.clinic_name? ` · ${String(detail.task.clinic_name)}`:""}</Pill>}
                {!!detail.task.coaching_ride_id && <a href={`/coaching/${String(detail.task.coaching_ride_id)}`} className="inline-flex"><Pill tone="ok"><Icon name="trophy" size={12} />من المرافقة الميدانية</Pill></a>}
                {detail.task.due_date && <Pill tone="warn">الاستحقاق: {new Date(String(detail.task.due_date)).toLocaleDateString("ar-EG-u-nu-latn")}</Pill>}
                {detail.task.repeat_interval && String(detail.task.repeat_interval)!=="none" && <Pill tone="ok">التكرار: {String(detail.task.repeat_interval)==="weekly"?"أسبوعي":"شهري"}</Pill>}
              </div>

              <div className={ROW_BOX}>
                <div className={sub}>المسؤولون</div>
                <div className="flex flex-wrap gap-1.5">
                  {(detail.task.assignees as Array<{user_id:string; name:string; status:string; failure_note:string}>||[]).map(a=>(
                    <Pill key={a.user_id} tone={a.status==="completed"? "ok": a.status==="failed"? "bad": "mute"} className="!whitespace-normal">{a.name} · {statusLabel[a.status]||a.status}{a.failure_note? ` (${a.failure_note})`:""}</Pill>
                  ))}
                </div>
                {isAdmin && (
                  <div className="mt-3 flex gap-2">
                    <button type="button" className={SOFT_SM} onClick={async()=>{
                      const ids=prompt("IDs للمندوبين مفصولة بفاصلة (انسخ من /admin)"); if(!ids) return;
                      const arr=ids.split(",").map(s=>s.trim()).filter(Boolean);
                      await fetch(`/api/tasks/${String(detail.task.id)}`,{method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify({assigned_ids:arr})});
                      const r=await fetch(`/api/tasks/${String(detail.task.id)}`).then(x=>x.json()); setDetail(r);
                    }}>إعادة إسناد</button>
                    <button type="button" className={SOFT_SM} onClick={async()=>{
                      await fetch(`/api/tasks/${String(detail.task.id)}`,{method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify({archived: !detail.task.archived})});
                      const r=await fetch(`/api/tasks/${String(detail.task.id)}`).then(x=>x.json()); setDetail(r);
                    }}>{detail.task.archived? "إلغاء الأرشفة":"أرشفة"}</button>
                  </div>
                )}
              </div>

              {detail.task.metric ? <><GoalProgress task={detail.task} today={today} currentUserId={currentUserId} isAdmin={isAdmin} /><p className="text-xs leading-5 text-[var(--muted)]">يُحسب من الزيارات المكتملة خلال المدة، ولا تُغيَّر حالة المهمة يدويًا.</p></> : <div className={ROW_BOX}>
                <div className="mb-2 flex items-baseline justify-between"><span className="text-[13.5px] font-semibold text-[var(--ink)]">نسبة الإنجاز</span><span className="text-xs tabular-nums text-[var(--muted)]">{detail.task.progress||0}%</span></div>
                <Track value={Number(detail.task.progress||0)} />
              </div>}

              <div className={ROW_BOX}>
                <div className={sub}>قائمة البنود</div>
                <div className="space-y-1">
                  {detail.checklist.map(c=>(
                    <label key={c.id} className="flex items-center gap-2 text-sm text-[var(--ink)]">
                      <input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={c.is_done} onChange={e=>toggleCheck(c.id, e.target.checked)} />
                      <span className={c.is_done? "text-[var(--muted)] line-through":""}>{c.title}</span>
                    </label>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input className={`${FIELD_SM} !h-10 flex-1 !bg-[var(--surface)]`} aria-label="بند جديد" value={clInput} onChange={e=>setClInput(e.target.value)} placeholder="بند جديد" onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault(); addChecklist();}}} />
                  <button type="button" className={`${SOFT_SM} !h-10 !bg-[var(--surface)]`} onClick={addChecklist}>إضافة</button>
                </div>
              </div>

              <div className={ROW_BOX}>
                <div className={sub}>المرفقات</div>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[var(--border)] p-3 text-sm text-[var(--muted)] hover:border-[var(--accent-strong)]">
                  <Icon name="upload" size={16} />رفع ملف أو صورة
                  <input type="file" className="hidden" onChange={uploadFile} />
                </label>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detail.attachments.map((a:{id:string;file_name:string})=> <a key={a.id} href={`/api/tasks/${String(detail.task.id)}/attachments/${a.id}`} download className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface)] px-2 py-1 text-xs font-medium text-[var(--ink)] hover:text-[var(--accent-text)]"><Icon name="file" size={13} />{a.file_name}</a>)}
                </div>
              </div>

              <div className={ROW_BOX}>
                <div className={sub}>التعليقات</div>
                <div className="max-h-[160px] space-y-2 overflow-auto">
                  {detail.comments.map(c=>(
                    <div key={c.id} className="rounded-xl bg-[var(--surface)] p-2.5">
                      <div className="text-xs font-semibold text-[var(--ink)]">{c.user_name} <span className="font-normal text-[var(--muted)]">{new Date(c.created_at).toLocaleString("ar-EG-u-nu-latn")}</span></div>
                      <div className="whitespace-pre-wrap text-sm text-[var(--ink)]">{c.body}</div>
                    </div>
                  ))}
                  {detail.comments.length===0 && <div className="text-xs text-[var(--muted)]">لا تعليقات</div>}
                </div>
                <div className="mt-2 flex gap-2">
                  <input className={`${FIELD_SM} !h-10 flex-1 !bg-[var(--surface)]`} aria-label="تعليق" value={commentBody} onChange={e=>setCommentBody(e.target.value)} placeholder="اكتب تعليقًا" onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault(); addComment();}}} />
                  <button type="button" className={`${ACCENT_SM} !h-10`} onClick={addComment}>إرسال</button>
                </div>
              </div>

              {isAdmin && detail.task.status==="completed" && (
                <div className={ROW_BOX}>
                  <div className={sub}>تقييم الأداء</div>
                  <div className="flex gap-1">
                    {[1,2,3,4,5].map(n=> <button key={n} type="button" aria-label={`${n} من 5`} onClick={async()=>{const prev=rating; setRating(n); const res=await fetch(`/api/tasks/${String(detail.task.id)}`,{method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify({rating:n})}).catch(()=>null); if(!res?.ok){ setRating(prev); const j=await res?.json().catch(()=>null); toast(j?.error||"تعذر حفظ التقييم","error"); return; } const r=await fetch(`/api/tasks/${String(detail.task.id)}`).then(x=>x.ok?x.json():null).catch(()=>null); if(r) setDetail(r);}} className={`grid h-9 w-9 place-items-center rounded-xl text-[var(--warn)] hover:bg-[var(--surface)] ${n<= (detail.task.rating as number||rating)? "":"opacity-30"}`}><Icon name="star" size={20} fill="currentColor" /></button>)}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
