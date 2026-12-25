import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { passwordProblem } from "@/lib/password-policy";

// Sign-in limits, the security log and temporary passwords on a throwaway test database (DATABASE_URL). Synthetic data only.
const h = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "elite_session" && h.cookie ? { name: n, value: h.cookie } : undefined) }),
  headers: async () => new Headers({ "x-es-path": "/api/admin/password-resets", "x-es-method": "POST" }),
}));
vi.mock("react", async o => ({ ...(await o<typeof import("react")>()), cache: <T,>(f: T) => f }));

describe("new password rules", () => {
  it("refuses short and well-known passwords, keeps ordinary ones", () => {
    for (const p of ["1234567", "12345678", "password1", "aaaaaaaa", "EliteSkin2026"]) expect(passwordProblem(p), p).toBeTruthy();
    expect(passwordProblem("sun-Riyadh-7")).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("sign-in security (test database)", () => {
  const EMAIL = "sec-login@test.local", PW = "synthetic-Pass-1", OWNER = "sec-owner@test.local";
  let query: typeof import("@/lib/db")["query"], pool: typeof import("@/lib/db")["pool"], login: (r: Request) => Promise<Response>, reset: (r: Request) => Promise<Response>, resets: () => Promise<Response>, id = "", owner = "";
  const clear = async () => {
    await query("DELETE FROM login_attempts WHERE key LIKE 'login:%203.0.113.%' OR key LIKE 'login:%198.51.100.%' OR key=$1", [`login:acct-all:${EMAIL}`]);
    const c = await pool.connect(); // the log is append-only: test rows go inside a transaction that says so
    try { await c.query("BEGIN"); await c.query("SET LOCAL app.audit_maintenance = 'on'"); await c.query("DELETE FROM audit_logs WHERE entity='security' AND (entity_id=ANY($1) OR details LIKE '%203.0.113.%')", [[id, owner]]); await c.query("COMMIT"); } finally { c.release(); }
    await query("DELETE FROM password_reset_requests WHERE user_id=$1", [id]);
  };
  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ({ query, pool } = await import("@/lib/db")); const { hashPassword } = await import("@/lib/auth");
    ({ POST: login } = await import("@/app/api/auth/login/route")); ({ POST: reset, GET: resets } = await import("@/app/api/admin/password-resets/route"));
    const add = async (n: string, e: string, role: string) => (await query<{ id: string }>("INSERT INTO users(name,email,password_hash,role,job_title) VALUES($1,$2,$3,$4::user_role,'') RETURNING id", [n, e, await hashPassword(PW), role])).rows[0].id;
    await query("DELETE FROM users WHERE email=ANY($1)", [[EMAIL, OWNER]]);
    id = await add("مندوب اختبار الدخول", EMAIL, "sales_rep"); owner = await add("مالك اختبار الدخول", OWNER, "admin");
  });
  beforeEach(clear);
  afterAll(async () => { await clear(); await query("DELETE FROM users WHERE id=ANY($1::uuid[])", [[id, owner]]); });
  const post = (ip: string, password: string, email = EMAIL) => login(new Request("http://localhost/api/auth/login", { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify({ email, password }) }));
  const token = (r: Response) => /elite_session=([^;]*)/.exec(r.headers.get("set-cookie") || "")?.[1];
  const actions = async () => (await query<{ action: string }>("SELECT action FROM audit_logs WHERE entity='security' AND entity_id=$1 ORDER BY created_at", [id])).rows.map(r => r.action);

  it("records wrong passwords, the block and the sign-in, without the password or an unknown e-mail", async () => {
    for (let i = 0; i < 6; i++) await post("203.0.113.1", "typed-secret-pass");
    expect((await post("198.51.100.1", PW)).status).toBe(200);
    expect(await actions()).toEqual([...Array(5).fill("login_failed"), "login_locked", "login_ok"]);
    await post("203.0.113.2", "typed-secret-pass", "nobody-here@test.local");
    const all = JSON.stringify((await query("SELECT * FROM audit_logs WHERE entity='security'")).rows);
    expect(all).not.toMatch(/typed-secret|nobody-here/);
  });
  it("guesses spread over many addresses stop, while the rep's usual address still gets in", async () => {
    expect((await post("198.51.100.1", PW)).status).toBe(200);
    for (let i = 0; i < 52; i += 13) await Promise.all(Array.from({ length: 13 }, (_, j) => post(`203.0.113.${10 + i + j}`, "wrong-pass-1")));
    expect((await post("203.0.113.200", PW)).status).toBe(429);
    expect((await post("198.51.100.1", PW)).status).toBe(200);
  }, 60000);
  it("a password set by the owner is temporary: 24 hours, then only a normal one after the first sign-in", async () => {
    h.cookie = token(await post("198.51.100.2", PW, OWNER));
    const ask = async (age = "0 days") => (await query<{ id: string }>("INSERT INTO password_reset_requests(user_id, requested_at) VALUES($1, now() - $2::interval) RETURNING id", [id, age])).rows[0].id;
    const send = (rid: string) => reset(new Request("http://localhost/api/admin/password-resets", { method: "POST", body: JSON.stringify({ id: rid, action: "reset" }) }));
    const old = await ask("8 days");
    expect((await send(old)).status).toBe(404);
    expect(JSON.stringify(await (await resets()).json())).not.toContain(old);
    const { password } = await (await send(await ask())).json() as { password: string };
    expect(await actions()).toContain("password_reset");
    await query("UPDATE users SET password_expires_at=now() - interval '1 minute' WHERE id=$1", [id]);
    const late = await post("198.51.100.1", password);
    expect(late.status).toBe(401); expect((await late.json()).error).toMatch(/انتهت صلاحية/);
    await query("UPDATE users SET password_expires_at=now() + interval '1 hour' WHERE id=$1", [id]);
    expect((await post("198.51.100.1", password)).status).toBe(200);
    expect((await query<{ e: string | null }>("SELECT password_expires_at e FROM users WHERE id=$1", [id])).rows[0].e).toBeNull();
  });
});
