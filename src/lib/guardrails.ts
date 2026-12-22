import type { AuthenticatedUser, Dish } from "@/lib/types";
import { HttpError } from "@/lib/http";

function allergenTerms(value: string): Set<string> {
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["nut", "nuts"].includes(normalized)) {
    return new Set(["peanut", "tree_nut"]);
  }
  if (["tree_nuts", "tree_nut"].includes(normalized)) {
    return new Set(["tree_nut"]);
  }
  if (["peanuts", "groundnut", "groundnuts"].includes(normalized)) {
    return new Set(["peanut"]);
  }
  if (["milk", "dairy"].includes(normalized)) {
    return new Set(["dairy"]);
  }
  const aliases: Record<string, string> = {
    peanuts: "peanut",
    eggs: "egg",
    groundnut: "peanut",
    groundnuts: "peanut",
    tree_nuts: "tree_nut",
    soya: "soy",
    milk: "dairy",
  };
  return new Set([aliases[normalized] ?? normalized]);
}

export function isDishAllowed(dish: Dish, user: Pick<AuthenticatedUser, "diet" | "allergens">): boolean {
  return isDietAllowed(dish, user.diet) && !hasAllergenConflict(dish.allergens, user.allergens);
}

export function isDietAllowed(dish: Dish, diet: AuthenticatedUser["diet"]): boolean {
  if (diet === "veg" && dish.vegType !== "veg") {
    return false;
  }
  if (diet === "eggetarian" && dish.vegType === "nonveg") {
    return false;
  }
  if (diet === "jain" && (!dish.jainFriendly || dish.vegType !== "veg")) {
    return false;
  }
  return true;
}

export function hasAllergenConflict(dishAllergens: string[], userAllergens: string[]): boolean {
  const dishTerms = new Set(dishAllergens.flatMap((allergen) => [...allergenTerms(allergen)]));
  return userAllergens.some((allergen) =>
    [...allergenTerms(allergen)].some((term) => dishTerms.has(term)),
  );
}

export function assertDishAllowed(
  dish: Dish,
  user: Pick<AuthenticatedUser, "diet" | "allergens">,
): void {
  if (!isDishAllowed(dish, user)) {
    throw new HttpError(409, "This dish conflicts with the user's diet or allergen profile.");
  }
}

export function cartFingerprint(
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>,
): string {
  return items
    .map((item) => `${item.dishId}:${item.quantity}:${item.unitPrice}`)
    .sort()
    .join("|");
}
