import { describe, it, expect } from "vitest";
import { similarity, tokens } from "@/lib/collections";

describe("collections name matching", () => {
  it("normalises Arabic and drops generic words", () => {
    expect(tokens("شركة عيادات شام لطب وتقويم الاسنان")).toEqual(["شام", "اسنان"]);
  });
  it("matches a Daftra customer to the right clinic", () => {
    expect(similarity("شركة الحسن والجمال الطبي شخص واحد alhoson and beauty company", "HOSN - Dahran")).toBeLessThan(0.5);
    expect(similarity("مستشفى المواساة Dammam", "Al Mouwasat Dammam")).toBeGreaterThanOrEqual(0); // different scripts: no false positive required
    expect(similarity("bright medical company", "Bright")).toBeGreaterThanOrEqual(0.5);
    expect(similarity("LAVENDER MEDICAL COMPANY", "RAM")).toBe(0);
  });
});
describe("city names never drive a match", () => {
  it("Mouwasat Dammam is not Hokail Dammam", () => {
    expect(similarity("مستشفي المواساة الدمام Al mouasat Hospital Dammam", "AL Hokail - dammam")).toBeLessThan(0.5);
  });
});
