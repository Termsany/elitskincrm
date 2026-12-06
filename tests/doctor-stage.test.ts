import { describe, expect, it } from "vitest";
import { CONVERT_DAYS, isHot, moveOf, nextAction, stageAt, type PairFacts, type Reaction } from "@/lib/doctor-stage-core";

const T = "2026-12-06";
const pair = (p: Array<[string, Reaction]> = [], samples: string[] = [], buys: string[] = []): PairFacts => ({ pres: p.map(([day, reaction]) => ({ day, reaction })), samples, buys });

describe("stageAt", () => {
  it("walks the funnel from nothing to a regular buyer", () => {
    expect(stageAt(pair(), T)).toBe("none");
    expect(stageAt(pair([["2026-11-01", "neutral"]]), T)).toBe("presented");
    expect(stageAt(pair([["2026-11-01", "neutral"], ["2026-11-20", "interested"]]), T)).toBe("interested");
    expect(stageAt(pair([["2026-11-01", "interested"]], ["2026-11-02"]), T)).toBe("trial");
    expect(stageAt(pair([], [], ["2026-11-10"]), T)).toBe("ordering");
    expect(stageAt(pair([], [], ["2026-10-10", "2026-11-10"]), T)).toBe("regular");
  });

  it("counts months, not purchases, for regular", () => {
    expect(stageAt(pair([], [], ["2026-11-03", "2026-11-25"]), T)).toBe("ordering");
  });

  it("uses the latest reaction for interested", () => {
    expect(stageAt(pair([["2026-10-01", "interested"], ["2026-11-01", "neutral"]]), T)).toBe("presented");
  });

  it("forgets purchases older than 180 days", () => {
    expect(stageAt(pair([["2025-12-01", "neutral"]], [], ["2026-01-05", "2026-02-05"]), T)).toBe("presented");
  });

  it("refuses after two not-interested presentations in a row, over a sample but never over a purchase", () => {
    const no: Array<[string, Reaction]> = [["2026-09-01", "interested"], ["2026-10-01", "not_interested"], ["2026-11-01", "not_interested"]];
    expect(stageAt(pair(no, ["2026-09-01"]), T)).toBe("refused");
    expect(stageAt(pair(no, [], ["2026-11-15"]), T)).toBe("ordering");
    expect(stageAt(pair([["2026-10-01", "not_interested"], ["2026-11-01", "neutral"]]), T)).toBe("presented");
    expect(stageAt(pair([["2026-11-01", "not_interested"]]), T)).toBe("presented");
  });

  it("ignores everything after the day asked about", () => {
    const x = pair([["2026-10-01", "interested"]], ["2026-11-20"], ["2026-12-01"]);
    expect(stageAt(x, "2026-10-31")).toBe("interested");
    expect(stageAt(x, "2026-11-30")).toBe("trial");
    expect(stageAt(x, T)).toBe("ordering");
  });
});

describe("moveOf", () => {
  it("counts a higher rank as up", () => {
    expect(moveOf("none", "presented")).toBe("up");
    expect(moveOf("trial", "ordering")).toBe("up");
    expect(moveOf("refused", "presented")).toBe("up");
  });
  it("counts a customer falling back, or any move to refused, as down", () => {
    expect(moveOf("regular", "ordering")).toBe("down");
    expect(moveOf("ordering", "trial")).toBe("down");
    expect(moveOf("interested", "refused")).toBe("down");
    expect(moveOf("none", "refused")).toBe("down");
  });
  it("leaves other changes and no change uncounted", () => {
    expect(moveOf("interested", "presented")).toBeNull();
    expect(moveOf("trial", "trial")).toBeNull();
    expect(moveOf("refused", "refused")).toBeNull();
  });
});

describe("nextAction", () => {
  it("asks for a sample when interested without one", () => {
    expect(nextAction(pair([["2026-11-20", "interested"]]), T)).toEqual({ action: "sample", since: "2026-11-20" });
  });
  it("follows the order once the sample window has passed with no order", () => {
    const due = "2026-10-01", fresh = "2026-11-20";
    expect(nextAction(pair([], [due]), T)?.action).toBe("follow_order");
    expect(nextAction(pair([], [fresh]), T)).toBeNull();
    expect(nextAction(pair([], [due], ["2026-11-01"]), T)).toBeNull();
    // the threshold is the sample window itself
    expect(CONVERT_DAYS).toBe(30);
    expect(nextAction(pair([], ["2026-11-06"]), T)).toBeNull();
    expect(nextAction(pair([], ["2026-11-05"]), T)?.action).toBe("follow_order");
  });
  it("presents again after a neutral reaction", () => {
    expect(nextAction(pair([["2026-11-01", "neutral"]]), T)?.action).toBe("represent");
    expect(nextAction(pair([["2026-11-01", "not_interested"]]), T)).toBeNull();
  });
  it("drops leads older than 180 days", () => {
    expect(nextAction(pair([["2026-03-01", "interested"]]), T)).toBeNull();
    expect(nextAction(pair([], ["2026-03-01"]), T)).toBeNull();
  });
});

describe("isHot («مهتمون لم يشتروا»)", () => {
  it("needs a recent interested latest reaction and no current purchase", () => {
    expect(isHot(pair([["2026-11-01", "interested"]]), T)).toBe(true);
    expect(isHot(pair([["2026-11-01", "interested"]], ["2026-11-01"]), T)).toBe(true);
    expect(isHot(pair([["2026-11-01", "interested"]], [], ["2026-11-20"]), T)).toBe(false);
    expect(isHot(pair([["2026-08-01", "interested"]]), T)).toBe(false);
    expect(isHot(pair([["2026-10-01", "interested"], ["2026-11-01", "neutral"]]), T)).toBe(false);
  });
});
