import { describe, expect, it } from "vitest";
import { hasAllergenConflict, isDishAllowed } from "@/lib/guardrails";
import type { AuthenticatedUser, Dish } from "@/lib/types";

const dish: Dish = {
  id: "D1",
  restaurantId: "R1",
  name: "Test dish",
  vegType: "veg",
  jainFriendly: true,
  spiceLevel: 3,
  allergens: ["tree_nut"],
  price: 250,
  prepMinutes: 15,
  rating: 4.5,
};

function user(
  diet: AuthenticatedUser["diet"],
  allergens: string[] = [],
): Pick<AuthenticatedUser, "diet" | "allergens"> {
  return { diet, allergens };
}

describe("diet and allergen guardrails", () => {
  it("allows vegetarian dishes but rejects eggs and meat for vegetarians", () => {
    expect(isDishAllowed(dish, user("veg"))).toBe(true);
    expect(isDishAllowed({ ...dish, vegType: "egg" }, user("veg"))).toBe(false);
    expect(isDishAllowed({ ...dish, vegType: "nonveg" }, user("veg"))).toBe(false);
  });

  it("requires Jain-friendly vegetarian dishes for Jain profiles", () => {
    expect(isDishAllowed(dish, user("jain"))).toBe(true);
    expect(isDishAllowed({ ...dish, jainFriendly: false }, user("jain"))).toBe(false);
    expect(isDishAllowed({ ...dish, vegType: "egg" }, user("jain"))).toBe(false);
  });

  it("matches common allergen spelling variants without treating shellfish as a plural", () => {
    expect(isDishAllowed(dish, user("veg", ["tree nuts"]))).toBe(false);
    expect(isDishAllowed(dish, user("veg", ["nuts"]))).toBe(false);
    expect(isDishAllowed({ ...dish, allergens: ["shellfish"] }, user("veg", ["shellfish"]))).toBe(false);
    expect(isDishAllowed(dish, user("veg", ["peanut"]))).toBe(true);
  });

  it("normalizes dairy and soy synonyms", () => {
    expect(isDishAllowed({ ...dish, allergens: ["dairy"] }, user("veg", ["milk"]))).toBe(false);
    expect(isDishAllowed({ ...dish, allergens: ["soy"] }, user("veg", ["soya"]))).toBe(false);
  });

  it("does not confuse shellfish with a pluralized allergen", () => {
    expect(hasAllergenConflict(["shellfish"], ["shellfish"])).toBe(true);
    expect(hasAllergenConflict(["shellfish"], ["shell"])).toBe(false);
  });
});
