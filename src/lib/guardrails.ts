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
    cashew: "tree_nut",
    cashews: "tree_nut",
    almond: "tree_nut",
    almonds: "tree_nut",
    walnut: "tree_nut",
    walnuts: "tree_nut",
    pistachio: "tree_nut",
    pistachios: "tree_nut",
    wheat: "gluten", 
    prawn: "shellfish",
    prawns: "shellfish", 
    shrimp: "shellfish",
    crab: "shellfish",
    lobster: "shellfish",
  };
  return new Set([aliases[normalized] ?? normalized]);
}

export function isDishAllowed(dish: Dish, user: Pick<AuthenticatedUser, "diet" | "allergens">): boolean {
  return evaluateDishOrderability(dish, user).allowed;
}

export type OrderabilityReasonCode = "DIET_CONFLICT" | "ALLERGEN_CONFLICT";

export type OrderabilityDecision = {
  allowed: boolean;
  reasons: Array<{ code: OrderabilityReasonCode; message: string }>;
};

export function evaluateDishOrderability(
  dish: Dish,
  user: Pick<AuthenticatedUser, "diet" | "allergens">,
): OrderabilityDecision {
  const reasons: OrderabilityDecision["reasons"] = [];
  if (!isDietAllowed(dish, user.diet)) {
    reasons.push({
      code: "DIET_CONFLICT",
      message: "This dish does not match your saved diet.",
    });
  }
  if (hasAllergenConflict(dish.allergens, user.allergens)) {
    reasons.push({
      code: "ALLERGEN_CONFLICT",
      message: "This dish contains an allergen in your saved profile.",
    });
  }
  return { allowed: reasons.length === 0, reasons };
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
  const decision = evaluateDishOrderability(dish, user);
  if (!decision.allowed) {
    throw new HttpError(409, decision.reasons.map((reason) => reason.message).join(" "));
  }
}

export function assertDeliveryConfirmed(user: AuthenticatedUser, confirmed: boolean) {
  // The hackathon's city-only profiles have no street address or map pin.
  const cityOnly = !user.address && user.latitude == null && user.longitude == null;
  if (!cityOnly && (user.latitude == null || user.longitude == null)) {
    throw new HttpError(428, "Set a delivery pin in Twiggy preferences and request a new preview before payment.");
  }
  if (!confirmed) {
    throw new HttpError(428, "Ask the diner to confirm the delivery location shown in the preview before placing this order.");
  }
}

export function cartFingerprint(
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>,
  destination: Pick<AuthenticatedUser, "city" | "address" | "latitude" | "longitude">,
): string {
  const lines = items
    .map((item) => `${item.dishId}:${item.quantity}:${item.unitPrice}`)
    .sort()
    .join("|");
  const { city, address, latitude, longitude } = destination;
  return JSON.stringify([lines, city, address, latitude, longitude]);
}
