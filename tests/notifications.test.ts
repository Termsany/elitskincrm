import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));

import { buildFeed, type LiveItem } from "@/lib/notifications/feed";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

const raw = (id: string, kind: string, read = false, at = "2026-12-05T08:00:00Z") =>
  ({ id, kind, message: `m-${id}`, is_read: read, at, action_url: null, plan_id: null, task_id: null, entity_id: null });

describe("bell feed (pure)", () => {
  const plans: LiveItem = { key: "pendingPlans", icon: "plans", text: "خطط بانتظار الموافقة", href: "/plans", count: 2, tone: "red" };
  it("counts an event once: a row under a live card adds nothing to the counts or the badge", () => {
    const f = buildFeed([raw("a", "plan_pending"), raw("b", "plan_pending"), raw("c", "order_pending")], [plans], "admin");
    expect(f.live[0].rows.map(r => r.id)).toEqual(["a", "b"]);
    expect(f.action.map(r => r.id)).toEqual(["c"]);
    expect(f.counts.action).toBe(3); // 2 plans + 1 order
    expect(f.badge).toBe(3);
  });
  it("without the card (e.g. the plan was already decided) the row stands on its own", () => {
    expect(buildFeed([raw("a", "plan_pending")], [], "admin").action.map(r => r.id)).toEqual(["a"]);
  });
  it("updates keep read rows as history; read action rows move there too", () => {
    const f = buildFeed([raw("u1", "plan_approved"), raw("u2", "order_rejected", true), raw("a1", "order_pending", true)], [], "sales_rep");
    expect(f.updates.map(r => [r.id, r.read])).toEqual([["u1", false], ["u2", true], ["a1", true]]);
    expect(f.counts).toEqual({ action: 0, updates: 1 });
    expect(f.updates[1]).toMatchObject({ title: "رُفضت الطلبية", href: "/visits", icon: "samples" });
  });
  it("the badge counts only what is new since the bell was opened", () => {
    const seen = { at: "2026-12-05T09:00:00Z", live: { pendingPlans: 1 } };
    const f = buildFeed([raw("old", "order_pending", false, "2026-12-05T08:00:00Z"), raw("new", "order_pending", false, "2026-12-05T10:00:00Z")], [plans], "admin", seen);
    expect(f.badge).toBe(2); // one new row + one more plan than when last seen
  });
});

