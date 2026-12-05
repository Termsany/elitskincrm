import { describe, expect, it } from "vitest";
import { dashboardMobileLinks } from "../src/lib/dashboard-workspace";

describe("dashboard workspace", () => {
  it("returns touch-first mobile navigation for each role", () => {
    expect(dashboardMobileLinks("sales_rep").map((item) => item.href)).toEqual([
      "/", "/doctors", "/visits/new", "/plans", "#more",
    ]);
    expect(dashboardMobileLinks("admin").map((item) => item.href)).toEqual([
      "/admin", "/visits", "/admin/reps", "/admin/reports", "#more",
    ]);
  });
});
