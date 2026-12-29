import { z } from "zod";
import type { ShoppingCycleState } from "../shopping-constraints";

const changes = z.strictObject({
  intent: z.enum(["other", "compare_dishes", "explain_filters", "browse_restaurants", "change_preferences"]).describe("Only change_preferences authorizes an update. Use other for cart actions, dish selections and general conversation."),
  spice: z.enum(["mild", "spicy", "remove_spice_filter"]).optional().describe("Only for an explicit request to set or remove the heat filter."),
  budgetLimit: z.number().int().min(0).max(100000).nullable().optional().describe("Explicit cart cap in INR. Null restores the profile budget."),
  maxEtaMinutes: z.number().int().positive().nullable().optional().describe("Explicit ETA limit in minutes. Null removes it."),
  diet: z.enum(["veg", "jain", "nonveg", "eggetarian", "vegan"]).optional(),
  allergens: z.array(z.string().trim().min(1).max(80)).max(30).optional().describe("Additional exclusions only. Never remove existing allergies."),
});

export const preferenceTool = {
  type: "function",
  function: {
    name: "update_preferences",
    description: "Save explicit changes to the current shopping preferences BEFORE searching or answering from memory. Always classify intent. Omit all other unchanged fields. Never change preferences for comparisons, questions, hypothetical prices or dish names.",
    parameters: z.toJSONSchema(changes, { target: "draft-7", io: "input" }),
  },
};

export function updatePreferences(current: ShoppingCycleState, args: unknown) {
  const patch = changes.parse(args);
  if (patch.intent !== "change_preferences") return { intent: patch.intent, next: current };
  const next = { ...current };
  if (patch.spice === "remove_spice_filter") delete next.spicy;
  else if (patch.spice) next.spicy = patch.spice === "spicy";
  for (const field of ["budgetLimit", "maxEtaMinutes"] as const) {
    if (patch[field] === null) delete next[field];
    else if (patch[field] !== undefined) next[field] = patch[field];
  }
  if (patch.diet) {
    next.vegan = patch.diet === "vegan";
    next.diet = patch.diet === "vegan" ? "veg" : patch.diet;
  }
  if (patch.allergens) next.allergens = [...new Set([...current.allergens, ...patch.allergens])];
  return { intent: patch.intent, next: JSON.stringify(next) === JSON.stringify(current) ? current : next };
}
