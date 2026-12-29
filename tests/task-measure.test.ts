import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
import { addDays } from "@/lib/fmt";
import { riyadhToday } from "@/lib/riyadh-day";
import { goalTitle, measuredStatus, pace, share, workDaysBetween } from "@/lib/task-measure-core";
import { taskToWorkItem } from "@/lib/work-items";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe("the rules", () => {
  // 2026-12-06 is a Sunday
  const g = { target: 10, from: "2026-12-06", due: "2026-12-17" };
  it("counts Sunday to Thursday as work days", () => {
    expect(workDaysBetween("2026-12-06", "2026-12-17")).toBe(10);
    expect(workDaysBetween("2026-12-11", "2026-12-12")).toBe(0);
    expect(workDaysBetween("2026-12-13", "2026-12-12")).toBe(0);
  });
  it("is behind only against finished work days", () => {
    expect(pace(g, 0, "2026-12-06")).toBe("on_track");
    expect(pace(g, 0, "2026-12-07")).toBe("behind");
    expect(pace(g, 5, "2026-12-13")).toBe("on_track");
    expect(pace(g, 4, "2026-12-13")).toBe("behind");
    expect(pace(g, 0, "2026-12-05")).toBe("not_started");
    expect(pace(g, 9, "2026-12-18")).toBe("missed");
    expect(pace(g, 10, "2026-12-18")).toBe("achieved");
  });
  it("a goal over a weekend alone is never behind", () => expect(pace({ target: 2, from: "2026-12-11", due: "2026-12-12" }, 0, "2026-12-12")).toBe("on_track"));
  it("the state follows the count; the last day is still open", () => {
    expect([measuredStatus(g, 0, "2026-12-17"), measuredStatus(g, 3, "2026-12-17"), measuredStatus(g, 3, "2026-12-18"), measuredStatus(g, 12, "2026-12-18")]).toEqual(["pending", "in_progress", "failed", "completed"]);
    expect([share(0, 10), share(199, 200), share(12, 10)]).toEqual([0, 99, 100]);
  });
  it("writes its own title", () => {
    expect(goalTitle({ metric: "doctors", target: 20, cls: "A" })).toBe("أطباء مختلفون من الفئة A — الهدف 20");
    expect(goalTitle({ metric: "product", target: 5, product: "منتج" })).toBe("زيارات عُرض فيها منتج (منتج) — الهدف 5");
  });
  it("the work list shows the count instead of the state", () => {
    const row = { id: "t", title: "x", status: "in_progress", priority: "medium", due_date: null, assignee_names: null, creator_name: null, updated_at: new Date(0), metric_target: 20 };
    expect(taskToWorkItem({ ...row, measured: 7 }, "sales_rep").status_label).toBe("7 من 20");
    expect(taskToWorkItem({ ...row, measured: 0 }, "sales_rep").status_label).toBe("0 من 20");
    expect(taskToWorkItem({ ...row, progress: 35 }, "admin").status_label).toBe("تُقاس تلقائيًا · 35%");
  });
});

