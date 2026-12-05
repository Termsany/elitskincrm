import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfBlocked, type CsrfInput } from '@/lib/csrf';
import { calendarEventSchema, isIsoDate, visitSchema, visitedAtError } from '@/lib/validation';

const db = vi.hoisted(() => ({ query: vi.fn() }));
const session = vi.hoisted(() => ({ user: { id: 'u-rep', role: 'sales_rep', name: 'Rep' } as { id: string; role: string; name: string; manager?: boolean } }));
vi.mock('@/lib/db', () => ({ query: db.query, pool: { connect: vi.fn() } }));
vi.mock('@/lib/session', () => ({ getCurrentUser: vi.fn(async () => session.user) }));

const TASK = '33333333-3333-4333-8333-333333333333';
const ITEM = '44444444-4444-4444-8444-444444444444';
const params = (id = TASK) => ({ params: Promise.resolve({ id }) });
const json = (body: unknown, method = 'POST') => new Request('http://localhost/x', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const sqls = () => db.query.mock.calls.map(c => String(c[0]));

describe('csrf origin check', () => {
  const base: CsrfInput = { method: 'POST', path: '/api/visits', hasSession: true, origin: 'https://crm.eliteskinsa.com', secFetchSite: 'same-origin', host: 'crm.eliteskinsa.com', forwardedHost: null, publicHost: 'crm.eliteskinsa.com' };
  it('allows same-origin writes and all reads', () => {
    expect(csrfBlocked(base)).toBe(false);
    expect(csrfBlocked({ ...base, method: 'GET', origin: 'https://evil.test' })).toBe(false);
    expect(csrfBlocked({ ...base, origin: null, secFetchSite: null })).toBe(false); // non-browser client
    expect(csrfBlocked({ ...base, origin: 'http://localhost:3100', host: 'localhost:3100' })).toBe(false);
  });
  it('rejects writes from the sibling finance subdomain or any other site', () => {
    expect(csrfBlocked({ ...base, origin: 'https://finance.eliteskinsa.com' })).toBe(true);
    expect(csrfBlocked({ ...base, origin: 'https://evil.test', method: 'DELETE' })).toBe(true);
    expect(csrfBlocked({ ...base, origin: 'null' })).toBe(true);
    expect(csrfBlocked({ ...base, origin: null, secFetchSite: 'same-site' })).toBe(true);
    expect(csrfBlocked({ ...base, origin: null, secFetchSite: 'cross-site' })).toBe(true);
  });
  it('ignores requests without the session cookie and the machine routes', () => {
    expect(csrfBlocked({ ...base, hasSession: false, origin: 'https://evil.test' })).toBe(false);
    expect(csrfBlocked({ ...base, path: '/api/shared/visits', origin: 'https://finance.eliteskinsa.com' })).toBe(false);
    expect(csrfBlocked({ ...base, path: '/visits', origin: 'https://evil.test' })).toBe(false);
  });
});

describe('visit dates', () => {
  const now = new Date('2026-12-04T10:00:00Z');
  it('lets a rep log up to 7 days back, never in the future', () => {
    expect(visitedAtError(new Date('2026-12-04T09:00:00Z'), now)).toBeNull();
    expect(visitedAtError(new Date('2026-11-28T10:00:00Z'), now)).toBeNull();
    expect(visitedAtError(new Date('2026-12-04T10:04:00Z'), now)).toBeNull();
    expect(visitedAtError(new Date('2026-12-04T10:10:00Z'), now)).toMatch(/المستقبل/);
    expect(visitedAtError(new Date('2026-11-20T10:00:00Z'), now)).toMatch(/أقدم/);
  });
  it('validates follow-up dates and lengths', () => {
    expect(isIsoDate('2026-12-31')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('tomorrow')).toBe(false);
    const ok = { doctorId: TASK, notes: 'زيارة جيدة للطبيب', status: 'completed' };
    expect(visitSchema.safeParse({ ...ok, follow_up_at: '2026-12-10' }).success).toBe(true);
    expect(visitSchema.safeParse({ ...ok, follow_up_at: '' }).success).toBe(true);
    expect(visitSchema.safeParse({ ...ok, follow_up_at: "x'); DROP" }).success).toBe(false);
    expect(visitSchema.safeParse({ ...ok, follow_up_note: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('calendar event schema', () => {
  const ok = { title: 'اجتماع الفريق', starts_at: '2026-12-05T09:00:00+03:00', ends_at: '2026-12-05T10:00:00+03:00' };
  it('accepts the planner payload and rejects bad links', () => {
    expect(calendarEventSchema.safeParse({ ...ok, event_type: 'meeting', doctor_id: null, owner_id: TASK }).success).toBe(true);
    expect(calendarEventSchema.safeParse({ ...ok, task_id: 'nope' }).success).toBe(false);
    expect(calendarEventSchema.safeParse({ ...ok, event_type: 'party' }).success).toBe(false);
    expect(calendarEventSchema.safeParse({ ...ok, title: 'x'.repeat(201) }).success).toBe(false);
  });
});

describe('task comments and checklist access', () => {
  beforeEach(() => { db.query.mockReset(); session.user = { id: 'u-rep', role: 'sales_rep', name: 'Rep' }; });
  it('hides comments of a task the rep is not on', async () => {
    db.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const { POST } = await import('@/app/api/tasks/[id]/comments/route');
    expect((await POST(json({ body: 'hello' }), params())).status).toBe(404);
    expect(sqls().some(s => s.includes('task_comments'))).toBe(false);
  });
  it('rejects bad ids and over-long comments', async () => {
    db.query.mockResolvedValue({ rows: [{}], rowCount: 1 });
    const { POST } = await import('@/app/api/tasks/[id]/comments/route');
    expect((await POST(json({ body: 'hi' }), params('bad'))).status).toBe(400);
    expect((await POST(json({ body: 'x'.repeat(2001) }), params())).status).toBe(400);
  });
  it('only toggles a checklist item that belongs to the task', async () => {
    db.query.mockImplementation(async (sql: string) => sql.startsWith('UPDATE task_checklist') ? { rows: [], rowCount: 0 } : { rows: [{ total: 0, done: 0 }], rowCount: 1 });
    const { PATCH } = await import('@/app/api/tasks/[id]/checklist/route');
    const r = await PATCH(json({ checklist_id: ITEM, is_done: true }, 'PATCH'), params());
    expect(r.status).toBe(404);
    const upd = db.query.mock.calls.find(c => String(c[0]).startsWith('UPDATE task_checklist'))!;
    expect(String(upd[0])).toContain('AND task_id=$3');
    expect(upd[1]).toEqual([true, ITEM, TASK]);
  });
  it('plan comments: only the owner or an admin', async () => {
    db.query.mockResolvedValue({ rows: [], rowCount: 0 });
    const { POST } = await import('@/app/api/plans/[id]/comments/route');
    expect((await POST(json({ body: 'hello' }), params())).status).toBe(404);
    expect(sqls().some(s => s.includes('INSERT INTO task_comments'))).toBe(false);
  });
});

describe('sales manager limits', () => {
  beforeEach(() => { db.query.mockReset(); db.query.mockResolvedValue({ rows: [], rowCount: 0 }); session.user = { id: 'u-mgr', role: 'admin', name: 'M', manager: true }; });
  it('cannot change targets, product owners, price links or item mapping', async () => {
    const sales = await import('@/app/api/sales/route');
    for (const b of [{ action: 'annual', year: 2026, product_id: TASK, basis: 'amount', value: 1000 }, { action: 'months', year: 2026, product_id: TASK, months: [{ month: '2026-12', basis: 'amount', value: 10 }] }, { action: 'clinics', month: '2026-12', product_id: TASK, rows: [] }])
      expect((await sales.POST(json(b))).status).toBe(403);
    const items = await import('@/app/api/admin/sales/items/route');
    expect((await items.PUT(json({ item: 'x', product_id: TASK }, 'PUT'))).status).toBe(403);
    expect((await items.PUT(json({ action: 'owner', product_id: TASK, rep_id: ITEM }, 'PUT'))).status).toBe(403);
    expect((await items.PUT(json({ action: 'price', product_id: TASK, daftra_product_id: 1 }, 'PUT'))).status).toBe(403);
    const nudge = await import('@/app/api/admin/sales/pace-notify/route');
    expect((await nudge.POST(json({ rep_id: ITEM, message: 'x'.repeat(20) }))).status).toBe(403);
    expect(sqls().some(s => /UPDATE products|daftra_item_products|sales_target/.test(s))).toBe(false);
  });
  it('cannot change the score weights', async () => {
    const score = await import('@/app/api/plans/score/route');
    expect((await score.PUT(json({ plan: 50, coverage: 50, sales: 0, quality: 0, discipline: 0 }, 'PUT'))).status).toBe(403);
    expect(sqls().some(s => s.includes('rep_score_weights'))).toBe(false);
  });
  it('does not see HR requests in work items', async () => {
    const wi = await import('@/app/api/work-items/route');
    await wi.GET();
    const req = db.query.mock.calls.find(c => String(c[0]).includes('service_requests'))!;
    expect(String(req[0])).toContain('r.kind <> ALL($1::text[])');
    expect(req[1]).toEqual([['leave', 'exit_reentry', 'advance', 'salary_letter'], 'u-mgr']);
  });
  it('cannot read clinic balances or a clinic account', async () => {
    session.user = { id: 'u-mgr', role: 'sales_manager', name: 'M', manager: true };
    const acc = await import('@/app/api/clinics/account/route');
    const bal = await import('@/app/api/clinics/balances/route');
    const doc = await import('@/app/api/doctors/[id]/account/route');
    expect((await acc.GET(new Request(`http://localhost/api/clinics/account?id=${TASK}`))).status).toBe(403);
    expect((await bal.GET()).status).toBe(403);
    expect((await doc.GET(new Request('http://localhost'), params())).status).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });
  it('gets the clinics report and the sales console without customer balances', async () => {
    const report = await import('@/app/api/admin/sales/clinics-report/route');
    const r = await report.GET(new Request('http://localhost/api/admin/sales/clinics-report?month=2026-12'));
    expect(r.status).toBe(200);
    expect((await r.json()).receivables).toBe(false);
    db.query.mockClear();
    const sales = await import('@/app/api/sales/route');
    expect((await sales.GET(new Request('http://localhost/api/sales?view=team&month=2026-12'))).status).toBe(200);
    expect(sqls().some(s => s.includes('daftra_sales_v'))).toBe(true);
    expect(sqls().some(s => s.includes('daftra_invoices'))).toBe(false);
  });
  it('gets no expenses, password-reset or HR counts in the live bell', async () => {
    const { liveItems } = await import('@/lib/notifications/feed');
    await liveItems(session.user as never);
    expect(sqls().some(s => /FROM expenses|password_reset_requests/.test(s))).toBe(false);
    const ac = db.query.mock.calls.find(c => String(c[0]).includes('service_requests'))!;
    expect(ac[1][2]).toEqual(['leave', 'exit_reentry', 'advance', 'salary_letter']);
  });
  it('the owner still gets them', async () => {
    session.user = { id: 'u-own', role: 'admin', name: 'O' };
    db.query.mockResolvedValue({ rows: [{ n: 2 }], rowCount: 1 });
    const { liveItems } = await import('@/lib/notifications/feed');
    const items = (await liveItems(session.user as never)).map(i => i.key);
    expect(items).toEqual(expect.arrayContaining(['pendingExpenses', 'passwordResets']));
  });
});
