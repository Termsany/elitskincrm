import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { accuracy, gaps, summary } from "@/lib/forecast-core";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("«التوقعات»: the formulas", () => {
  const frozen = [{ clinic_id: "a", clinic: "A", forecast: 500 }, { clinic_id: "b", clinic: "B", forecast: 300 }, { clinic_id: "c", clinic: "C", forecast: 200 }];
  it("the gap per clinic is forecast − actual; a clinic without a forecast is counted apart, not as a forecast of zero", () => {
    const g = gaps(frozen, new Map([["a", 200], ["b", 350], ["z", 90]]));
    expect(g.rows.map(r => [r.clinic, r.gap])).toEqual([["A", 300], ["C", 200], ["B", -50]]);
    expect(g.unforecast).toBe(90);
  });
  it("actual ÷ forecast, the net gap, and the top gaps' share (it may pass 100% when others made up part of it)", () => {
    const g = gaps(frozen, new Map([["a", 200], ["b", 350]]));
    expect(summary(1000, 550, g.rows)).toEqual({ forecast_pct: 55, gap: 450, top_gap: 500, priority_pct: 111, over: 50 });
    expect(summary(0, 100, [])).toMatchObject({ forecast_pct: null, priority_pct: null });
  });
  it("WAPE and bias after the close; no result when nothing was sold", () => {
    const g = gaps(frozen, new Map([["a", 200], ["b", 350]]));
    expect(accuracy(g.rows)).toEqual({ wape: 100, bias: 81.8 });   // Σ|gap| 550 ÷ 550 · Σgap 450 ÷ 550
    expect(accuracy(gaps(frozen, new Map()).rows)).toBeNull();
  });
});

describe.skipIf(!TEST_DB.ok)("«التوقعات» against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>; const id: Record<string, string> = {};
  const TODAY = "2027-03-10", MONTH = "2027-03";
  const owner = () => ({ id: id.owner, role: "admin", product_ids: [] as string[] });
  const manager = () => ({ ...owner(), manager: true });
  const rep = () => ({ id: id.rep, role: "sales_rep", product_ids: [id.product] });
  beforeAll(async () => {
    c = await openTx();
    const user = async (k: string, role: string) => { id[k] = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES($1,$2,'x',$3,true) RETURNING id", [`Fc ${k}`, `fc-${k}@test.local`, role])).rows[0].id; };
    await user("owner", "admin"); await user("rep", "sales_rep");
    id.product = (await c.query("INSERT INTO products(name, rep_id, active) VALUES('FCPRODUCT',$1,true) RETURNING id", [id.rep])).rows[0].id;
    id.clinic = (await c.query("INSERT INTO clinics(name, daftra_client_id) VALUES('Fc Clinic', 920001) RETURNING id")).rows[0].id;
    const { createOpp, setStage } = await import("@/lib/opportunities");
    const base = { clinic_id: id.clinic, product_id: id.product, rep_id: id.rep, next_step: "متابعة الطلب" };
    id.o1 = await createOpp(owner(), { ...base, quantity: 10, unit_price: 100, expected_date: "2027-03-20" }, TODAY);   // qualify → 10%
    id.o2 = await createOpp(owner(), { ...base, quantity: 10, unit_price: 200, expected_date: "2027-03-25" }, TODAY);
    await setStage(owner(), id.o2, { stage: "negotiate" });                                                              // 60%
    await createOpp(owner(), { ...base, quantity: 5, unit_price: 100, expected_date: "2027-04-05" }, TODAY);             // another month
  });
  afterAll(async () => { await closeTx(); });

  it("the running estimate counts each open opportunity of the month once, times its stage's chance", async () => {
    const { forecast } = await import("@/lib/forecast");
    const f = await forecast(owner(), MONTH, TODAY);
    const mine = f.counted.filter(o => o.id === id.o1 || o.id === id.o2);
    expect(mine.map(o => o.open_value).sort((a, b) => a - b)).toEqual([1000, 2000]);
    const r = await forecast(rep(), MONTH, TODAY);
    expect(r.estimate).toMatchObject({ open: 3000, counted: 2, base: r.estimate.actual + 100 + 1200 });
    expect(r.approved).toBeNull(); expect(r.versions).toEqual([]); expect(r.against).toBeNull();
  });
  it("only the owner approves; the approved figure stays when an opportunity or a chance changes later (AC-16)", async () => {
    const { forecast, freezeForecast } = await import("@/lib/forecast");
    const { saveProbs, setStage, DEFAULT_PROBS } = await import("@/lib/opportunities");
    await expect(freezeForecast(manager(), MONTH, TODAY, "")).rejects.toMatchObject({ status: 403 });
    await expect(freezeForecast(rep(), MONTH, TODAY, "")).rejects.toMatchObject({ status: 403 });
    await expect(freezeForecast(owner(), "2027-02", TODAY, "")).rejects.toThrow("انتهى");
    const before = (await forecast(owner(), MONTH, TODAY)).estimate.base;
    const { base } = await freezeForecast(owner(), MONTH, TODAY, "");
    expect(base).toBe(before);
    await setStage(owner(), id.o1, { stage: "confirmed", order_ref: "PO-1" });
    await saveProbs(owner(), { ...DEFAULT_PROBS, negotiate: { low: 10, base: 20, high: 30 } });
    const after = await forecast(owner(), MONTH, TODAY);
    expect(after.estimate.base).not.toBe(before);
    expect(after.approved!.base).toBe(before);
    expect(after.against!.gap).toBe(Math.round(before - after.estimate.actual));
    // the sales manager reads it; a second version needs a reason and keeps the first
    expect((await forecast(manager(), MONTH, TODAY)).approved!.base).toBe(before);
    await expect(freezeForecast(owner(), MONTH, TODAY, "")).rejects.toThrow("سبب");
    await freezeForecast(owner(), MONTH, TODAY, "تحديث بعد تأكيد طلب");
    const v = (await forecast(owner(), MONTH, TODAY)).versions;
    expect(v.length).toBe(2); expect(v[1].base).toBe(before);
  });
});
