import { describe, expect, it } from "vitest";
import { needsNextStep, nextStepError, NEXT_STEP } from "@/lib/visit-outcome";
import { visitSchema } from "@/lib/validation";

describe("a visit result that promises something needs the next step and its date", () => {
  it("interested, quote, samples, trial and follow-up owe a next step; the other results do not", () => {
    for (const o of ["interested", "quote", "samples", "trial", "followup"]) expect(needsNextStep(o)).toBe(true);
    for (const o of ["price", "competitor", "no", "later", "absent", "", null, undefined, "toString"]) expect(needsNextStep(o)).toBe(false);
    expect(Object.keys(NEXT_STEP).length).toBe(5);
  });
  it("names what is missing: the date first, then the step", () => {
    expect(nextStepError("quote", "", "")).toContain("موعد");
    expect(nextStepError("quote", "2027-01-10", "  ")).toContain("المطلوب");
    expect(nextStepError("quote", "2027-01-10", "إرسال عرض السعر")).toBeNull();
    expect(nextStepError("no", "", "")).toBeNull();
    expect(nextStepError(undefined, "", "")).toBeNull();   // an older app build, or a visit queued offline before this rule
  });
  it("the API accepts a visit without a result and refuses an unknown one", () => {
    const base = { doctorId: "8b1f0c0e-1111-4111-8111-111111111111", notes: "ملاحظة كافية عن الزيارة", status: "completed" };
    expect(visitSchema.safeParse(base).success).toBe(true);
    expect(visitSchema.safeParse({ ...base, outcome: "quote" }).success).toBe(true);
    expect(visitSchema.safeParse({ ...base, outcome: "whatever" }).success).toBe(false);
  });
});
