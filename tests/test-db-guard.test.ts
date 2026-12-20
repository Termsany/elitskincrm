import { describe, expect, it } from "vitest";
import { isolatedDb, stripRealDb } from "./helpers/test-db";

describe("the guard that keeps database tests off real databases", () => {
  it("accepts only local, test-named databases", () => {
    for (const ok of ["postgresql://u:p@/crm2?host=/var/run/postgresql", "postgresql://u@/crm_s4?host=/var/run/postgresql&port=5433",
      "postgresql://postgres:postgres@localhost:5432/crm_ci", "postgres://postgres:postgres@127.0.0.1:5432/elite_test"])
      expect(isolatedDb(ok), ok).toMatchObject({ ok: true });
  });
  it("refuses a missing URL, a remote host, a production-looking name and a non-PostgreSQL URL", () => {
    expect(isolatedDb("")).toMatchObject({ ok: false, reason: "DATABASE_URL is not set" });
    for (const bad of ["postgresql://u:p@db.internal:5432/crm_ci", "postgresql://u:p@10.0.0.5/crm2", "postgresql://u:p@localhost:5432/elite_crm",
      "postgresql://u:p@/crm?host=/var/run/postgresql", "postgresql://u:p@/crm_ci?host=db.example.com", "postgresql://u:p@localhost/crm_ci?host=db.example.com",
      "mysql://u:p@localhost/crm_ci", "not a url"])
      expect(isolatedDb(bad).ok, bad).toBe(false);
  });
  it("before any test file loads, a real database address is removed from the environment; a test one is kept", () => {
    const prod: Record<string, string | undefined> = { DATABASE_URL: "postgresql://elite_crm:secret@db.internal:5432/elite_crm", PGHOST: "db.internal", PGPASSWORD: "secret", OTHER: "kept" };
    expect(stripRealDb(prod)).toMatch(/not the local socket or loopback/);
    expect(prod).toEqual({ OTHER: "kept" });
    const onlyPg: Record<string, string | undefined> = { PGHOST: "db.internal", PGDATABASE: "elite_crm" };
    expect(stripRealDb(onlyPg)).toBe("DATABASE_URL is not set");
    expect(onlyPg).toEqual({});
    const ci: Record<string, string | undefined> = { DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/crm_ci" };
    expect(stripRealDb(ci)).toBeNull();
    expect(ci.DATABASE_URL).toBeDefined();
    expect(stripRealDb({})).toBeNull();
  });
  it("the guard is wired into vitest", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("vitest.config.ts", "utf8")).toContain("./tests/helpers/setup-db-guard.ts");
  });
});
