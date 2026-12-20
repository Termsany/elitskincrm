import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_UP_LABEL, followUpState } from "@/lib/followup-state";

// 00:30 in Riyadh (UTC+3) is 21:30 UTC of the day before.
const MOMENTS = [
  { name: "the first day of a month", utc: "2026-11-30T21:30:00Z", riyadh: "2026-12-01", utcDay: "2026-11-30" },
  { name: "the first day of a year", utc: "2026-12-31T21:30:00Z", riyadh: "2027-01-01", utcDay: "2026-12-31" },
];

describe("a visit's follow-up is classified on the Riyadh day", () => {
  afterEach(() => vi.useRealTimers());
  for (const m of MOMENTS) it(`at 00:30 Riyadh on ${m.name}, yesterday's follow-up is «فائتة» and today's is still open`, () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(m.utc));
    // what the panel used before: the UTC day, still yesterday
    expect(new Date().toISOString().slice(0, 10)).toBe(m.utcDay);
    expect(followUpState(m.utcDay, false)).toBe("missed");
    expect(FOLLOW_UP_LABEL[followUpState(m.utcDay, false)]).toBe("فائتة");
    expect(followUpState(m.riyadh, false)).toBe("open");
    expect(followUpState(m.utcDay, true)).toBe("done");
    expect(followUpState(`${m.utcDay}T00:00:00.000Z`, null)).toBe("missed"); // a timestamp-shaped date reads the same
  });
  it("the admin visit panel uses it, not the UTC day", () => {
    const src = readFileSync("src/app/admin/visits/VisitPanel.tsx", "utf8");
    expect(src).toContain("followUpState(");
    expect(src).not.toMatch(/toISOString\(\)\.slice\(0, ?10\)/);
  });
});
