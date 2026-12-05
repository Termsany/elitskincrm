import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: {} }));
import { morningText, type Morning } from "@/lib/morning-summary";

describe("morning summary text", () => {
  it("lists only what is non-zero", () => {
    const m: Morning = { date: "2026-11-08", yesterday: "2026-11-07", visits: { total: 7, reps: [{ name: "A", n: 7 }], idle: ["B"] }, pending: 3, onLeave: [], followupsToday: 0, salesYesterday: 0 };
    expect(morningText(m)).toBe("☀️ أمس 7 زيارة · 1 بلا زيارات · 3 بانتظار قرارك");
  });
});
