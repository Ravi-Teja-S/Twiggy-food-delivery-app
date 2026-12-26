type Choice = { price: number; etaMinutes: number; restaurantId?: string | undefined; restaurantName: string; name: string };
type Filters = { maxPrice?: number | undefined; maxEtaMinutes?: number | undefined; spicy?: boolean | undefined };

export function parseFollowUp(text: string) {
  const phrase = text.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  const count = /^(?:actually,? )?(?:please )?make (?:it|that) (one|two|three|four|five|\d+)(?: please)?$/.exec(phrase)?.[1];
  if (count) return { kind: "quantity", count: Number(count) || ["", "one", "two", "three", "four", "five"].indexOf(count) } as const;
  const ordinal = /^(?:what about |show me |tell me about )?(?:the )?(first|second|third|1st|2nd|3rd) restaurant$/.exec(phrase)?.[1];
  if (ordinal) return { kind: "restaurant", index: ["first","second","third","1st","2nd","3rd"].indexOf(ordinal) % 3 } as const;
  if (/^(?:replace|swap) (?:that|it|this) (?:with|for) something healthier$/.test(phrase)) return { kind: "health" } as const;
  if (/^(?:show me more|more|more options|any more|other options|more like these|continue searching|suggest something else)$/.test(phrase)) return { kind: "more" } as const;
  // Only consume standalone refinements. Leave named dishes and new requests to the model.
  const rest = phrase.replace(/\b(?:show me|can you|get it|delivered|deliver it|please|something|similar|but|ones|options|alternatives|any|and|more|a bit|that|it|make|them|cheaper|faster|less spicy|not spicy|milder|mild)\b/g, "").replace(/[,\s]/g, "");
  const cheaper = /\bcheaper\b/.test(phrase);
  const faster = /\bfaster\b/.test(phrase);
  const mild = /\b(?:less spicy|not spicy|milder|mild)\b/.test(phrase);
  if (!rest && (cheaper || faster || mild)) return { kind: "refine", cheaper, faster, mild } as const;
}

export function refineFilters<T extends Filters>(
  filters: T, choices: Choice[], intent: Extract<ReturnType<typeof parseFollowUp>, { kind: "refine" }>,
) {
  if (!choices.length) return;
  const next = { ...filters };
  if (intent.cheaper) next.maxPrice = Math.min(filters.maxPrice ?? Infinity, Math.ceil(Math.min(...choices.map(c => c.price))) - 1);
  if (intent.faster) next.maxEtaMinutes = Math.min(filters.maxEtaMinutes ?? Infinity, Math.min(...choices.map(c => c.etaMinutes)) - 1);
  if (intent.mild) next.spicy = false;
  if ((next.maxPrice ?? 0) < 0 || (next.maxEtaMinutes ?? 1) < 1) return;
  return next;
}

export function restaurantReply(choices: Choice[], index: number) {
  const restaurants = [...new Set(choices.map(c => c.restaurantId ?? c.restaurantName))];
  const matches = choices.filter(c => (c.restaurantId ?? c.restaurantName) === restaurants[index]);
  if (!matches[0]) return "Which restaurant do you mean? Please share its name.";
  return "From " + matches[0].restaurantName + ", I showed " +
    matches.map(c => c.name + " (₹" + c.price + ", about " + c.etaMinutes + " min)").join(", ") +
    ". Would you like to see the full menu?";
}
