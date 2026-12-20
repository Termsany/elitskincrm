import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managerDenied } from "@/lib/manager-scope";
import { apiRoutes, routeKey, type ApiRoute, type Method } from "./helpers/api-routes";
import { DUPLICATE_KEYS, ROUTE_ACCESS, type Access } from "./helpers/route-access";
import { closeTx, openTx, undone } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

/**
 * Who may call each API handler. Three layers:
 *   1. every exported handler is classified in tests/helpers/route-access.ts (a new route fails here until someone decides);
 *   2. each class is checked against the real handlers with real sessions (lib/session + lib/manager-scope run for real;
 *      only next/headers is replaced, the way src/proxy.ts fills it);
 *   3. the sensitive data itself — salary, rep expenses, custody, clinic balances, private files — never reaches the
 *      sales manager or another rep through any list or by-id route.
 * Everything runs inside one transaction that is rolled back; nothing is sent anywhere.
 */
const h = vi.hoisted(() => ({ token: "", path: "/", method: "GET" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => n === "elite_session" && h.token ? { name: n, value: h.token } : undefined }),
  // src/proxy.ts always sets these two from the real request; an empty path stands for "the proxy did not run"
  headers: async () => new Headers(h.path ? { "x-es-path": h.path, "x-es-method": h.method } : {}),
}));
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

const routes = apiRoutes();
const handlers = routes.flatMap(r => r.methods.map(m => ({ r, m, key: routeKey(m, r.pattern) })));
const DENIED = [401, 403];

describe("every API handler has an explicit access class", () => {
  it("no handler is unclassified, none is listed twice, and the table has no stale entries", () => {
    const keys = handlers.map(x => x.key);
    expect(keys.filter(k => !ROUTE_ACCESS.has(k)), "handlers missing from tests/helpers/route-access.ts").toEqual([]);
    expect([...ROUTE_ACCESS.keys()].filter(k => !keys.includes(k)), "entries with no handler behind them").toEqual([]);
    expect(DUPLICATE_KEYS).toEqual([]);
    expect(keys.length).toBeGreaterThan(200);
  });
  it("the sales-manager scope agrees with the table: «own» routes strip his admin role, sales routes keep it", () => {
    for (const { r, m, key } of handlers) {
      const access = ROUTE_ACCESS.get(key);
      if (access === "own") expect(managerDenied(r.pattern, m), `${key} must be in lib/manager-scope`).toBe(true);
      if (access === "staff" || access === "cron+staff") expect(managerDenied(r.pattern, m), `${key} is open to the manager in the table but denied by lib/manager-scope`).toBe(false);
    }
  });
  it("only sign-in, health and the document check are public; machine routes are exactly /api/shared/*", () => {
    const of = (a: Access) => [...ROUTE_ACCESS].filter(([, v]) => v === a).map(([k]) => k);
    expect(of("public").sort()).toEqual(["GET /api/health", "GET /api/verify", "POST /api/auth/forgot", "POST /api/auth/login", "POST /api/auth/logout"]);
    expect(of("shared-key").every(k => k.startsWith("GET /api/shared/"))).toBe(true);
    expect(handlers.filter(x => x.r.pattern.startsWith("/api/shared/")).every(x => ROUTE_ACCESS.get(x.key) === "shared-key")).toBe(true);
  });
});

describe("the proxy and the page-level owner tabs", () => {
  it("a client cannot choose the path the manager scope is judged on: the proxy overwrites x-es-path / x-es-method", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest("http://localhost/api/expenses", { method: "GET", headers: { cookie: "elite_session=t", "x-es-path": "/api/plans", "x-es-method": "HEAD" } }));
    expect(res.headers.get("x-middleware-request-x-es-path")).toBe("/api/expenses");
    expect(res.headers.get("x-middleware-request-x-es-method")).toBe("GET");
  });
  it("a cross-site write with a session cookie is refused before any handler runs", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const post = (origin: string) => proxy(new NextRequest("http://crm.eliteskinsa.com/api/expenses", { method: "POST", headers: { cookie: "elite_session=t", origin, host: "crm.eliteskinsa.com" } }));
    expect(post("https://finance.eliteskinsa.com").status).toBe(403);
    expect(post("https://crm.eliteskinsa.com").status).toBe(200);
  });
  it("the rep profile's custody and «الحساب والموارد البشرية» tabs open for the owner only", async () => {
    const { pickTab } = await import("@/app/admin/reps/[id]/tabs");
    const { profileViewer } = await import("@/lib/rep-profile-core");
    expect([pickTab("custody", false), pickTab("account", false)]).toEqual(["overview", "overview"]);
    expect([pickTab("custody", true), pickTab("account", true)]).toEqual(["custody", "account"]);
    expect(profileViewer({ role: "admin", manager: true })).toBe("manager");
    expect(profileViewer({ role: "sales_rep" })).toBeNull();
  });
});

