import { dishSearchSchema } from "../src/lib/dish-search.js";

export function relevantDish(request: string, card: { name: string; exactMatch?: boolean | undefined }) {
  const name = card.name.toLowerCase().replace(/\s*\([^)]*\)$/, "");
  const exact = name === request || name.endsWith(" " + request);
  if (exact) return card.exactMatch === true;
  if (card.exactMatch !== false) return false;
  if (request.endsWith("biryani")) return /\bbiryani\b/.test(name);
  if (request.endsWith("fried rice")) return /\bfried rice\b/.test(name);
  return false;
}

export function validCuisineFilter(args: unknown) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  return !("cuisines" in args) || dishSearchSchema.shape.cuisines.safeParse(args.cuisines).success;
}

export function matchSuggestions<T extends { id: string; orderability?: { allowed: boolean } | undefined }>(
  suggestions: { id: string }[], menu: T[],
) {
  const ids = new Set(suggestions.map(s => s.id));
  const matched = new Map<string, T>();
  for (const dish of menu) {
    if (!ids.has(dish.id)) continue;
    // Never let a later duplicate mask a blocked or unverified result.
    if (matched.get(dish.id)?.orderability?.allowed || !matched.has(dish.id)) matched.set(dish.id, dish);
  }
  const dishes = [...matched.values()];
  return { dishes, verified: dishes.length === ids.size && dishes.every(d => d.orderability?.allowed === true) };
}

export function checkOutcome(failed: string[], deferred: string[]) {
  return failed.length ? "failed" : deferred.length ? "untested" : "passed";
}

export function meetsDeliveryRequest(
  options: { spiceLevel: number; etaMinutes: number }[], minSpice: number, maxEta: number,
) {
  return options.length > 0 && options.every(s => s.spiceLevel >= minSpice && s.etaMinutes <= maxEta);
}
