import { describe, expect, it } from "vitest";
import { groupsFor, MANAGER_HIDDEN_GROUPS } from "@/lib/admin-pending";

const all = ["hr", "plans", "changes", "signs", "samples", "expenses", "doctors", "service", "tasks", "followups"].map(key => ({ key, count: 1 }));

describe("the decisions queue per viewer (groupsFor)", () => {
  it("the owner gets every group", () => {
    expect(groupsFor(all, false)).toEqual(all);
  });
  it("the sales manager never gets rep expenses, signatures or HR; keeps the sales work", () => {
    const keys = groupsFor(all, true).map(g => g.key);
    expect(keys).toEqual(["plans", "changes", "samples", "doctors", "service", "tasks", "followups"]);
    expect(MANAGER_HIDDEN_GROUPS).toEqual(expect.arrayContaining(["expenses", "signs", "hr"]));
  });
});
