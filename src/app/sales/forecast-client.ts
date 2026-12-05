"use client";
/** Client helpers for the sales hub's forecast and target endpoints (the rep month view, approvals and month close). */

type Clinic = { id: string; name: string; city?: string; doctor_count?: number };
type Product = { id: string; name: string };
type Line = { clinic_id: string; product_id: string; qty: number;unit_price?:string };
type Forecast = { id?: string; status: string; lines: Line[]; submitted_at?: string; review_due_at?: string; rejection_reason?: string; change_status?: string };
type Sale = { id: string; clinic_id: string; product_id: string; qty: number; status: string; kind?:string; direction?:number; reason?:string; unit_price?:string; source_sale_id?:string|null; rep_name?: string; rep_id?: string };
type Target = Line & { rep_id: string; rep_name?: string };
export type ForecastData = {
  month: string; clinics: Clinic[]; products: Product[]; prices: Array<{clinic_id:string;product_id:string;price:number;effective_month?:string}>;
  forecast: Forecast | null; approved_baseline?:Forecast|null; targets: Target[]; sales: Sale[];
  summary: { target_qty?: number; sold_qty?: number; target_value?:number; actual_value?:number; pacing_qty?: number; late_clinics?: Clinic[]; forecast_qty?: number; progress_pct?: number; days_remaining?: number };
  prior_month_lines?: Line[]; deadline?: string; is_late?: boolean; is_closed?: boolean;
};

