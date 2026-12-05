import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const client = { query: vi.fn(), release: vi.fn() };
  return { client, connect: vi.fn(async () => client) };
});
vi.mock('@/lib/db', () => ({ pool: { connect: db.connect }, query: (...args: [string, ...unknown[]]) => db.client.query(...args) }));
vi.mock('@/lib/session', () => ({ getCurrentUser: vi.fn(async () => ({ id: 'admin-1', role: 'admin' })), currentSessionHash: vi.fn(async () => 'h-current'),
  revokeSessions: vi.fn(async (id: string, keep: string | null, c: { query: (s: string, p: unknown[]) => unknown }) => c.query('DELETE FROM sessions WHERE user_id=$1 AND ($2::text IS NULL OR token_hash<>$2)', [id, keep])) }));
vi.mock('@/lib/auth', () => ({ hashPassword: vi.fn(async () => 'hash') }));
import { PATCH, DELETE } from '@/app/api/admin/users/[id]/route';
import { POST } from '@/app/api/admin/users/route';
import { getCurrentUser } from '@/lib/session';

const REP = '22222222-2222-4222-8222-222222222222';
const params = { params: Promise.resolve({ id: REP }) };
const request = (body: object) => new Request('http://localhost/api/admin/users/rep-1', { method: 'PATCH', body: JSON.stringify(body) });
const statements = () => db.client.query.mock.calls.map(call => String(call[0]));
beforeEach(() => {
  db.client.query.mockReset(); db.client.release.mockReset(); db.connect.mockClear();
  db.client.query.mockImplementation(async (sql: string) => sql.includes('SELECT role') ? { rows: [{ role: 'sales_manager', assigned_product_id: null, active: true }] } : { rows: [] });
});

describe('user route lifecycle guards', () => {
  const del = () => DELETE(new Request(`http://localhost/api/admin/users/${REP}`, { method: 'DELETE' }), params);
  const target = (counts: Record<string, number> = {}, fk = false) => db.client.query.mockImplementation(async (sql: string) => {
    if (sql.startsWith('SELECT name,email,role')) return { rows: [{ name: 'Rep', email: 'r@x', role: 'sales_rep' }] };
    if (sql.startsWith('SELECT')) { const hit = Object.entries(counts).find(([t]) => sql.includes(`FROM ${t} `)); return { rows: [{ count: hit ? hit[1] : 0 }] }; }
    if (fk && sql.startsWith('DELETE FROM users')) throw Object.assign(new Error('fk'), { code: '23503' });
    return { rows: [] };
  });
  it('refuses to delete a user who still has work records and names them', async () => {
    target({ visits: 12, expenses: 2 });
    const response = await del();
    expect(response.status).toBe(409);
    expect((await response.json()).blockers).toEqual([{ label: 'زيارة', count: 12 }, { label: 'مصروف أو عهدة', count: 2 }]);
    expect(statements().join('\n')).not.toMatch(/DELETE FROM users/i);
    expect(statements()).toContain('ROLLBACK');
  });
  it('deletes an account without history and audits it in the same transaction', async () => {
    target();
    expect((await del()).status).toBe(200);
    const s = statements();
    expect(s.indexOf('DELETE FROM users WHERE id=$1')).toBeLessThan(s.indexOf('COMMIT'));
    expect(s.some(q => q.startsWith('INSERT INTO audit_logs'))).toBe(true);
  });
  it('turns a reference the checks missed into a clear refusal', async () => {
    target({}, true);
    const response = await del();
    expect(response.status).toBe(409);
    expect(statements()).not.toContain('COMMIT');
  });
  it('the owner cannot delete himself or another owner', async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce({ id: REP, role: 'admin' } as never);
    expect((await del()).status).toBe(400);
    db.client.query.mockImplementation(async (sql: string) => sql.startsWith('SELECT name,email,role') ? { rows: [{ name: 'O', email: 'o@x', role: 'admin' }] } : { rows: [] });
    expect((await del()).status).toBe(400);
    expect(statements().join('\n')).not.toMatch(/DELETE FROM users/i);
  });
  it('revokes sessions in the same transaction as deactivation and audit', async () => {
    const response = await PATCH(request({ active: false }), params);
    expect(response.status).toBe(200);
    expect(statements().join('\n')).toMatch(/DELETE FROM sessions WHERE user_id=/i);
    expect(statements()).toEqual(expect.arrayContaining(['BEGIN', 'COMMIT']));
    expect(statements().indexOf('DELETE FROM sessions WHERE user_id=$1')).toBeLessThan(statements().indexOf('COMMIT'));
    expect(db.client.release).toHaveBeenCalledOnce();
  });
  it('rolls back both account and session changes if revocation fails', async () => {
    db.client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT role')) return { rows: [{ role: 'sales_manager', assigned_product_id: null, active: true }] };
      if (sql.includes('DELETE FROM sessions')) throw new Error('session failure');
      return { rows: [] };
    });
    const response = await PATCH(request({ active: false }), params);
    expect(response.status).toBe(500);
    expect(statements()).toContain('ROLLBACK');
    expect(statements()).not.toContain('COMMIT');
  });
  it('revokes sessions if the role changes', async () => {
    const response = await PATCH(request({ role: 'admin' }), params);
    expect(response.status).toBe(200);
    expect(statements().join('\n')).toMatch(/DELETE FROM sessions WHERE user_id=/i);
  });
  it('signs the user out everywhere when the admin sets a new password or email', async () => {
    expect((await PATCH(request({ password: 'NewPassw0rd!' }), params)).status).toBe(200);
    expect(statements().join('\n')).toMatch(/DELETE FROM sessions WHERE user_id=/i);
    db.client.query.mockClear();
    expect((await PATCH(request({ email: 'new@example.com' }), params)).status).toBe(200);
    expect(statements().join('\n')).toMatch(/DELETE FROM sessions WHERE user_id=/i);
  });
  it('rejects a malformed user id', async () => {
    expect((await PATCH(request({ name: 'x y' }), { params: Promise.resolve({ id: 'rep-1' }) })).status).toBe(400);
  });
  it('preserves profile updates without revoking sessions', async () => {
    const response = await PATCH(request({ name: 'New Name' }), params);
    expect(response.status).toBe(200);
    expect(statements().join('\n')).not.toMatch(/DELETE FROM sessions/i);
  });
});

describe('one way to change a rep', () => {
  it('refuses a sales rep here: reps are edited and stopped from their profile', async () => {
    db.client.query.mockImplementation(async (sql: string) => sql.includes('SELECT role') ? { rows: [{ role: 'sales_rep', assigned_product_id: null, active: true }] } : { rows: [] });
    expect((await PATCH(request({ active: false }), params)).status).toBe(400);
    expect(statements()).toContain('ROLLBACK');
    expect(statements().some(s => s.startsWith('UPDATE users'))).toBe(false);
  });
  it('the sales manager cannot add, change or delete users', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ id: 'm', role: 'admin', manager: true } as never);
    expect((await PATCH(request({ active: false }), params)).status).toBe(403);
    expect((await POST(new Request('http://localhost/api/admin/users', { method: 'POST', body: JSON.stringify({ name: 'Rep', email: 'r@x.co', role: 'sales_rep', password: 'Passw0rd!x' }) }))).status).toBe(403);
    expect((await DELETE(new Request(`http://localhost/api/admin/users/${REP}`, { method: 'DELETE' }), params)).status).toBe(403);
    expect(db.connect).not.toHaveBeenCalled();
    vi.mocked(getCurrentUser).mockResolvedValue({ id: 'admin-1', role: 'admin' } as never);
  });
});
