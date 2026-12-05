import {NextResponse} from 'next/server';
import { requireAdmin } from "@/lib/guard";
import {forecastHttpError,fail,uuid} from '@/lib/forecast';
import {yearKey,adminTargetView,setAnnual,setOverride,reviewTarget} from '@/lib/target-planning';
export async function GET(req:Request){const { denied } = await requireAdmin();
  if (denied) return denied;try{const q=new URL(req.url).searchParams,rep=q.get('rep_id');if(rep&&!uuid(rep))fail('Invalid rep');return NextResponse.json(await adminTargetView(yearKey(q.get('year')),rep||undefined))}catch(e){return forecastHttpError(e)}}
export async function POST(req:Request){const { user: u, denied } = await requireAdmin();
  if (denied) return denied;try{const b=await req.json().catch(()=>fail('Invalid JSON'));if(b.action==='set_annual')return NextResponse.json(await setAnnual(u.id,b));if(b.action==='set_override'||b.action==='set_month')return NextResponse.json(await setOverride(u.id,b));if(['approve','reject','approve_year','reject_year','approve_breakdown','reject_breakdown'].includes(b.action))return NextResponse.json(await reviewTarget(u.id,{...b,action:b.action.startsWith('approve')?'approve':'reject',reason:b.reason||(!b.action.startsWith('reject')?'اعتماد الهدف':undefined)}));return fail('Invalid action')}catch(e){return forecastHttpError(e)}}
