import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

/** A cookie of an ended session used to bounce between / and /login for ever. */
describe("an ended session reaches the sign-in page", () => {
  const go = (path: string, cookie?: string) => proxy(new NextRequest(`http://crm${path}`, { headers: cookie ? { cookie: `elite_session=${cookie}` } : {} }));
  it("/login opens with a stale cookie; other pages still need one", () => {
    expect(go("/login", "stale").headers.get("location")).toBeNull();
    expect(go("/login").headers.get("location")).toBeNull();
    expect(go("/visits").headers.get("location")).toBe("http://crm/login");
  });
});
