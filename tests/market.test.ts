import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { shareOf } from "@/lib/market";

vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());

describe("«حجم السوق»: when a share is shown", () => {
  const m = { comparable: true, product_ids: ["p"], value_sar: 1000 };
  it("only for a comparable estimate linked to a product", () => {
    expect(shareOf(m, 250)).toEqual({ share: 25, why: null });
    expect(shareOf({ ...m, comparable: false }, 250).share).toBeNull();
    expect(shareOf({ ...m, product_ids: [] }, 250).share).toBeNull();
    expect(shareOf(m, null).share).toBeNull();
  });
  it("never above the market: company sales larger than the estimate is flagged instead", () => {
    expect(shareOf(m, 1200)).toMatchObject({ share: null, why: expect.stringContaining("أكبر من حجم السوق") });
  });
});

describe.skipIf(!TEST_DB.ok)("«حجم السوق» against PostgreSQL", () => {
  let c: Awaited<ReturnType<typeof openTx>>; let owner = "", product = "";
  const TODAY = "2027-02-01";
  const body = () => ({ category: "سوق اختبار", year: 2026, value_sar: 1000000, source_name: "Test Source", source_url: "https://example.com/r", read_on: "2027-01-15" });
  beforeAll(async () => {
    c = await openTx();
    owner = (await c.query("INSERT INTO users(name,email,password_hash,role,active) VALUES('Mk','mk@test.local','x','admin',true) RETURNING id")).rows[0].id;
    product = (await c.query("INSERT INTO products(name, active) VALUES('MKPRODUCT',true) RETURNING id")).rows[0].id;
  });
  afterAll(async () => { await closeTx(); });

  it("the first estimates are in, each with its source and reading day, none marked comparable", async () => {
    const { marketSizes } = await import("@/lib/market");
    const rows = await marketSizes(TODAY);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    expect(rows.every(r => r.source_name && r.read_on && r.value_sar > 0)).toBe(true);
    expect(rows.filter(r => r.read_on === "2026-12-24").every(r => !r.comparable && r.share === null && r.source_url.startsWith("https://"))).toBe(true);
  });
  it("an estimate needs a source and a product before its scope is marked comparable; a repeat is refused; changes are logged", async () => {
    const { marketSizes, saveMarketSize } = await import("@/lib/market");
    await expect(saveMarketSize(owner, { ...body(), source_name: "" }, TODAY)).rejects.toThrow("المصدر");
    await expect(saveMarketSize(owner, { ...body(), source_url: "http://x" }, TODAY)).rejects.toThrow("https");
    await expect(saveMarketSize(owner, { ...body(), comparable: true }, TODAY)).rejects.toThrow("اربط");
    const id = await saveMarketSize(owner, body(), TODAY);
    await expect(saveMarketSize(owner, body(), TODAY)).rejects.toMatchObject({ status: 409 });
    await saveMarketSize(owner, { ...body(), id, comparable: true, product_ids: [product] }, TODAY);
    const row = (await marketSizes(TODAY)).find(r => r.id === id)!;
    expect(row).toMatchObject({ comparable: true, product_ids: [product], share: null, why: "لا توجد مبيعات مسجلة لهذه السنة", stale: false });
    expect((await marketSizes("2028-03-01")).find(r => r.id === id)!.stale).toBe(true);
    await saveMarketSize(owner, { ...body(), id, active: false }, TODAY);
    expect((await marketSizes(TODAY)).find(r => r.id === id)!.active).toBe(false);
    expect(Number((await c.query("SELECT count(*) n FROM audit_logs WHERE entity='market_size' AND entity_id=$1", [id])).rows[0].n)).toBe(3);
  });
});
