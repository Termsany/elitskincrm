import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { priority, type PDoctor } from "@/lib/doctor-priority";

/**
 * The sales manager never sees clinic balances. The rep's plan tab ranks doctors with a reason line that can say
 * «اسأل عن السداد أولًا» when the clinic is overdue; for the manager the ranking is fed balances with the money zeroed.
 */
const d: PDoctor = { classification: "B", gap_days: 30, days_since: 10, next_follow_up: null, in_plan_next: null, paused: false, hot_product: null, city: "Al Khobar" };
const T = "2026-11-08";

describe("the reason line and clinic payment", () => {
  it("an overdue clinic adds the payment line; with the money zeroed only the order date is left", () => {
    expect(priority(d, { overdue: 4200, due: true, last_order: "2026-09-01" }, T).reason).toContain("السداد");
    const hidden = priority(d, { overdue: 0, due: true, last_order: "2026-09-01" }, T).reason;
    expect(hidden).toContain("حان موعد طلب العيادة");
    expect(hidden).not.toContain("السداد");
  });
  it("the rep page feeds zeroed balances to anyone but the owner", () => {
    const src = readFileSync("src/app/admin/reps/[id]/page.tsx", "utf8");
    expect(src).toMatch(/const noPayment = owner \? undefined : \(await clinicBalances\(today, id\)[^\n]*unpaid: 0, overdue: 0/);
    expect(src).toContain("repWeek(id, weekStartOf(today), today, { balances: noPayment })");
    expect(src).not.toMatch(/repWeek\(id, weekStartOf\(today\), today\)/);
  });
});
