import { expect, it } from "vitest";
import { createDishMatcher } from "./commerce";
import dishes from "../../dishes.json";

it("separates equivalents, alternatives and unrelated menu rows", () => {
  const upma = createDishMatcher({ query: "uppittu", equivalentNames: ["upma"] });
  expect(dishes.some(d => d.name === "Rava Upma" && upma(d.name).exactMatch)).toBe(true);
  const match = createDishMatcher({ query: "uttapam", equivalentNames: ["uthappam"], similarDishes: ["Masala Dosa", "Idli Sambar"] });
  expect(match("Onion Uthappam").exactMatch).toBe(true);
  expect(match("Masala Dosa (Regular)")).toEqual({ exactMatch: false, preference: 1 });
  expect(match("Idli Sambar").preference).toBe(2);
  expect(match("Chettinad Chicken").preference).toBe(-1);
  expect(createDishMatcher({ query: "appam" })("Uthappam").exactMatch).toBe(false);
});
