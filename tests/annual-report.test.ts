import {describe,it,expect,vi,beforeEach} from 'vitest';
const {query}=vi.hoisted(()=>({query:vi.fn()}));
vi.mock('@/lib/db',()=>({query}));
import {annualReportSelection,getDetailedReportData} from '@/lib/report-data';
beforeEach(()=>{query.mockReset();query.mockResolvedValue({rows:[]});});
describe('annual sales report contract',()=>{
 it('accepts only the complete selected Riyadh calendar year',()=>{
  expect(annualReportSelection(new URLSearchParams('reportType=sales&year=2025&from=2025-01-01&to=2025-12-31&repId=r1&search=Ali'))).toEqual({year:2025,repId:'r1',search:'ali'});
  expect(annualReportSelection(new URLSearchParams('reportType=sales&year=2025'))).toEqual({year:2025,repId:null,search:''});
  for(const invalid of ['year=2025&from=2025-03-01&to=2025-12-31','year=2025&from=2025-01-01','year=2025&from=2025-01-01&to=2026-12-31','year=2025&productId=x','year=2025&city=Riyadh','year=2025&status=completed','year=2025&unknown=x','year=banana','year=2025&year=2026'])expect(()=>annualReportSelection(new URLSearchParams(`reportType=sales&${invalid}`))).toThrow();
 });
 it('gets approved signed detail for the full year only with a year-specific target',async()=>{
  await getDetailedReportData(new URLSearchParams('reportType=sales&year=2025&repId=r1&search=ALI'));
  expect(query).toHaveBeenCalledTimes(1);
  const [sql,values]=query.mock.calls[0];
  expect(sql).toContain('rep_target_years');expect(sql).toContain("fs.status='approved'");expect(sql).toContain('SUM(fs.value)');expect(sql).not.toContain("kind='return'");expect(sql).not.toContain('rep_monthly_sales');expect(sql).not.toContain('u.active=true');
  expect(values).toEqual([2025,'2025-01-01','2026-01-01','r1','%ali%']);
 });
});
