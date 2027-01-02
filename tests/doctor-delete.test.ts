import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB, dbSkipNote } from "./helpers/test-db";
import { query } from "@/lib/db";
import { deleteDoctor, deletePreview } from "@/lib/doctor-delete";

describe.skipIf(!TEST_DB.ok)(`«مسح الطبيب»${dbSkipNote}`, () => {
  const today = "2031-03-05";
  let owner = "", rep = "", seen = "", fresh = "";
  const status = async (id: string) => (await query<{ status: string }>("SELECT status FROM doctors WHERE id=$1", [id])).rows[0]?.status ?? null;
  beforeAll(async () => {
    await openTx();
    owner = (await query<{ id: string }>("SELECT id::text id FROM users WHERE role='admin' AND active LIMIT 1")).rows[0].id;
    rep = (await query<{ id: string }>("SELECT id::text id FROM users WHERE role='sales_rep' AND active AND NOT house LIMIT 1")).rows[0].id;
    [seen, fresh] = (await query<{ id: string }>("INSERT INTO doctors(name, clinic_name) VALUES('طبيب للمسح أول','عيادة اختبار المسح'),('طبيب للمسح ثاني','عيادة اختبار المسح') RETURNING id::text id")).rows.map(r => r.id);
    await query("INSERT INTO visits(doctor_id, sales_rep_id, visited_at, notes, status) VALUES($1,$2,'2031-03-02 10:00+03','ملاحظات زيارة كافية للاختبار','completed')", [seen, rep]);
    const plan = (await query<{ id: string }>("INSERT INTO plans(user_id, period, period_start, period_end, status) VALUES($1,'weekly','2031-03-02','2031-03-08','approved') RETURNING id::text id", [rep])).rows[0].id;
    await query("INSERT INTO plan_items(plan_id, doctor_id, planned_date) VALUES($1,$2,'2031-03-02'),($1,$2,'2031-03-06')", [plan, seen]);
    await query("INSERT INTO focus_doctors(doctor_id) VALUES($1),($2)", [seen, fresh]);
  });
  afterAll(closeTx);

  it("archives a doctor with history: his visits stay, the days to come and the focus list let him go", async () => {
    expect(await deletePreview(seen, today)).toEqual({ mode: "archive", visits: 1, upcoming: 1, focus: true });
    expect(await deleteDoctor(seen, owner, today)).toEqual({ mode: "archive", upcoming: 1 });
    expect(await status(seen)).toBe("inactive");
    expect((await query("SELECT 1 FROM visits WHERE doctor_id=$1", [seen])).rows).toHaveLength(1);
    expect((await query<{ d: string }>("SELECT planned_date::text d FROM plan_items WHERE doctor_id=$1", [seen])).rows).toEqual([{ d: "2031-03-02" }]);
    expect((await query("SELECT 1 FROM focus_doctors WHERE doctor_id=$1", [seen])).rows).toHaveLength(0);
    await expect(deleteDoctor(seen, owner, today)).rejects.toThrow("ممسوح");
  });

  it("deletes for good a doctor with nothing, and keeps his card in the audit log", async () => {
    expect((await deletePreview(fresh, today))?.mode).toBe("delete");
    expect((await deleteDoctor(fresh, owner, today)).mode).toBe("delete");
    expect(await status(fresh)).toBeNull();
    const log = (await query<{ action: string; details: string }>("SELECT action, details FROM audit_logs WHERE entity='doctor' AND entity_id=$1", [fresh])).rows;
    expect(log).toHaveLength(1); expect(log[0].action).toBe("delete"); expect(JSON.stringify(log[0].details)).toContain("طبيب للمسح ثاني");
  });
});
