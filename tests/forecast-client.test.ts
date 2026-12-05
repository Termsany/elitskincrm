import { describe, it, expect, vi, afterEach } from 'vitest';
import { actionRequest, buildReportRows, canCloseMonth, fetchForecast, fetchTargetPlan, normalizeRepForecast, paceForMonth, postForecastAction, riyadhMonth, targetRequest, type ForecastData } from '@/app/sales/forecast-client';

const data: ForecastData = {
 month: '2026-10', clinics: [{id:'c1',name:'عيادة الندى',doctor_count:2}], products:[{id:'p1',name:'منتج أ'}],
 prices:[], forecast:{id:'f1',status:'draft',lines:[{clinic_id:'c1',product_id:'p1',qty:5}]},
 targets:[{rep_id:'r1',clinic_id:'c1',product_id:'p1',qty:12}], sales:[],
 summary:{target_qty:12,sold_qty:4,pacing_qty:6,late_clinics:[{id:'c1',name:'عيادة الندى'}]}
};
afterEach(()=>vi.unstubAllGlobals());

describe('sales hub forecast client', () => {
 it('sends exact action and month to the protected API and reports errors',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:409,json:async()=>({error:'مغلق'})}));
  await expect(postForecastAction('/api/forecast',{action:'submit',month:'2026-10'})).rejects.toThrow('مغلق');
  expect(fetch).toHaveBeenCalledWith('/api/forecast',expect.objectContaining({method:'POST',body:JSON.stringify({action:'submit',month:'2026-10'})}));
 });
 it('loads the rep month without demo fallbacks',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>data}));
  expect((await fetchForecast('2026-10')).clinics[0].id).toBe('c1');
  expect(fetch).toHaveBeenCalledWith('/api/forecast?month=2026-10',expect.objectContaining({cache:'no-store'}));
 });
 it('normalizes backend version rows and keeps the approved baseline beside a pending revision',()=>{
  const actual=normalizeRepForecast({...data,forecast:[{id:'f1',status:'pending',clinic_id:'c1',product_id:'p1',quantity:5}],targets:[{clinic_id:'c1',product_id:'p1',quantity:12}],summary:{actual:4,target:12}});
  expect(actual.forecast?.lines).toEqual([{clinic_id:'c1',product_id:'p1',qty:5}]);
  expect(actual.summary.sold_qty).toBe(4); expect(actual.targets[0].qty).toBe(12);
  const n=normalizeRepForecast({...data,forecast:[{id:'f2',version:2,status:'pending',clinic_id:'c1',product_id:'p1',quantity:9},{id:'f1',version:1,status:'approved',clinic_id:'c1',product_id:'p1',quantity:5}]});
  expect(n.approved_baseline?.lines[0].qty).toBe(5); expect(n.forecast?.lines[0].qty).toBe(9); expect(n.summary.forecast_qty).toBe(5);
 });
 it('calculates Riyadh pacing and late clinics from official targets and approved sales',()=>{
  const metrics=paceForMonth('2026-10',[{clinic_id:'c1',product_id:'p1',qty:10,rep_id:'r1'}],[{id:'s1',clinic_id:'c1',product_id:'p1',qty:2,status:'approved'}],[{id:'c1',name:'عيادة الندى'}],new Date('2026-10-15T21:00:00Z'));
  expect(metrics.pacing_qty).toBe(6); expect(metrics.days_remaining).toBe(15);
  expect(metrics.late_clinics.map(c=>c.id)).toEqual(['c1']);
 });
 it('maps the admin edit-and-approve to the backend fields',()=>{
  expect(actionRequest('approve',{forecast_id:'f1',lines:[{clinic_id:'c1',product_id:'p1',qty:7}]},'2026-10')).toEqual({url:'/api/admin/forecast',body:{action:'edit_and_approve',month:'2026-10',id:'f1',lines:[{clinic_id:'c1',product_id:'p1',quantity:7}]}});
  expect(actionRequest('reject',{forecast_id:'f1',reason:'x'},'2026-10')).toEqual({url:'/api/admin/forecast',body:{action:'reject',month:'2026-10',id:'f1',reason:'x'}});
 });
 it('reports quantity and value by rep, clinic and product',()=>{
  const rows=buildReportRows({targets:[{rep_id:'r1',clinic_id:'c1',product_id:'p1',qty:10,unit_price:'12.00'}],approved_forecasts:[{rep_id:'r1',clinic_id:'c1',product_id:'p1',quantity:9}],approved_sales:[{rep_id:'r1',clinic_id:'c1',product_id:'p1',quantity:4,unit_price:'15.00',kind:'sale',direction:1},{rep_id:'r1',clinic_id:'c1',product_id:'p1',quantity:1,unit_price:'15.00',kind:'return',direction:1}]});
  expect(rows).toEqual([{rep_id:'r1',clinic_id:'c1',product_id:'p1',target_qty:10,target_value:120,forecast_qty:9,sold_qty:3,sold_value:45}]);
 });
 it('allows the close control only on the Riyadh month last day without pending work',()=>{
  expect(canCloseMonth('2026-10',{pending:[{}]},new Date('2026-10-30T22:00:00Z'))).toBe(false);
  expect(canCloseMonth('2026-10',{pending:[]},new Date('2026-10-30T22:00:00Z'))).toBe(true);
  expect(canCloseMonth('2026-10',{pending:[]},new Date('2026-10-20T12:00:00Z'))).toBe(false);
 });
 it('routes yearly and monthly target actions to scoped endpoints',async()=>{
  expect(targetRequest('sales_rep','submit_breakdown',{lines:[{clinic_id:'c1',product_id:'p1',quantity:10}]},'2026-10')).toEqual({url:'/api/forecast/targets?year=2026',body:{action:'submit_breakdown',month:'2026-10',lines:[{clinic_id:'c1',product_id:'p1',quantity:10}]}});
  expect(targetRequest('admin','approve_breakdown',{id:'b1'},'2026-10')).toEqual({url:'/api/admin/forecast/targets?year=2026',body:{action:'approve_breakdown',id:'b1'}});
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({year:2026,annual_target:0,months:[],breakdowns:[]})})));
  await fetchTargetPlan('2026-10');
  expect(fetch).toHaveBeenCalledWith('/api/forecast/targets?year=2026',expect.objectContaining({cache:'no-store'}));
 });
 it('formats month in Riyadh across a UTC midnight boundary',()=>{
  expect(riyadhMonth(new Date('2026-01-31T22:00:00Z'))).toBe('2026-02');
 });
});
