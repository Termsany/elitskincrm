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
  const [sql,values]=query.mock.calls.find(c=>String(c[0]).includes('daftra_sales_v'))!;
  // the year's target comes from lib/targets (the products' annual targets), not a table of its own
  expect(query.mock.calls.some(c=>String(c[0]).includes('FROM products p'))).toBe(true);
  expect(query.mock.calls.some(c=>/rep_target|fin_plans/.test(String(c[0])))).toBe(false);
  expect(sql).toContain("fs.status='approved'");expect(sql).toContain('SUM(fs.value)');expect(sql).not.toContain("kind='return'");expect(sql).not.toContain('rep_monthly_sales');expect(sql).not.toContain('u.active=true');
  expect(values).toEqual(['2025-01-01','2026-01-01','r1','%ali%']);
 });
});
