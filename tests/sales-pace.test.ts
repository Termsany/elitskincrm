import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), pool: { connect: vi.fn() } }));
import { sendPaceNudge } from "@/lib/sales-pace-watch";

describe("sales pace nudge", () => {
  it("is a function (smoke)", () => expect(typeof sendPaceNudge).toBe("function"));
});
