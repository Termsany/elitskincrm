import { describe, it, expect, vi } from "vitest";
const client = { query: vi.fn(async (_sql: string, _p?: unknown[]) => ({ rows: [], rowCount: 0 })), release: vi.fn() };
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn(async () => client) } }));
vi.mock("@/lib/target-planning", () => ({ setAnnual: vi.fn(), setOverride: vi.fn(), adminTargetView: vi.fn() }));
vi.mock("@/lib/forecast", () => ({ adminView: vi.fn() }));
import { priceTarget, arabicError, setProductTarget } from "@/lib/sales-admin";
import { query } from "@/lib/db";
import { setAnnual } from "@/lib/target-planning";

describe("product targets", () => {
  const prices = new Map([["a", 400], ["b", 250]]);
  it("money → units (floor) and units → money", () => {
    const r = priceTarget([{ product_id: "a", mode: "amount", value: 50000 }, { product_id: "b", mode: "units", value: 30 }], prices);
    expect(r[0]).toMatchObject({ quantity: 125, amount: 50000 });
    expect(r[1]).toMatchObject({ quantity: 30, amount: 7500 });
  });
  it("ignores empty lines and needs a price", () => {
    expect(priceTarget([{ product_id: "a", mode: "units", value: 0 }], prices)).toHaveLength(0);
    expect(() => priceTarget([{ product_id: "x", mode: "units", value: 2 }], prices)).toThrow("حدد سعر المنتج");
  });
  it("translates locking errors", () => {
    expect(arabicError(new Error("Distribution already submitted; annual target locked"))).toContain("اعتمده أو ارفضه");
  });
});

describe("setProductTarget", () => {
  const body = { rep_id: "r1", period: "2026", lines: [{ product_id: "a", mode: "amount" as const, value: 1000 }] };
  it("writes the product lines in one transaction and keeps the old ones when the target is rejected", async () => {
    vi.mocked(query).mockResolvedValue({ rows: [{ id: "a", unit_price: 100 }] } as never);
    vi.mocked(setAnnual).mockRejectedValueOnce(new Error("Distribution already submitted; annual target locked"));
    client.query.mockClear();
    await expect(setProductTarget("admin", body)).rejects.toThrow("annual target locked");
    const sql = client.query.mock.calls.map(c => String(c[0]));
    expect(sql[0]).toBe("BEGIN"); expect(sql).toContain("ROLLBACK"); expect(sql).not.toContain("COMMIT");
    expect(client.release).toHaveBeenCalled();
  });
  it("commits once the target is saved", async () => {
    vi.mocked(setAnnual).mockResolvedValueOnce({} as never);
    client.query.mockClear();
    await expect(setProductTarget("admin", body)).resolves.toMatchObject({ total: 1000 });
    const sql = client.query.mock.calls.map(c => String(c[0]));
    expect(sql[0]).toBe("BEGIN"); expect(sql.at(-1)).toBe("COMMIT");
    expect(sql.some(q => q.startsWith("DELETE FROM rep_target_products"))).toBe(true);
    expect(sql.some(q => q.startsWith("INSERT INTO rep_target_products"))).toBe(true);
  });
});
