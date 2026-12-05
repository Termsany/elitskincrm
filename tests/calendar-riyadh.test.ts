import {describe,it,expect} from "vitest";
import {riyadhDateTime,shiftCalendarEvent} from "../src/lib/calendar-riyadh";

describe("Riyadh calendar independent of device timezone",()=>{
 it("turns a Riyadh wall-clock time into UTC",()=>{
  expect(riyadhDateTime("2026-10-27","09:00")).toBe("2026-10-27T06:00:00.000Z");
 });
 it("keeps the event wall-clock time and duration on reschedule",()=>{
  expect(shiftCalendarEvent("2026-10-26T22:30:00Z","2026-10-26T23:30:00Z","2026-11-03")).toEqual({starts_at:"2026-11-02T22:30:00.000Z",ends_at:"2026-11-02T23:30:00.000Z"});
 });
});
