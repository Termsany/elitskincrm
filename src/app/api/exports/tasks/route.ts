import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { query } from "@/lib/db";
import { csvSafe } from "@/lib/csv";
import { measuredCountSql } from "@/lib/task-measure";
import { goalText, isMetric } from "@/lib/task-measure-core";
function esc(v:unknown){ return `"${csvSafe(v).replace(/"/g,'""')}"`; }
export async function GET(req: Request){
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { searchParams }=new URL(req.url);
  const format=searchParams.get("format")||"csv";
  const r=await query(`
    SELECT t.title, t.description, t.status, t.priority, t.due_date, t.progress, t.rating,
           (SELECT string_agg(u.name, ', ' ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) assignees,
           u2.name creator, d.name doctor_name, t.metric, t.metric_target, t.metric_class, t.metric_from::text metric_from, mp.name metric_product,
           CASE WHEN t.metric IS NOT NULL THEN (SELECT string_agg(u.name || ' ' || ${measuredCountSql("ta.user_id")}, ', ' ORDER BY u.name) FROM task_assignees ta JOIN users u ON u.id=ta.user_id WHERE ta.task_id=t.id) END result
    FROM tasks t JOIN users u2 ON u2.id=t.created_by LEFT JOIN doctors d ON d.id=t.doctor_id LEFT JOIN products mp ON mp.id=t.metric_product_id ORDER BY t.created_at DESC
  `);
  const goal=(x:Record<string,unknown>)=>isMetric(x.metric)?`${goalText({metric:x.metric, target:Number(x.metric_target), cls:x.metric_class as string|null, product:x.metric_product as string|null})}: ${x.metric_target} (من ${x.metric_from})`:"";
  if(format==="json") return NextResponse.json({tasks:r.rows});
  const header=["العنوان","الوصف","الحالة","الأولوية","الاستحقاق","التقدم%","التقييم","المسؤولون","المنشئ","الطبيب","الهدف المقيس","المسجل"].map(esc).join(",");
  const lines=r.rows.map((x:Record<string,unknown>)=> [x.title,x.description,x.status,x.priority,x.due_date,x.progress,x.rating,x.assignees,x.creator,x.doctor_name,goal(x),x.result].map(esc).join(","));
  const csv="\uFEFF"+[header,...lines].join("\n");
  if(format==="xlsx"){
    const ExcelJS=await import("exceljs");
    const wb=new ExcelJS.Workbook(); const ws=wb.addWorksheet("المهام");
    const hr=ws.addRow(["العنوان","الوصف","الحالة","الأولوية","الاستحقاق","التقدم%","التقييم","المسؤولون","المنشئ","الطبيب","الهدف المقيس","المسجل"]);
    hr.eachCell(c=>{ c.font={bold:true, color:{argb:"FFFFFFFF"}}; c.fill={type:"pattern", pattern:"solid", fgColor:{argb:"FF091424"}}; });
    for(const x of r.rows as Record<string,unknown>[]) ws.addRow([x.title,x.description,x.status,x.priority,x.due_date,x.progress,x.rating,x.assignees,x.creator,x.doctor_name,goal(x),x.result]);
    ws.columns.forEach(c=> c.width=18);
    const buf=await wb.xlsx.writeBuffer();
    return new NextResponse(buf as unknown as BodyInit,{headers:{"content-type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","content-disposition":`attachment; filename="tasks-${new Date().toISOString().slice(0,10)}.xlsx"`}});
  }
  return new NextResponse(csv,{headers:{"content-type":"text/csv; charset=utf-8","content-disposition":`attachment; filename="tasks-${new Date().toISOString().slice(0,10)}.csv"`}});
}