type Who = "anon" | "off" | "owner" | "manager" | "repA" | "repB";
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

describe.skipIf(!TEST_DB.ok)(`access classes against the real handlers and sessions${dbSkipNote}`, () => {
  const tok: Partial<Record<Who, string>> = {}, id: Partial<Record<Who, string>> = {};
  const made = { expense: "", receipt: "", move: "", file: "", ownerFile: "", plan: "", visit: "", attachment: "", request: "", doctor: "", clinic: "" };
  let dir = "";
  // Values that exist nowhere else: if one shows up in a response, that response leaked the record.
  const SECRET = { salary: "987654", expense: "91357", custody: "73519", unpaid: "64283", text: "ZZSECRET" };
  const leaks = (body: string) => Object.entries(SECRET).filter(([, v]) => body.includes(v)).map(([k]) => k);

  /** Calls a handler the way the app would: the session cookie of `who`, and the path/method the proxy stamps. */
  async function call(who: Who, method: Method, path: string, opts: { body?: unknown; params?: Record<string, string>; pattern?: string; headers?: Record<string, string>; noProxy?: boolean } = {}) {
    const pattern = opts.pattern ?? path.split("?")[0];
    const route = routes.find(r => r.pattern === pattern);
    if (!route) throw new Error(`no route file for ${pattern}`);
    const mod = await import(/* @vite-ignore */ `../${route.file}`) as Record<string, Handler>;
    h.token = tok[who] || ""; h.path = opts.noProxy ? "" : path.split("?")[0]; h.method = method;
    const init: RequestInit = { method, headers: { "content-type": "application/json", ...opts.headers } };
    if (method !== "GET" && method !== "HEAD") init.body = JSON.stringify(opts.body ?? {});
    const res = await undone(() => mod[method](new Request(`http://localhost${path}`, init), { params: Promise.resolve(opts.params ?? {}) }));
    const type = res.headers.get("content-type") || "";
    return { status: res.status, text: /json|text|csv/.test(type) ? await res.text() : "" };
  }
  /** A route with every [param] filled by an id that matches nothing. */
  const blank = (r: ApiRoute) => {
    const params = Object.fromEntries(r.params.map(p => [p, p === "src" ? "library" : randomUUID()]));
    return { params, path: r.pattern.replace(/\[([^\]]+)\]/g, (_, p: string) => params[p]), pattern: r.pattern };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "route-access-"));
    vi.stubEnv("UPLOAD_DIR", dir); vi.stubEnv("CRON_SECRET", "test-cron-secret"); vi.stubEnv("SHARED_API_KEY", "test-shared-key");
    for (const k of ["DAFTRA_API_KEY", "DAFTRA_SUBDOMAIN", "ANTHROPIC_API_KEY"]) vi.stubEnv(k, "");
    const c = await openTx();
    const one = async (sql: string, v: unknown[]) => (await c.query(sql, v)).rows[0].id as string;
    const users: Array<[Who, string, boolean, number]> = [["owner", "admin", true, 0], ["manager", "sales_manager", true, 0], ["repA", "sales_rep", true, 987654.32], ["repB", "sales_rep", true, 0], ["off", "sales_rep", false, 0]];
    for (const [who, role, active, salary] of users) {
      id[who] = await one("INSERT INTO users(name,email,password_hash,role,active,salary) VALUES($1,$2,'x',$3::user_role,$4,$5) RETURNING id", [`T ${who}`, `t-access-${who}@test.local`, role, active, salary]);
      tok[who] = randomUUID();
      await c.query("INSERT INTO sessions(user_id, token_hash, expires_at) VALUES($1,$2, now() + interval '1 hour')", [id[who], createHash("sha256").update(tok[who]!).digest("hex")]);
    }
    const file = join(dir, "receipt.txt"); writeFileSync(file, "ZZSECRET receipt");
    // rep A's private records
    const cat = await one("SELECT id FROM expense_categories ORDER BY code LIMIT 1", []);
    made.expense = await one("INSERT INTO expenses(rep_id, category_id, expense_date, amount, merchant, description) VALUES($1,$2,current_date,91357.46,'ZZSECRET merchant','ZZSECRET note') RETURNING id", [id.repA, cat]);
    made.receipt = await one("INSERT INTO expense_receipts(expense_id, file_name, file_path, mime_type, size_bytes) VALUES($1,'ZZSECRET-receipt.txt',$2,'text/plain',16) RETURNING id", [made.expense, file]);
    made.move = await one("INSERT INTO custody_moves(rep_id, kind, direction, move_date, created_by, amount, note, file_name, file_path, mime_type) VALUES($1,'cash','issue',current_date,$2,73519.28,'ZZSECRET custody','ZZSECRET-custody.txt',$3,'text/plain') RETURNING id", [id.repA, id.owner, file]);
    made.file = await one("INSERT INTO library_files(owner_id, name, mime, size_bytes, data, sha256, visibility) VALUES($1,'ZZSECRET-rep.txt','text/plain',8,'ZZSECRET'::bytea,'x','private') RETURNING id", [id.repA]);
    made.ownerFile = await one("INSERT INTO library_files(owner_id, name, mime, size_bytes, data, sha256, visibility) VALUES($1,'ZZSECRET-owner.txt','text/plain',8,'ZZSECRET'::bytea,'y','private') RETURNING id", [id.owner]);
    made.request = await one("INSERT INTO service_requests(requester_id, kind, title) VALUES($1,'manual_request','ZZSECRET request') RETURNING id", [id.repA]);
    // a clinic that owes money, and rep A's visit to its doctor with an attachment
    await c.query("INSERT INTO daftra_invoices(id, invoice_date, client_id, client_name, payment_status, total, unpaid) VALUES(987650001, current_date - 90, 987650001, 'T access clinic', 0, 64283.17, 64283.17)");
    // the doctors_sync_clinic trigger finds or creates the clinic from the doctor's clinic name and city
    made.doctor = await one("INSERT INTO doctors(name, clinic_name, city) VALUES('T access doctor','T access clinic','Riyadh') RETURNING id", []);
    made.clinic = await one("UPDATE clinics SET daftra_client_id=987650001 WHERE id=(SELECT clinic_id FROM doctors WHERE id=$1) RETURNING id", [made.doctor]);
    made.visit = await one("INSERT INTO visits(doctor_id, sales_rep_id, notes, status) VALUES($1,$2,'ZZSECRET visit note','completed') RETURNING id", [made.doctor, id.repA]);
    made.attachment = await one("INSERT INTO visit_attachments(visit_id, file_name, file_path) VALUES($1,'ZZSECRET-visit.txt',$2) RETURNING id", [made.visit, file]);
    made.plan = await one("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2034-01-01','2034-01-07','pending') RETURNING id", [id.repA]);
    await c.query("INSERT INTO plan_items(plan_id, doctor_id, planned_date, priority, sort_order, note) VALUES($1,$2,'2034-01-02','medium',0,'ZZSECRET plan note')", [made.plan, made.doctor]);
  });
  afterAll(async () => { vi.unstubAllEnvs(); await closeTx(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  const classed = (...a: Access[]) => handlers.filter(x => a.includes(ROUTE_ACCESS.get(x.key)!));

  it("a visitor with no session, and a deactivated account with a live session, get 401/403 from every non-public handler", async () => {
    const open: string[] = [];
    for (const { r, m, key } of handlers) {
      if (ROUTE_ACCESS.get(key) === "public") continue;
      for (const who of ["anon", "off"] as const) {
        const res = await call(who, m, blank(r).path, blank(r));
        if (!DENIED.includes(res.status)) open.push(`${who} ${key} → ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  }, 120_000);

  it("machine routes refuse a missing or wrong key, and a session cookie does not open them", async () => {
    for (const { r, m, key } of classed("shared-key")) {
      expect((await call("owner", m, r.pattern)).status, key).toBe(403);
      expect((await call("anon", m, r.pattern, { headers: { "x-api-key": "wrong" } })).status, key).toBe(403);
    }
  });

  it("scheduled jobs refuse a wrong bearer; cron-only ones refuse every session, the owner's included", async () => {
    const open: string[] = [];
    for (const { r, m, key } of classed("cron", "cron+staff")) {
      const wrong = await call("anon", m, r.pattern, { headers: { authorization: "Bearer wrong" } });
      if (!DENIED.includes(wrong.status)) open.push(`wrong bearer ${key} → ${wrong.status}`);
      for (const who of (ROUTE_ACCESS.get(key) === "cron" ? ["repA", "manager", "owner"] : ["repA"]) as Who[]) {
        const res = await call(who, m, r.pattern);
        if (!DENIED.includes(res.status)) open.push(`${who} ${key} → ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  });

  it("owner-only handlers answer 403 to a rep and to the sales manager; staff handlers answer 403 to a rep", async () => {
    const open: string[] = [];
    for (const { r, m, key } of classed("owner", "staff")) {
      for (const who of (ROUTE_ACCESS.get(key) === "owner" ? ["repA", "manager"] : ["repA"]) as Who[]) {
        const res = await call(who, m, blank(r).path, blank(r));
        if (res.status !== 403) open.push(`${who} ${key} → ${res.status}`);
      }
    }
    expect(open).toEqual([]);
  }, 120_000);

  it("the sales manager's scope fails closed: without the proxy's path header he is not an admin anywhere", async () => {
    expect((await call("manager", "GET", "/api/admin/dashboard")).status).toBe(200);
    expect((await call("manager", "GET", "/api/admin/dashboard", { noProxy: true })).status).toBe(403);
    expect((await call("manager", "GET", "/api/plans/team", { noProxy: true })).status).toBe(403);
  });

  it("the owner does read the test records (so the checks below are not vacuous)", async () => {
    const seen = new Set<string>();
    for (const path of ["/api/expenses", `/api/custody?repId=${id.repA}`, "/api/clinics/balances", "/api/library", "/api/requests", "/api/visits"]) {
      const res = await call("owner", "GET", path);
      expect(res.status, path).toBe(200);
      leaks(res.text).forEach(k => seen.add(k));
    }
    expect([...seen].sort()).toEqual(["custody", "expense", "text", "unpaid"]);
    const receipt = await call("owner", "GET", `/api/expenses/${made.expense}/receipts/${made.receipt}`, { pattern: "/api/expenses/[id]/receipts/[receiptId]", params: { id: made.expense, receiptId: made.receipt } });
    expect(receipt).toMatchObject({ status: 200, text: "ZZSECRET receipt" });
  });

  /** Every GET route that needs no id, called as `who`: none may carry a secret of rep A or of the company. */
  const sweepLists = async (who: Who, allowed: string[] = []) => {
    const found: string[] = [];
    for (const { r, key } of handlers.filter(x => x.m === "GET" && !x.r.params.length && ["staff", "cron+staff", "own", "user"].includes(ROUTE_ACCESS.get(x.key)!))) {
      for (const q of ["", `?repId=${id.repA}`, `?rep=${id.repA}&userId=${id.repA}&user_id=${id.repA}&q=ZZSECRET&doctorId=${made.doctor}&clinicId=${made.clinic}&id=${made.plan}&format=csv`]) {
        const res = await call(who, "GET", r.pattern + q, { pattern: r.pattern });
        const bad = leaks(res.text).filter(k => !allowed.includes(k));
        if (bad.length) found.push(`${who} ${key}${q ? " " + q.slice(0, 12) : ""} → ${bad.join(",")}`);
      }
    }
    return found;
  };

  it("the sales manager never receives salary, rep expenses, custody or clinic balances from any list route", async () => {
    // visits and plans are sales work: their notes (the «text» marker) are his to read
    expect(await sweepLists("manager", ["text"])).toEqual([]);
  }, 120_000);

  it("another rep never receives rep A's records from any list route", async () => {
    expect(await sweepLists("repB")).toEqual([]);
  }, 120_000);

  it("by id: rep A's expense, receipt, custody file, library file, request, plan and visit attachment are closed to rep B and (the owner-only ones) to the manager", async () => {
    const byId: Array<[Method, string, string, Record<string, string>, Who[]]> = [
      ["GET", "/api/expenses/[id]/receipts/[receiptId]", `/api/expenses/${made.expense}/receipts/${made.receipt}`, { id: made.expense, receiptId: made.receipt }, ["repB", "manager"]],
      ["PATCH", "/api/expenses/[id]", `/api/expenses/${made.expense}`, { id: made.expense }, ["repB", "manager"]],
      ["DELETE", "/api/expenses/[id]", `/api/expenses/${made.expense}`, { id: made.expense }, ["repB", "manager"]],
      ["GET", "/api/custody/files/[id]", `/api/custody/files/${made.move}`, { id: made.move }, ["repB", "manager"]],
      ["GET", "/api/library/[id]", `/api/library/${made.file}`, { id: made.file }, ["repB", "manager"]],
      ["GET", "/api/library/file/[src]/[id]", `/api/library/file/library/${made.file}`, { src: "library", id: made.file }, ["repB", "manager"]],
      ["GET", "/api/library/[id]", `/api/library/${made.ownerFile}`, { id: made.ownerFile }, ["repA", "manager"]],
      ["GET", "/api/library/file/[src]/[id]", `/api/library/file/library/${made.ownerFile}`, { src: "library", id: made.ownerFile }, ["repA", "manager"]],
      ["GET", "/api/requests/[id]", `/api/requests/${made.request}`, { id: made.request }, ["repB", "manager"]],
      ["GET", "/api/requests/[id]/activity", `/api/requests/${made.request}/activity`, { id: made.request }, ["repB", "manager"]],
      ["GET", "/api/plans/[id]", `/api/plans/${made.plan}`, { id: made.plan }, ["repB"]],
      ["PATCH", "/api/plans/[id]", `/api/plans/${made.plan}`, { id: made.plan }, ["repB"]],
      ["DELETE", "/api/plans/[id]", `/api/plans/${made.plan}`, { id: made.plan }, ["repB"]],
      ["GET", "/api/exports/plans", `/api/exports/plans?id=${made.plan}`, {}, ["repB"]],
      ["GET", "/api/visits/[id]/attachments/[attachmentId]", `/api/visits/${made.visit}/attachments/${made.attachment}`, { id: made.visit, attachmentId: made.attachment }, ["repB"]],
      ["PATCH", "/api/visits/[id]", `/api/visits/${made.visit}`, { id: made.visit }, ["repB"]],
      ["GET", "/api/doctors/[id]/account", `/api/doctors/${made.doctor}/account`, { id: made.doctor }, ["manager"]],
      ["GET", "/api/clinics/account", `/api/clinics/account?clinicId=${made.clinic}`, {}, ["manager"]],
      ["GET", "/api/admin/expenses/export", "/api/admin/expenses/export", {}, ["repB", "manager"]],
      ["PATCH", "/api/admin/users/[id]", `/api/admin/users/${id.repA}`, { id: id.repA! }, ["repB", "manager"]],
      ["PATCH", "/api/admin/reps/[id]", `/api/admin/reps/${id.repA}`, { id: id.repA! }, ["repB", "manager"]],
    ];
    const open: string[] = [];
    for (const [m, pattern, path, params, closedTo] of byId) for (const who of closedTo) {
      const res = await call(who, m, path, { pattern, params, body: { salary: 1, amount: 1, withdraw: true, submit: true } });
      // a write may also be refused as malformed (400) before ownership is looked at; a read never
      if (!(m === "GET" ? [403, 404] : [400, 403, 404, 409]).includes(res.status) || leaks(res.text).length) open.push(`${who} ${m} ${pattern} → ${res.status} ${leaks(res.text).join(",")}`);
    }
    expect(open).toEqual([]);
    // and nothing above changed the records
    const c = await openTxClient();
    expect((await c.query("SELECT salary::text s FROM users WHERE id=$1", [id.repA])).rows[0].s).toBe("987654.32");
    expect((await c.query("SELECT status::text s FROM plans WHERE id=$1", [made.plan])).rows[0].s).toBe("pending");
    expect((await c.query("SELECT count(*)::int n FROM expenses WHERE id=$1 AND amount=91357.46", [made.expense])).rows[0].n).toBe(1);
  });

  it("a rep asking for another rep's custody or expenses by query string still gets only his own", async () => {
    const custody = await call("repB", "GET", `/api/custody?repId=${id.repA}`, { pattern: "/api/custody" });
    expect(custody.status).toBe(200); expect(leaks(custody.text)).toEqual([]);
    const expenses = await call("repB", "GET", `/api/expenses?repId=${id.repA}`, { pattern: "/api/expenses" });
    expect(expenses.status).toBe(200); expect(leaks(expenses.text)).toEqual([]);
    const mine = await call("repA", "GET", "/api/expenses");
    expect(leaks(mine.text)).toContain("expense");
  });
});

/** The open transaction's connection, for read-backs. */
async function openTxClient() { return (await import("./helpers/rollback-db")).dbMock(); }
