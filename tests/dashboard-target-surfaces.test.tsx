import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ user: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/session', () => ({ getCurrentUser: mock.user }));
vi.mock('@/lib/db', () => ({ query: mock.query }));
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((to: string) => { throw Error(`redirect ${to}`); }), notFound: vi.fn(() => { throw Error('notFound'); }) }));
import DashboardPage from '@/app/page';
import RepsPage from '@/app/admin/reps/page';
import OldRepPage from '@/app/admin/rep/[id]/page';
import { getDetailedReportData } from '@/lib/report-data';

beforeEach(() => {
 vi.useFakeTimers(); vi.setSystemTime(new Date('2025-12-31T22:30:00Z'));
 mock.user.mockResolvedValue({ id: 'rep-1', role: 'sales_rep', email: 'rep@example.com', name: 'مندوب' });
 mock.query.mockResolvedValue({ rows: [] });
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });
const salesSql = () => (mock.query.mock.calls as [string, unknown[]][]).filter(([sql]) => /daftra_sales_v|forecast_sales|rep_monthly_sales|rep_target_years/.test(sql));
// daftra_sales_v.value is already signed (returns negative); the old kind/direction CASE was dead
const assertApprovedSigned = (sql: string) => {
 expect(sql).toContain('daftra_sales_v'); expect(sql).toMatch(/status\s*=\s*'approved'/);
 expect(sql).toMatch(/SUM\((?:s\.|fs\.)?value\)/); expect(sql).not.toMatch(/kind\s*=\s*'return'/);
 expect(sql).not.toContain('rep_monthly_sales');
};
describe('annual targets and approved forecast achievement across dashboards', () => {
 it('the reps list reads approved sales through the score, never the legacy monthly sales or user target', async () => {
  mock.user.mockResolvedValue({ id: 'admin-1', role: 'admin' }); await RepsPage();
  const sql = (mock.query.mock.calls as [string, unknown[]][]).map(([q]) => q);
  expect(sql.some(q => q.includes("u.role='sales_rep'"))).toBe(true);
  expect(sql.some(q => /rep_monthly_sales|u\.annual_sales_target/.test(q))).toBe(false);
 });
 it('the old rep page sends you to the rep profile', async () => {
  await expect(OldRepPage({ params: Promise.resolve({ id: 'rep-1' }) })).rejects.toThrow('redirect /admin/reps/rep-1');
 });
 it('report sales uses approved signed values and selected Riyadh dates, not legacy', async () => {
  await getDetailedReportData(new URLSearchParams('from=2026-01-01&to=2026-02-28&repId=rep-1'));
  const [sql, args] = mock.query.mock.calls.find(([text]: [string]) => text.includes(' AS achieved'))!;
  assertApprovedSigned(sql); expect(sql).toContain('rep_target_years'); expect(sql).not.toMatch(/u\.annual_sales_target/);
  expect(args).toContain('2026-01-01'); expect(args).toContain('2026-02-28');
 });
});