async function jsonRequest(url:string, init?:RequestInit) {
  const res = await fetch(url, {cache:"no-store",...init});
  let body: unknown;
  try { body = await res.json(); } catch { throw new Error("تعذر قراءة استجابة الخادم"); }
  if (!res.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : `فشل الطلب (${res.status})`);
  return body;
}
/** The rep's own month: forecast, targets, Daftra sales and the pace summary. */
export async function fetchForecast(month:string):Promise<ForecastData> {
 return normalizeRepForecast(await jsonRequest(`/api/forecast?month=${encodeURIComponent(month)}`));
}
export async function postForecastAction(url:string, body:Record<string,unknown>) {
  return jsonRequest(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
export function normalizeRepForecast(raw: any):ForecastData {
 if (!Array.isArray(raw.clinics)||!Array.isArray(raw.products)||!Array.isArray(raw.targets)||!Array.isArray(raw.sales)) throw new Error("استجابة التوقعات غير مكتملة");
 const rows = Array.isArray(raw.forecast) ? raw.forecast : null;
 const latest = rows?.[0];
 const effective = latest;
 const approvedRow=latest?.status!=="approved"?rows?.find((r:any)=>r.status==="approved"):undefined;
 const approved_baseline:Forecast|null=approvedRow?{id:approvedRow.id,status:"approved",lines:rows!.filter((r:any)=>r.id===approvedRow.id&&r.clinic_id).map((r:any)=>({clinic_id:r.clinic_id,product_id:r.product_id,qty:Number(r.quantity),unit_price:r.unit_price}))}:null;
 const lines = rows ? rows.filter((r:any)=>r.id===effective?.id && r.clinic_id).map((r:any)=>({clinic_id:r.clinic_id,product_id:r.product_id,qty:Number(r.quantity),unit_price:r.unit_price})) : raw.forecast?.lines ?? [];
 const forecast = rows ? (effective ? {id:effective.id,status:effective.status,lines,rejection_reason:latest?.status==="rejected"?latest.review_note:effective.review_note,submitted_at:effective.submitted_at,review_due_at:effective.status==="pending"&&effective.submitted_at?new Date(new Date(effective.submitted_at).getTime()+48*3600*1000).toLocaleString("ar-SA-u-nu-latn-ca-gregory",{timeZone:"Asia/Riyadh"}):undefined} : null) : raw.forecast;
 const targetQty = Number(raw.summary?.target ?? raw.summary?.target_qty ?? 0);
 const soldQty = Number(raw.summary?.actual ?? raw.summary?.sold_qty ?? 0);
 const normalizedTargets=raw.targets.map((t:any)=>({...t,qty:Number(t.qty ?? t.quantity)}));
 const normalizedSales=raw.sales.map((s:any)=>({...s,qty:Number(s.qty ?? s.quantity)}));
 const pace=paceForMonth(raw.month,normalizedTargets,normalizedSales,raw.clinics);
 return {...raw, forecast,approved_baseline,targets:normalizedTargets,sales:normalizedSales,summary:{...raw.summary,target_qty:targetQty,sold_qty:soldQty,forecast_qty:(approved_baseline?.lines??lines).reduce((n:number,l:Line)=>n+l.qty,0),pacing_qty:raw.summary?.pacing_qty ?? pace.pacing_qty,days_remaining:raw.summary?.days_remaining ?? pace.days_remaining,late_clinics:raw.summary?.late_clinics ?? pace.late_clinics}};
}
/** An admin decision on the month's forecasts: approve (with edited lines → edit_and_approve), reject, allow_late, set_price, close. */
export function actionRequest(action:string, extra:Record<string,unknown>, month:string):{url:string;body:Record<string,unknown>} {
 const body:Record<string,unknown>={action,month,...extra};
 if (extra.forecast_id) {body.id=extra.forecast_id;delete body.forecast_id;}
 if (Array.isArray(extra.lines)) {
  body.lines=(extra.lines as Line[]).map(l=>({clinic_id:l.clinic_id,product_id:l.product_id,quantity:l.qty}));
  if (action==="approve")body.action="edit_and_approve";
 }
 return {url:"/api/admin/forecast",body};
}
type ReportInput = { targets: Target[]; approved_sales?: Array<{rep_id:string;clinic_id:string;product_id:string;quantity:number;unit_price:string;kind:string;direction:number}>; approved_forecasts?: Array<{rep_id:string;clinic_id:string;product_id:string;quantity:number}> };
export function buildReportRows(data:ReportInput){
 const rows=new Map<string,{rep_id:string;clinic_id:string;product_id:string;target_qty:number;target_value:number;forecast_qty:number;sold_qty:number;sold_value:number}>();
 const row=(rep_id:string,clinic_id:string,product_id:string)=>{const key=`${rep_id}:${clinic_id}:${product_id}`;let x=rows.get(key);if(!x){x={rep_id,clinic_id,product_id,target_qty:0,target_value:0,forecast_qty:0,sold_qty:0,sold_value:0};rows.set(key,x)}return x};
 for(const t of data.targets){const x=row(t.rep_id,t.clinic_id,t.product_id);x.target_qty+=t.qty;x.target_value+=t.qty*Number((t as Target&{unit_price?:string}).unit_price??0)}
 for(const f of data.approved_forecasts??[])row(f.rep_id,f.clinic_id,f.product_id).forecast_qty+=Number(f.quantity);
 for(const s of data.approved_sales??[]){const x=row(s.rep_id,s.clinic_id,s.product_id);const sign=s.kind==="return"||s.direction===-1?-1:1;x.sold_qty+=sign*Number(s.quantity);x.sold_value+=sign*Number(s.quantity)*Number(s.unit_price)}
 const k=(v:string|null|undefined)=>v??"";return [...rows.values()].sort((a,b)=>k(a.rep_id).localeCompare(k(b.rep_id))||k(a.clinic_id).localeCompare(k(b.clinic_id))||k(a.product_id).localeCompare(k(b.product_id)));
}
export function canCloseMonth(month:string,data:{is_closed?:boolean;close_blockers?:string[];pending:unknown[]},now=new Date()) {
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const get=(type:string)=>parts.find(p=>p.type===type)?.value;
 const todayMonth=`${get("year")}-${get("month")}`;
 const lastDay=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
 return (month<todayMonth || (month===todayMonth && Number(get("day"))>=lastDay)) && !data.is_closed && !data.close_blockers?.length && !data.pending.length;
}
export function paceForMonth(month:string,targets:Target[],sales:Sale[],clinics:Clinic[],now=new Date()) {
 const today=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Riyadh",day:"2-digit"}).format(now);
 const current=riyadhMonth(now);const days=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
 const elapsed=month<current?days:month>current?0:Number(today);
 const pacing=(target:number)=>Math.ceil(target*elapsed/days);
 const late_clinics=month===current&&elapsed>10?clinics.filter(c=>{
  const goal=targets.filter(t=>t.clinic_id===c.id).reduce((n,t)=>n+t.qty,0);
  const actual=sales.filter(s=>s.clinic_id===c.id&&s.status==="approved").reduce((n,s)=>n+(s.kind==="return"||s.direction===-1?-s.qty:s.qty),0);
  return goal>0&&actual<pacing(goal);
 }):[];
 return {pacing_qty:pacing(targets.reduce((n,t)=>n+t.qty,0)),days_remaining:Math.max(0,days-elapsed),late_clinics};
}
export function riyadhMonth(date:Date) {
 const parts = new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit"}).formatToParts(date);
 return `${parts.find(p=>p.type==="year")?.value}-${parts.find(p=>p.type==="month")?.value}`;
}

/* ── yearly and monthly targets ── */
type Price = {clinic_id:string;product_id:string;price:number|string};
type TargetLine = {clinic_id:string;product_id:string;quantity:number;unit_price?:number|string};
type Month = {month:string;amount:number|string;source?:string|null;status?:string};
type RepPlan = {year:number;annual_target:number|string|null;months:Month[];year_plan?:{status:string;reason?:string|null;request_reason?:string|null;lines?:unknown[]}|null;approved_year_plan?:{status:string;lines?:Array<{month:string;amount:number|string}>}|null;breakdowns:Array<{month:string;status:string;lines:TargetLine[];approved_lines?:TargetLine[];reason?:string|null;request_reason?:string|null}>;prices?:Price[]};
export function targetRequest(role:"admin"|"sales_rep",action:string,fields:Record<string,unknown>,month:string){
 const year=Number(month.slice(0,4));
 return {url:`/api/${role==="admin"?"admin/forecast":"forecast"}/targets?year=${year}`,body:{action,...(action==="submit_breakdown"?{month}:{}),...fields}};
}
/** The rep's year: annual target, monthly split and breakdown requests. */
export async function fetchTargetPlan(month:string):Promise<RepPlan>{
 const response=await fetch(`/api/forecast/targets?year=${encodeURIComponent(month.slice(0,4))}`,{cache:"no-store"});
 const body=await response.json();
 if(!response.ok)throw new Error(body?.error??`فشل تحميل الأهداف (${response.status})`);
 if(!Array.isArray(body.months)||!Array.isArray(body.breakdowns))throw new Error("استجابة الأهداف غير مكتملة");
 return body;
}
