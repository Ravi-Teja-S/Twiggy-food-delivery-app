import type { AuthenticatedUser } from "./types";

export type ShoppingCycleState = {
  vegan?: boolean;
  budgetLimit?: number;
  allergens: string[];
  diet?: AuthenticatedUser["diet"];
  maxEtaMinutes?: number;
  spicy?: boolean;
};

export function readShoppingConstraints(value: unknown): ShoppingCycleState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { allergens: [] };
  }
  const state = value as Partial<ShoppingCycleState>;
  return {
    ...(state.vegan === true ? { vegan: true } : {}),
    allergens: Array.isArray(state.allergens) ? state.allergens.filter((item): item is string => typeof item === "string") : [],
    ...(typeof state.budgetLimit === "number" ? { budgetLimit: state.budgetLimit } : {}),
    ...(state.diet === "veg" || state.diet === "jain" || state.diet === "eggetarian" || state.diet === "nonveg" ? { diet: state.diet } : {}),
    ...(typeof state.maxEtaMinutes === "number" ? { maxEtaMinutes: state.maxEtaMinutes } : {}),
    ...(typeof state.spicy === "boolean" ? { spicy: state.spicy } : {}),
  };
}

export function applyShoppingConstraints(user: AuthenticatedUser, state: ShoppingCycleState): AuthenticatedUser {
  const dietRank = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 } as const;
  const cycleDiet = state.diet;
  const diet = cycleDiet && dietRank[cycleDiet] > dietRank[user.diet] ? cycleDiet : user.diet;
  return {
    ...user,
    diet,
    allergens: [...new Set([...user.allergens, ...state.allergens, ...(state.vegan ? ["dairy", "egg"] : [])])],
  };
}
