import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/targets", () => ({ annualByRep: async () => new Map() }));
vi.mock("@/lib/db", () => ({
  query: async (sql: string) => {
    if (sql.includes("FROM users u WHERE u.role='sales_rep'")) return { rows: ["خالد", "سارة", "فهد"].map((name, i) => ({ id: `r${i}`, name, salary: 0, hire_date: null, has_product: true })) };
    if (sql.includes("count(DISTINCT i.client_id)")) return { rows: [{ n: 31, value: 1000 }] };
    if (sql.includes("nocls")) return { rows: [{ nocls: 1, noclinic: 2 }] };
    if (sql.includes("last_login_at IS NULL")) return { rows: [] };
    return { rows: [{ n: 0, names: [] }] };
  },
}));

import { dataGaps } from "@/lib/data-gaps";
import { counted, REPS } from "@/lib/fmt";

describe("missing-data list on the home", () => {
  it("keeps salary, hire date (HR) and Daftra lines from the sales manager", async () => {
    const keys = (await dataGaps("me", 2026, { manager: true })).map(g => g.key);
    expect(keys).not.toContain("salary");
    expect(keys).not.toContain("hire");
    expect(keys).not.toContain("daftra");
    expect(keys).toContain("targets");
  });
  it("shows them to the owner, with Arabic counted nouns", async () => {
    const gaps = await dataGaps("me", 2026);
    expect(gaps.map(g => g.key)).toEqual(expect.arrayContaining(["salary", "hire", "daftra"]));
    expect(gaps.find(g => g.key === "salary")?.title).toBe("3 مناديب دون راتب");
    expect(gaps.find(g => g.key === "daftra")?.title).toBe("31 عميلًا في دفترة دون عيادة");
    expect(gaps.find(g => g.key === "class")?.title).toBe("طبيب واحد دون فئة");
    expect(gaps.find(g => g.key === "clinic")?.title).toBe("طبيبان دون عيادة");
  });
  it("counts reps the Arabic way", () => {
    expect([1, 2, 3, 10, 11].map(n => counted(n, REPS))).toEqual(["مندوب واحد", "مندوبان", "3 مناديب", "10 مناديب", "11 مندوبًا"]);
  });
});