// Against a disposable test database only (tests/helpers/test-db.ts decides; never a shared or production one).
const LOCAL = TEST_DB.ok;
describe.skipIf(!LOCAL)(`notifications (test database)${dbSkipNote}`, async () => {
  const { pool, query } = await import("@/lib/db");
  const { notify } = await import("@/lib/notifications/notify");
  const { autoResolve, markAllRead, bellFeed } = await import("@/lib/notifications/feed");
  const route = await import("@/app/api/notifications/route");
  const M = "[t-notif]";
  const users: Record<"admin" | "manager" | "rep" | "inactive", string> = { admin: "", manager: "", rep: "", inactive: "" };
  const made = { visit: "", task: "", expense: "" };
  const rows = async (kind: string) => (await query<{ user_id: string; is_read: boolean; id: string; snoozed_until: string | null; pushed_at: string | null }>(
    "SELECT id, user_id::text user_id, is_read, snoozed_until, pushed_at FROM task_notifications WHERE kind=$1 AND message LIKE $2 ORDER BY created_at", [kind, `%${M}%`])).rows;
  const patch = (body: unknown) => route.PATCH(new Request("http://x/api/notifications", { method: "PATCH", body: JSON.stringify(body) }));

  beforeAll(async () => {
    const id = async (email: string) => (await query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email])).rows[0].id;
    users.admin = await id("admin@test.local"); users.manager = await id("manager@test.local"); users.rep = await id("rep1@test.local");
    await query("DELETE FROM users WHERE email='t-notif-inactive@test.local'");
    users.inactive = (await query<{ id: string }>("INSERT INTO users(name, email, password_hash, role, active) VALUES('موقوف', 't-notif-inactive@test.local', 'x', 'admin', false) RETURNING id")).rows[0].id;
    const doctor = (await query<{ id: string }>("SELECT id FROM doctors LIMIT 1")).rows[0].id, product = (await query<{ id: string }>("SELECT id FROM products LIMIT 1")).rows[0].id;
    made.visit = (await query<{ id: string }>("INSERT INTO visits(doctor_id, sales_rep_id, notes, status) VALUES($1,$2,$3,'completed') RETURNING id", [doctor, users.rep, `${M} visit notes`])).rows[0].id;
    const item = async (status: string) => (await query<{ id: string }>("INSERT INTO visit_items(visit_id, product_id, kind, quantity, approval_status) VALUES($1,$2,'order',1,$3) RETURNING id", [made.visit, product, status])).rows[0].id;
    (made as Record<string, string>).approvedItem = await item("approved");
    (made as Record<string, string>).pendingItem = await item("pending");
    made.task = (await query<{ id: string }>("INSERT INTO tasks(title, assigned_to, created_by, status) VALUES($1,$2,$3,'completed') RETURNING id", [M, users.rep, users.admin])).rows[0].id;
  });
  afterAll(async () => {
    await query("DELETE FROM task_notifications WHERE message LIKE $1", [`%${M}%`]);
    if (made.visit) await query("DELETE FROM visits WHERE id=$1", [made.visit]);
    if (made.task) await query("DELETE FROM tasks WHERE id=$1", [made.task]);
    await query("DELETE FROM users WHERE email='t-notif-inactive@test.local'");
    await pool.end();
  });

  it("notify() resolves groups to active users: «admins» is the owner only, «staff» adds the sales manager", async () => {
    await notify({ kind: "expense_pending", to: { group: "admins" }, message: `${M} expense` });
    expect((await rows("expense_pending")).map(r => r.user_id)).toEqual([users.admin]);
    await notify({ kind: "plan_comment", to: { group: "staff" }, message: `${M} staff` });
    expect((await rows("plan_comment")).map(r => r.user_id).sort()).toEqual([users.admin, users.manager].sort());
    expect((await notify({ kind: "comment", to: [users.inactive, users.rep, users.admin], except: users.admin, message: `${M} c` })).created).toBe(1);
    expect((await rows("comment")).map(r => r.user_id)).toEqual([users.rep]);
  });

  it("`once` skips a recipient who has not read the previous one; a daily kind refreshes in place", async () => {
    const e = { type: "visit", id: made.visit };
    expect((await notify({ kind: "visit_review", to: users.rep, entity: e, once: true, message: `${M} 1` })).created).toBe(1);
    expect((await notify({ kind: "visit_review", to: users.rep, entity: e, once: true, message: `${M} 2` })).created).toBe(0);
    const day = "2031-01-05";
    expect((await notify({ kind: "week_wrap", to: users.rep, day, message: `${M} a` })).created).toBe(1);
    expect((await notify({ kind: "week_wrap", to: users.rep, day, message: `${M} b` })).written).toBe(0);
    expect(await notify({ kind: "week_wrap", to: users.rep, day, message: `${M} c`, refresh: true })).toEqual({ written: 1, created: 0 });
    expect((await query("SELECT message FROM task_notifications WHERE kind='week_wrap' AND user_id=$1 AND notification_date=$2", [users.rep, day])).rows).toEqual([{ message: `${M} c` }]);
  });

  it("auto-resolve is bound to its kinds: the rep's order decision and task progress stay unread", async () => {
    const m = made as Record<string, string>;
    await notify({ kind: "order_approved", to: users.rep, orderItemId: m.approvedItem, message: `${M} decided` });
    await notify({ kind: "order_pending", to: users.admin, orderItemId: m.approvedItem, message: `${M} was pending` });
    await notify({ kind: "order_pending", to: users.admin, orderItemId: m.pendingItem, message: `${M} still pending` });
    await notify({ kind: "update", to: users.rep, taskId: made.task, message: `${M} progress` });
    await notify({ kind: "assigned", to: users.rep, taskId: made.task, message: `${M} assigned` });
    await autoResolve(users.rep); await autoResolve(users.admin);
    expect((await rows("order_approved"))[0].is_read).toBe(false);
    expect((await rows("update"))[0].is_read).toBe(false);
    expect((await rows("assigned"))[0].is_read).toBe(true); // the task is done
    expect((await rows("order_pending")).map(r => r.is_read)).toEqual([true, false]);
  });

  it("«تعليم الكل كمقروء» leaves rows that need the reader and snoozed rows alone", async () => {
    await notify({ kind: "plan_approved", to: users.rep, message: `${M} fyi` });
    await notify({ kind: "plan_needs_revision", to: users.rep, message: `${M} act` });
    await notify({ kind: "plan_change_approved", to: users.rep, message: `${M} snoozed` });
    const snoozed = (await rows("plan_change_approved"))[0].id;
    await query("UPDATE task_notifications SET snoozed_until=now() + interval '1 day' WHERE id=$1", [snoozed]);
    await markAllRead(users.rep);
    expect((await rows("plan_approved"))[0].is_read).toBe(true);
    expect((await rows("plan_needs_revision"))[0].is_read).toBe(false);
    expect((await rows("plan_change_approved"))[0].is_read).toBe(false);
  });

  it("snoozing hides a row until 08:00 and sends it to the phone again then", async () => {
    mocks.session.mockResolvedValue({ id: users.rep, role: "sales_rep", name: "rep" });
    const id = (await rows("plan_needs_revision"))[0].id;
    await query("UPDATE task_notifications SET pushed_at=now() WHERE id=$1", [id]);
    expect((await patch({ snooze: id, days: 1 })).status).toBe(200);
    const r = (await rows("plan_needs_revision"))[0];
    expect(r.pushed_at).toBeNull();
    expect(new Date(r.snoozed_until!).getTime()).toBeGreaterThan(Date.now());
    const feed = await (await route.GET()).json();
    expect([...feed.action, ...feed.updates].some((x: { id: string }) => x.id === id)).toBe(false);
    expect((await patch({ snooze: "not-a-uuid" })).status).toBe(400);
  });

  it("the sales manager's bell has no expenses, password resets or HR, even when they are waiting", async () => {
    const cat = (await query<{ id: string }>("SELECT id FROM expense_categories LIMIT 1")).rows[0]?.id;
    if (cat) made.expense = (await query<{ id: string }>("INSERT INTO expenses(rep_id, category_id, expense_date, amount, description) VALUES($1,$2,CURRENT_DATE,10,$3) RETURNING id", [users.rep, cat, M])).rows[0].id;
    const owner = await bellFeed({ id: users.admin, role: "admin", manager: false });
    const manager = await bellFeed({ id: users.manager, role: "admin", manager: true });
    if (cat) expect(owner.live.map(x => x.key)).toContain("pendingExpenses");
    expect(manager.live.map(x => x.key)).not.toContain("pendingExpenses");
    expect(manager.live.map(x => x.key)).not.toContain("passwordResets");
    expect([...manager.action, ...manager.updates].map(x => x.kind)).not.toContain("expense_pending");
    if (made.expense) await query("DELETE FROM expenses WHERE id=$1", [made.expense]);
  });
});
