import { describe, expect, it } from "vitest";
import { clinicLines } from "@/lib/clinic-line";

describe("clinic status in one line", () => {
  it("shows only the ordering rhythm, never money", () => {
    expect(clinicLines({ overdue: 4865, oldest: 5, status: "stopped", days_since: 60 }).map(l => [l.tone, l.text])).toEqual([["warn", "توقفت العيادة عن الطلب منذ 60 يوم"]]);
  });
  it("says when a reorder is due, or when the last order was", () => {
    expect(clinicLines({ due: true, days_since: 31 })[0].text).toBe("حان موعد طلب العيادة");
    expect(clinicLines({ unpaid: 1000, days_since: 4, top: ["A", "B", "C"] }).map(l => l.text)).toEqual(["آخر طلب للعيادة منذ 4 يوم · A، B"]);
    expect(clinicLines({})).toEqual([]);
  });
});