describe.skipIf(!TEST_DB.ok)(`tasks counted from visits${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"), lib: typeof import("@/lib/task-measure"), admin = ""; const reps: string[] = [], docs: string[] = [], made: string[] = [], prods: string[] = [];
  const today = riyadhToday();
  const q = async <T = { id: string }>(s: string, v: unknown[] = []) => (await db.query(s, v)).rows as T[];
  const asAdmin = () => mocks.session.mockResolvedValue({ id: admin, role: "admin", name: "المالك", product_ids: [] });
  const asRep = (i = 0) => mocks.session.mockResolvedValue({ id: reps[i], role: "sales_rep", name: "مندوب", product_ids: [prods[0]] });
  const post = async (b: Record<string, unknown>) => { const { POST } = await import("@/app/api/tasks/route"); const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) })); const j = await r.json(); if (j.id) made.push(j.id); return { status: r.status, ...j } as { status: number; id: string; error?: string }; };
  const patch = async (id: string, b: unknown) => { const { PATCH } = await import("@/app/api/tasks/[id]/route"); return (await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(b) }), { params: Promise.resolve({ id }) })).status; };
  const goal = (o: Record<string, unknown> = {}) => ({ assigned_ids: [reps[0]], metric: "visits", metric_target: 2, due_date: addDays(today, 5), ...o });
  const visit = async (doc: number, o: { rep?: number; status?: string; day?: string } = {}) => (await q("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,$3::timestamptz,'ملاحظة اختبار المهام المقيسة',$4) RETURNING id", [docs[doc], reps[o.rep ?? 0], `${o.day ?? today}T10:00:00+03:00`, o.status ?? "completed"]))[0].id;
  const count = async (id: string, rep = 0) => (await lib.measuredCounts([id])).get(id)?.[reps[rep]];
  const state = async (id: string) => (await q<{ status: string; progress: number; mine: string; note: string }>("SELECT t.status::text status, t.progress, a.status::text mine, a.failure_note note FROM tasks t JOIN task_assignees a ON a.task_id=t.id AND a.user_id=$2 WHERE t.id=$1", [id, reps[0]]))[0];
  const notes = async (id: string, kind: string) => (await q<{ n: number }>("SELECT count(*)::int n FROM task_notifications WHERE task_id=$1 AND kind=$2", [id, kind]))[0].n;
  const clear = () => db.query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [docs]);

  beforeAll(async () => {
    db = await import("@/lib/db"); lib = await import("@/lib/task-measure");
    admin = (await q("SELECT id FROM users WHERE email='admin@test.local'"))[0].id;
    // reps of its own, so visits other test files write for the seeded reps cannot change the counts
    for (const i of [0, 1]) reps.push((await q("INSERT INTO users(name, email, password_hash, role) VALUES($1,$2,'x','sales_rep') RETURNING id", [`مندوب القياس ${i}`, `measure${i}-${Date.now()}@test.local`]))[0].id);
    for (const c of ["A", "A", "B", "C"]) docs.push((await q("INSERT INTO doctors(name, clinic_name, status, classification) VALUES($2,'عيادة القياس','active',$1) RETURNING id", [c, `طبيب القياس ${docs.length}`]))[0].id);
    prods.push((await q("INSERT INTO products(name, rep_id) VALUES($1,$2) RETURNING id", [`منتج القياس ${Date.now()}`, reps[0]]))[0].id);
  });
  afterAll(async () => {
    await db.query("DELETE FROM tasks WHERE id = ANY($1::uuid[]) OR recurrence_parent_id = ANY($1::uuid[]) OR assigned_to = ANY($2::uuid[])", [made, reps]);
    await clear();
    await db.query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM products WHERE id = ANY($1::uuid[])", [prods]);
    await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [reps]);
  });

  it("refuses an incomplete or impossible goal, and a rep who creates one", async () => {
    asAdmin();
    for (const o of [{ metric: "sales" }, { metric_target: 0 }, { metric_target: 1.5 }, { metric_target: 1001 }, { due_date: "" }, { due_date: addDays(today, -1) }, { due_date: "2026-02-31" }, { metric_from: addDays(today, 6) }, { metric_class: "D" }, { metric: "product" }, { metric: "doctors", doctor_id: docs[0] }, { assigned_ids: [admin] }])
      expect((await post(goal(o))).status, JSON.stringify(o)).toBe(400);
    const p = await post(goal({ metric: "product", metric_product_id: prods[0], assigned_ids: reps }));
    expect(p.status).toBe(400); expect(p.error).toContain("مندوب القياس 1");
    asRep(); expect((await post(goal())).status).toBe(403);
  });

  it("counts done visits of the period only, by class and by doctor", async () => {
    asAdmin();
    await visit(0); await visit(1, { day: addDays(today, -1) }); await visit(2, { status: "cancelled" }); await visit(3, { day: addDays(today, -9) }); await visit(0, { rep: 1 });
    const from = addDays(today, -2);
    const ids = await Promise.all([{ metric: "visits" }, { metric: "visits", metric_class: "A" }, { metric: "visits", metric_class: "B" }, { metric: "visits", doctor_id: docs[1] }].map(o => post(goal({ metric_from: from, metric_target: 9, ...o }))));
    expect(await Promise.all(ids.map(x => count(x.id)))).toEqual([2, 2, 0, 1]);
    await clear();
  });

  it("different doctors once each; new doctors only when never seen before the period", async () => {
    asAdmin(); const from = addDays(today, -2);
    await visit(0, { day: from }); await visit(0); await visit(1); await visit(1, { day: addDays(today, -30) }); await visit(2, { day: addDays(today, -30), rep: 1 }); await visit(2);
    const [d, n] = await Promise.all(["doctors", "new_doctors"].map(metric => post(goal({ metric, metric_from: from, metric_target: 9 }))));
    expect([await count(d.id), await count(n.id)]).toEqual([3, 2]);
    await clear();
  });

  it("counts visits where the product was presented", async () => {
    asAdmin(); const v = await visit(0); await visit(1);
    await db.query("INSERT INTO visit_presented_products(visit_id, product_id) VALUES($1,$2)", [v, prods[0]]);
    const t = await post(goal({ metric: "product", metric_product_id: prods[0] }));
    expect(t.status).toBe(201); expect(await count(t.id)).toBe(1);
    await clear();
  });

  it("completes by itself, tells the owner and the rep once, and reopens when a visit is cancelled", async () => {
    asAdmin(); const t = await post(goal());
    expect(await state(t.id)).toMatchObject({ status: "pending", progress: 0, mine: "pending" });
    await visit(0); await lib.syncMeasuredTasks({ repId: reps[0] });
    expect(await state(t.id)).toMatchObject({ status: "in_progress", progress: 50, mine: "in_progress" });
    const second = await visit(1);
    await Promise.all([lib.syncMeasuredTasks({ repId: reps[0] }), lib.syncMeasuredTasks({ repId: reps[0] })]);
    expect(await state(t.id)).toMatchObject({ status: "completed", progress: 100, mine: "completed" });
    expect(await notes(t.id, "completed")).toBe(2);
    await db.query("UPDATE visits SET status='cancelled' WHERE id=$1", [second]); await lib.syncMeasuredTasks({ repId: reps[0] });
    expect(await state(t.id)).toMatchObject({ status: "in_progress", progress: 50, mine: "in_progress" });
    await clear();
  });

  it("the visit routes recount by themselves", async () => {
    asAdmin(); const t = await post(goal({ metric_target: 1 }));
    asRep(); const { POST } = await import("@/app/api/visits/route");
    const r = await POST(new Request("http://x/api/visits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doctorId: docs[0], notes: "زيارة اختبار المهمة المقيسة", status: "completed", outcome: "no", presentedProducts: [{ productId: prods[0], reaction: "neutral" }], sampleItems: [], orderItems: [] }) }));
    const v = await r.json(); expect(r.status, JSON.stringify(v)).toBe(201);
    await vi.waitFor(async () => expect((await state(t.id)).status).toBe("completed"));
    asAdmin(); const { DELETE } = await import("@/app/api/visits/[id]/route");
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: v.id }) })).status).toBe(200);
    await vi.waitFor(async () => expect((await state(t.id)).status).toBe("pending"));
    await clear();
  });

  it("nobody sets its state by hand, and an ordinary task still works as before", async () => {
    asAdmin(); const t = await post(goal()), plain = await post({ title: "مهمة عادية للاختبار", assigned_ids: [reps[0]] });
    expect(await patch(t.id, { status: "completed" })).toBe(409); expect(await patch(t.id, { due_date: addDays(today, 9) })).toBe(409);
    expect(await patch(t.id, { priority: "high" })).toBe(200);
    asRep(); expect(await patch(t.id, { status: "completed" })).toBe(409); expect(await patch(plain.id, { status: "completed" })).toBe(200);
    expect(await state(plain.id)).toMatchObject({ status: "completed", progress: 100 });
    await lib.syncMeasuredTasks(); expect(await state(plain.id)).toMatchObject({ status: "completed" });
  });

  it("closes the day after the period with what was done, and a visit sent late still counts", async () => {
    asAdmin(); const t = await post(goal({ due_date: today })); await visit(0);
    await lib.syncMeasuredTasks({ taskId: t.id }, today); expect((await state(t.id)).mine).toBe("in_progress");
    await lib.syncMeasuredTasks({ taskId: t.id }, addDays(today, 1));
    expect(await state(t.id)).toMatchObject({ status: "failed", progress: 50, mine: "failed", note: "انتهت المدة: 1 من 2" }); expect(await notes(t.id, "failed")).toBe(2);
    await visit(1);
    await lib.syncMeasuredTasks({ taskId: t.id }, addDays(today, 20)); expect((await state(t.id)).mine).toBe("failed");
    await lib.syncMeasuredTasks({ taskId: t.id }, addDays(today, 3)); expect(await state(t.id)).toMatchObject({ status: "completed", note: "" });
    await clear();
  });

  it("a repeating goal opens its next period once, and deleting that stops it", async () => {
    asAdmin(); const t = await post(goal({ due_date: addDays(today, 1), repeat_interval: "weekly", metric_class: "A" })), after = addDays(today, 2);
    await lib.syncMeasuredTasks({ taskId: t.id }, today);
    const kids = () => q<{ id: string; from: string; due: string; cls: string; repeat_interval: string }>("SELECT id::text id, metric_from::text \"from\", due_date::text due, metric_class cls, repeat_interval FROM tasks WHERE recurrence_parent_id=$1", [t.id]);
    expect(await kids()).toHaveLength(0);
    await lib.syncMeasuredTasks({ taskId: t.id }, after); await lib.syncMeasuredTasks({ taskId: t.id }, after);
    const [k, ...more] = await kids(); expect(more).toHaveLength(0);
    expect(k).toMatchObject({ from: after, due: addDays(after, 6), cls: "A", repeat_interval: "weekly" });
    await db.query("DELETE FROM tasks WHERE id=$1", [k.id]); await lib.syncMeasuredTasks({ taskId: t.id }, after);
    expect(await kids()).toHaveLength(0);
  });

  it("a rep sees his own count, the owner everyone's; each has the whole target", async () => {
    asAdmin(); await visit(0); await visit(1, { rep: 1 }); await visit(2, { rep: 1 });
    const t = await post(goal({ assigned_ids: reps })); const { GET } = await import("@/app/api/tasks/route");
    const see = async () => ((await (await GET(new Request("http://x/api/tasks?q="))).json()).tasks as Array<{ id: string; counts: Record<string, number>; progress: number }>).find(x => x.id === t.id)!;
    expect(await see()).toMatchObject({ counts: { [reps[0]]: 1, [reps[1]]: 2 }, progress: 75 });
    asRep(); const mine = await see(); expect(mine.counts).toEqual({ [reps[0]]: 1 }); expect(mine.progress).toBe(50);
    await clear();
  });

  it("reminds a rep who is behind on Sundays only, once a day", async () => {
    asAdmin(); let sun = addDays(today, 1); while (new Date(`${sun}T00:00:00Z`).getUTCDay() !== 0) sun = addDays(sun, 1);
    const t = await post(goal({ metric_from: addDays(sun, -7), due_date: addDays(sun, 4), metric_target: 10 }));
    await lib.remindBehind(addDays(sun, 1)); expect(await notes(t.id, "goal_behind")).toBe(0);
    await lib.remindBehind(sun); await lib.remindBehind(sun); expect(await notes(t.id, "goal_behind")).toBe(1);
  });
});
