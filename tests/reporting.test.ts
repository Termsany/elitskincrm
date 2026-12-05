import { describe, expect, it } from "vitest";
import { reportDefinition } from "@/lib/reporting";

describe("reporting", () => {
  it("defines export columns and source rows for each report", () => {
    const definition = reportDefinition("samples");
    expect(definition.source).toBe("samples");
    expect(definition.columns.map(column => column.key)).toContain("doctor_name");
    expect(definition.columns.map(column => column.key)).toContain("quantity");
    expect(reportDefinition("products").columns.map(column => column.key)).toContain("interested");
  });
});
