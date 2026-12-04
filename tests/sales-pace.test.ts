import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { sendPaceNudge } from "@/lib/sales-pace-watch";
import { isWork, lastWorkDay, paceBehind } from "@/lib/sales-pace";

describe("sales pace nudge", () => {
  it("is a function (smoke)", () => expect(typeof sendPaceNudge).toBe("function"));
});

describe("working days (Sun–Thu)", () => {
  it("treats Friday and Saturday as off", () => {
    expect(isWork("2026-12-04")).toBe(false); // Friday
    expect(isWork("2026-12-05")).toBe(false); // Saturday
    expect(isWork("2026-12-06")).toBe(true);  // Sunday
  });
  it("finds the last working day before a date", () => {
    expect(lastWorkDay("2026-12-06")).toBe("2026-12-03"); // Sunday → Thursday
    expect(lastWorkDay("2026-12-07")).toBe("2026-12-06"); // Monday → Sunday
    expect(lastWorkDay("2026-12-05")).toBe("2026-12-03"); // Saturday → Thursday
  });
});

describe("behind target", () => {
  it("needs a target, a projection under 85% and three working days", () => {
    expect(paceBehind({ target: 1000, pct: 80, days_passed: 3 })).toBe(true);
    expect(paceBehind({ target: 1000, pct: 80, days_passed: 2 })).toBe(false);
    expect(paceBehind({ target: 1000, pct: 85, days_passed: 10 })).toBe(false);
    expect(paceBehind({ target: 0, pct: null, days_passed: 10 })).toBe(false);
  });
});
