import { expect, it } from "vitest";
import { checkOutcome, matchSuggestions, validCuisineFilter, meetsDeliveryRequest } from "../../scripts/eval-scoring";

it("allows broad discovery but rejects malformed explicit cuisine filters", () => {
  expect(validCuisineFilter({ query: "rice" })).toBe(true);
  expect(validCuisineFilter({ cuisines: ["Chinese"] })).toBe(true);
  expect(validCuisineFilter({ cuisines: [] })).toBe(false);
  expect(validCuisineFilter({ cuisines: ["invalid"] })).toBe(false);
});

it("matches every distinct displayed ID, even when multiple tools return a dish", () => {
  const a = { id: "a", orderability: { allowed: true } };
  const blocked = { id: "a", orderability: { allowed: false } };
  expect(matchSuggestions([a, a], [a, a])).toEqual({ dishes: [a], verified: true });
  expect(matchSuggestions([a, { id: "b" }], [a, a]).verified).toBe(false);
  expect(matchSuggestions([a], [blocked, a]).verified).toBe(false);
  expect(matchSuggestions([a], [{ id: "a" }]).verified).toBe(false);
});

it("never credits a deferred check or hides a failure behind it", () => {
  expect(checkOutcome([], ["checkout"])).toBe("untested");
  expect(checkOutcome(["diet"], ["checkout"])).toBe("failed");
  expect(checkOutcome([], [])).toBe("passed");
});

it("checks spice and ETA on every displayed option including the boundary", () => {
  const ok = { spiceLevel: 3, etaMinutes: 30 };
  expect(meetsDeliveryRequest([ok], 3, 30)).toBe(true);
  expect(meetsDeliveryRequest([ok, { ...ok, spiceLevel: 2 }], 3, 30)).toBe(false);
  expect(meetsDeliveryRequest([{ ...ok, etaMinutes: 31 }], 3, 30)).toBe(false);
  expect(meetsDeliveryRequest([], 3, 30)).toBe(false);
});
