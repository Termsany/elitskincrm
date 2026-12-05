// Calendar dates and wall-clock times are always interpreted in Asia/Riyadh (UTC+03).
const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function fields(value:Date){return Object.fromEntries(parts.formatToParts(value).filter(p=>p.type!=="literal").map(p=>[p.type,p.value])) as Record<string,string>}
function riyadhTime(value:Date){const x=fields(value);return `${x.hour}:${x.minute}`}
export function riyadhDateTime(date:string,time:string){return new Date(`${date}T${time}:00+03:00`).toISOString()}
export function shiftCalendarEvent(start:string,end:string,target:string){const first=new Date(start),last=new Date(end),newStart=new Date(riyadhDateTime(target,riyadhTime(first)));return{starts_at:newStart.toISOString(),ends_at:new Date(newStart.getTime()+last.getTime()-first.getTime()).toISOString()}}
