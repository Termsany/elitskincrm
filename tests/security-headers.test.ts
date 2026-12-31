import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain JavaScript config, no type declarations
import config from "../next.config.mjs";
import { htmlServeHeaders } from "@/lib/product-html";

type Rule = { source: string; headers: Array<{ key: string; value: string }> };
/** Headers next.config.mjs puts on a path (a later rule wins, and all of them win over what a route sets itself). */
async function headersFor(path: string) {
  const out = new Map<string, string>();
  for (const r of await (config as unknown as { headers: () => Promise<Rule[]> }).headers()) {
    const re = new RegExp(`^${r.source.replace(/\/:path\*$/, "(?:/.*)?")}$`);
    if (re.test(path)) for (const h of r.headers) out.set(h.key.toLowerCase(), h.value);
  }
  return out;
}

describe("security headers", () => {
  it("every page and API answer carries them, and data can only be sent to this app", async () => {
    for (const p of ["/", "/login", "/admin/reps", "/api/visits", "/api/products/catalog"]) {
      const h = await headersFor(p);
      for (const k of ["strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"]) expect(h.has(k), `${p} ${k}`).toBe(true);
      expect(h.get("content-security-policy"), p).toMatch(/connect-src 'self' data: blob:/);
    }
  });
  it("an HTML brochure keeps its own sandbox policy: the general one must not replace it", async () => {
    const h = await headersFor("/api/products/brochures/00000000-0000-4000-8000-000000000001");
    expect(h.has("content-security-policy")).toBe(false);
    expect(h.get("x-content-type-options")).toBe("nosniff");
    expect(htmlServeHeaders("b.html")["content-security-policy"]).toMatch(/^sandbox allow-scripts/);
  });
});
