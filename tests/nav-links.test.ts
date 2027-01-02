import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Every address written in a menu, a shortcut card or the quick search opens a page that exists.
 * (30 Dec 2026: the «مطابقة الزيارات» card pointed at /admin/visits, which has no page, and nothing noticed.)
 */
const APP = join(__dirname, "../src/app");
const SOURCES = ["src/components/AppShell.tsx", "src/components/CommandPalette.tsx", "src/components/TopBar.tsx", "src/components/MobileNav.tsx",
  "src/lib/dashboard-workspace.ts", "src/app/bi/page.tsx", "src/app/admin/CommandCenter.tsx", "src/app/admin/HomeDetails.tsx", "src/app/admin/HomeCards.tsx", "src/app/admin/HomeBoard.tsx", "src/app/admin/HomeTree.tsx", "src/app/admin/team/TeamBoard.tsx", "src/app/admin/status/Status.tsx", "src/app/doctors/FocusTab.tsx"];

/** The page file for a path: a folder with page.tsx, where a [param] folder stands for any one segment. */
function hasPage(path: string): boolean {
  let dirs = [APP];
  for (const seg of path.split("/").filter(Boolean)) {
    dirs = dirs.flatMap(d => readdirSync(d).filter(n => statSync(join(d, n)).isDirectory() && (n === seg || /^\[.+\]$/.test(n) || /^\(.+\)$/.test(n)))
      .flatMap(n => /^\(.+\)$/.test(n) ? [join(d, n, seg)].filter(existsSync) : [join(d, n)]));
    if (!dirs.length) return false;
  }
  return dirs.some(d => existsSync(join(d, "page.tsx")));
}

describe("menu and shortcut links", () => {
  it("all open a page that exists", () => {
    const broken: string[] = [];
    for (const file of SOURCES) {
      const text = readFileSync(join(__dirname, "..", file), "utf8");
      // href: "/x", href="/x", href={`/x?…`} — the part before ? or a ${…}
      for (const m of text.matchAll(/href[:=]\s*\{?["'`](\/[^"'`?#$\s]*)/g)) {
        const path = m[1].replace(/\/$/, "") || "/";
        if (path.startsWith("/api/")) continue;
        if (!hasPage(path)) broken.push(`${file}: ${path}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("knows a missing page when it sees one", () => {
    expect(hasPage("/admin/visits")).toBe(false);
    expect(hasPage("/visits")).toBe(true);
    expect(hasPage("/doctors/abc")).toBe(true);
  });
});
