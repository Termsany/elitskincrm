import { describe, expect, it } from "vitest";
import { taskReminderDateWindow } from "@/lib/plan-reminders";

describe("plan reminders", () => {
  it("calculates task reminder dates at Riyadh midnight rather than UTC midnight", () => {
    expect(taskReminderDateWindow(new Date("2026-10-24T20:59:00.000Z"))).toEqual({ today: "2026-10-24", tomorrow: "2026-10-25" });
    expect(taskReminderDateWindow(new Date("2026-10-24T21:00:00.000Z"))).toEqual({ today: "2026-10-25", tomorrow: "2026-10-26" });
  });
});
