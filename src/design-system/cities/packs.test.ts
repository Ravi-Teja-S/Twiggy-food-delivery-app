import { describe, expect, it } from "vitest";
import { getCityPack } from "./packs";

describe("getCityPack", () => {
  it.each([
    ["Bengaluru", "bengaluru"],
    ["Mumbai", "mumbai"],
    ["Delhi", "delhi"],
    ["Pune", "pune"],
    ["Hyderabad", "hyderabad"],
    ["Chennai", "chennai"],
  ])("resolves %s to its City Pack", (cityName, cityId) => {
    expect(getCityPack(cityName)?.id).toBe(cityId);
  });

  it("matches city names without case or surrounding whitespace", () => {
    expect(getCityPack("  MUMBAI ")?.id).toBe("mumbai");
  });

  it("uses the neutral fallback for an unknown city", () => {
    expect(getCityPack("Kolkata")).toBeNull();
    expect(getCityPack(null)).toBeNull();
  });
});
