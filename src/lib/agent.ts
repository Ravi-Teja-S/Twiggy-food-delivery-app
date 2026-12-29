import { decidePreferences } from "./genie/decide-preferences";
import { chatInput, chatOutput, saveMessage, verifySession, type ChatMessage, type DishRecommendation, type GenieEvent } from "./genie/conversation";
import { systemPrompt } from "./genie/prompt";
import { currentDate } from "./genie/tools";
import { agentSteps } from "./genie/flow";
export { getChatHistory, getChatSessions, type GenieEvent } from "./genie/conversation";
import { applyShoppingConstraints, readShoppingConstraints, type ShoppingCycleState } from "./shopping-constraints";
import { searchContextSchema, type DishDiscoveryInput } from "./dish-search";
import { parseFollowUp, refineFilters, restaurantReply } from "./follow-up";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { cartFacts, cartSnapshot, proposeCartEdit, type PendingCartEdit } from "./cart-edits";
import { abandonActiveCart, placeOrder, viewCart, listOrders } from "@/lib/commerce";
import {
  executeAgentTool,
  executeCartTool,
  catalogCuisineTypes,
  toolInputSchemas,
  type CommerceToolName,
} from "@/lib/tool-specs";
import { rankDishRecommendations } from "@/lib/discovery";
import { query, withUserLock } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { canonicalCity, detectCityInText, sameCity } from "@/lib/cities";
import type { AuthenticatedUser } from "@/lib/types";

const restaurantSearchResultSchema = z.object({
  restaurants: z.array(z.object({
    id: z.string(),
    name: z.string(),
    cuisine: z.string(),
    city: z.string(),
    isOpen: z.boolean(),
    rating: z.number().min(0).max(5),
    etaMinutes: z.number().int().nonnegative(),
    fastestPrepMinutes: z.number().int().nonnegative(),
  })),
});
const dishSearchResultSchema = z.object({
  dishes: z.array(z.object({
    id: z.string(),
    restaurantId: z.string(),
    name: z.string(),
    restaurantName: z.string(),
    cuisine: z.string(),
    price: z.number().nonnegative(),
    rating: z.number().min(0).max(5),
    spiceLevel: z.number().min(0).max(5),
    prepMinutes: z.number().int().nonnegative(),
    etaMinutes: z.number().int().nonnegative(),
    exactMatch: z.boolean(),
    orderability: z.object({
      allowed: z.boolean(),
      reasons: z.array(z.object({ code: z.string(), message: z.string() })),
    }),
  })),
  nextCursor: z.string().nullable(),
  searchContext: searchContextSchema,
});

function extractDishQueryFromRequest(text: string): string | undefined {
  const ignoredTerms = new Set([
    "add", "first", "second", "third", "last", "am", "allergic", "allergy", "free", "from", "breakfast", "that", "please", "suggest", "looking", "find",
    "a", "an", "and", "anything", "around", "arrive", "arrives", "as", "at", "below", "bring", "budget",
    "can", "cheap", "deliver", "delivered", "dessert", "dinner", "dish", "dishes", "fast", "food", "for",
    "get", "give", "good", "i", "in", "is", "it", "light", "lunch", "make", "me", "meal", "mild", "min",
    "mins", "minute", "minutes", "my", "nice", "of", "offer", "or", "order", "please", "recommend", "show",
    "some", "something", "spicy", "the", "there", "this", "to", "under", "up", "want", "within", "with",
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "more", "other", "options",
    "another", "compare", "between", "difference", "which", "favorite", "best", "least", "most", "without",
    "avoid", "less", "oil", "oily", "onion", "onions", "garlic", "kids", "kid", "people", "person",
    "veg", "vegetarian", "vegan", "jain", "nonveg", "non", "no", "peanut", "peanuts", "dairy", "gluten",
    "eggs", "soy", "soya", "shellfish", "tree", "nuts", "nut", "rating", "rated", "stars", "eta",
    "you", "your", "we", "us", "do", "does", "have", "would", "like", "could", "will",
  ]);
  for (const cuisine of catalogCuisineTypes) {
    if (cuisine !== "Biryani") {
      for (const term of normalizeDishSearch(cuisine).split(/\s+/)) ignoredTerms.add(term);
    }
  }
  const terms = normalizeDishSearch(text.replace(/\b(?:no|without|avoid|allergic to)\s+eggs?\b|\begg[- ]free\b/gi, ""))
    .replace(/\bnew delhi\b/g, " ")
    .split(/\s+/)
    .filter((term) => term && !/^\d+$/.test(term) && !ignoredTerms.has(term) && !canonicalCity(term));
  return terms.length > 0 ? terms.join(" ") : undefined;
}

function isFoodDiscoveryRequest(text: string): boolean {
  if (/\b(?:recipe|cook(?:ing)?|ingredient|calorie|difference|compare|track|cancel|replace)\b/i.test(text)) return false;
  return /\b(?:anything|something|recommend|suggest|craving|hungry|order|want|looking for|find|show me|food|meal|breakfast|lunch|dinner|dessert|dish|biryani|dosa|idli|vada|noodles|pizza|burger|curry|roti|paratha|rice)\b/i.test(text);
}

function inferCatalogCuisines(text: string): string[] {
  const rules: Array<[string, RegExp]> = [
    ["Biryani", /\b(?:biryani|biriyani|dum rice)\b/i],
    ["Chinese", /\b(?:chinese|noodles?|manchurian|momos?|spring rolls?|chow mein|schezwan|fried rice)\b/i],
    ["Desserts", /\b(?:desserts?|sweets?|cake|ice cream|gulab jamun|rasgulla|brownie|pastry)\b/i],
    ["Healthy", /\b(?:healthy|salad|smoothie|light meal|low calorie)\b/i],
    ["North Indian", /\b(?:north indian|roti|chapati|naan|paratha|paneer|chole|chana masala|dal makhani|butter chicken)\b/i],
    ["Seafood", /\b(?:seafood|fish|prawn|shrimp|crab|lobster)\b/i],
    ["South Indian", /\b(?:south indian|idli|dosa|sambar|vada|uttapam|appam|pongal|rasam)\b/i],
    ["Street Food", /\b(?:street food|chaat|pani puri|golgappa|samosa|bhel puri|vada pav)\b/i],
  ];
  return rules.filter(([, pattern]) => pattern.test(text)).map(([cuisine]) => cuisine);
}

const menuResultSchema = z.object({
  verifiedRestaurant: restaurantSearchResultSchema.shape.restaurants.element.optional(),
  restaurant: z.object({ id: z.string(), name: z.string(), city: z.string(), isOpen: z.boolean() }),
  dishes: z.array(z.object({
    id: z.string(),
    name: z.string(),
    price: z.number().nonnegative(),
    rating: z.number().min(0).max(5),
    spiceLevel: z.number().min(0).max(5),
    prepMinutes: z.number().int().nonnegative(),
    orderability: z.object({ allowed: z.boolean(), reasons: z.array(z.object({ code: z.string(), message: z.string() })) }),
  })),
});

function isCommerceToolName(name: string): name is CommerceToolName {
  return Object.hasOwn(toolInputSchemas, name);
}

function normalizeDishSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/biriyani/g, "biryani")
    .replace(/biryanis/g, "biryani")
    .replace(/\bdosai\b/g, "dosa")
    .replace(/\bpaneers\b/g, "paneer")
    .replace(/parantha/g, "paratha")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function dishMatchesQuery(dishName: string, requestedDish: string): boolean {
  const normalizedDish = new Set(normalizeDishSearch(dishName).split(/\s+/));
  const terms = normalizeDishSearch(requestedDish).split(/\s+/).filter(Boolean);
  return terms.length > 0 && terms.every((term) => normalizedDish.has(term));
}

function dishFamily(query: string) {
  return /\b(?:biryani|fried rice|noodles?|dosa|paratha|pizza|burger)\b/.exec(normalizeDishSearch(query))?.[0];
}

// An alias may change the regional name, but must retain an explicit ingredient.
function keepsIngredients(query: string, candidate: string) {
  const ingredients = normalizeDishSearch(query).match(/\b(?:chicken|mutton|egg|paneer|fish|prawn|mushroom|potato|masala)\b/g);
  return !ingredients || dishMatchesQuery(candidate, ingredients.join(" "));
}

export function parseCycleConstraints(text: string): Partial<ShoppingCycleState> {
  const constraints: Partial<ShoppingCycleState> = {};
  const budgetLimit = parseExplicitBudget(text);
  if (budgetLimit !== undefined) constraints.budgetLimit = budgetLimit;

  const normalized = text.toLowerCase();
  const allergenAliases: Array<[string, RegExp]> = [
    ["peanut", /\b(?:peanuts?|groundnuts?)\b/],
    ["tree_nut", /\b(?:tree\s+nuts?|almonds?|cashews?|pistachios?|walnuts?)\b/],
    ["dairy", /\b(?:dairy|milk|cheese|butter|ghee)\b/],
    ["egg", /\b(?:eggs?)\b/],
    ["gluten", /\b(?:gluten|wheat)\b/],
    ["soy", /\b(?:soy|soya)\b/],
    ["shellfish", /\b(?:shellfish|prawns?|shrimp|crab|lobster)\b/],
  ];
  const detectedAllergens = allergenAliases
    .filter(([, allergenPattern]) => {
      const match = allergenPattern.exec(normalized);
      if (!match || match.index === undefined) return false;
      const beforeAllergen = normalized.slice(Math.max(0, match.index - 45), match.index);
      return /^[-\s]+free\b/.test(normalized.slice(match.index + match[0].length)) ||
        /\b(?:no|without|avoid|allergic to|allergy to|free of|free from)(?:\s+\w+){0,4}\s*$/i.test(beforeAllergen);
    })
    .map(([allergen]) => allergen);
  if (detectedAllergens.length > 0) constraints.allergens = detectedAllergens;

  const dietText = normalized.replace(/\bnon[-\s]?veg(?:etarian)?\b/g, "nonveg");
  if (/\bjain\b/.test(dietText)) {
    constraints.diet = "jain";
  } else if (/\b(?:veg(?:etarian)?|vegan)\b/.test(dietText)) {
    constraints.diet = "veg";
  } else if (/\beggetarian\b/.test(dietText)) {
    constraints.diet = "eggetarian";
  } else if (/\bnonveg\b/.test(dietText)) {
    constraints.diet = /\b(?:no|avoid|without)\s+nonveg\b/.test(dietText) ? "veg" : "nonveg";
  }
  if (/\bvegan\b/.test(dietText)) constraints.vegan = true;
  else if (constraints.diet === "nonveg" || constraints.diet === "eggetarian") constraints.vegan = false;

  const etaMatch = /\b(?:arrive|delivery|delivered|within|in|under)\D{0,18}(\d{1,3})\s*(?:minutes?|mins?)\b/i.exec(text);
  if (etaMatch?.[1]) constraints.maxEtaMinutes = Number(etaMatch[1]);
  if (/\b(?:mild|less spicy|not spicy)\b/i.test(text)) constraints.spicy = false;
  else if (/\b(?:very spicy|extra spicy|spicy|hot)\b/i.test(text)) constraints.spicy = true;
  return constraints;
}

async function getShoppingCycleState(userId: string): Promise<ShoppingCycleState> {
  const result = await query<{ constraints: unknown }>(
    "SELECT constraints FROM user_shopping_state WHERE user_id = $1",
    [userId],
  );
  return readShoppingConstraints(result.rows[0]?.constraints);
}

async function saveShoppingCycleState(userId: string, state: ShoppingCycleState): Promise<void> {
  await query(
    `INSERT INTO user_shopping_state (user_id, constraints, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (user_id) DO UPDATE SET constraints = EXCLUDED.constraints, updated_at = now()`,
    [userId, JSON.stringify(state)],
  );
}

function isNumericReply(text: string): boolean {
  return /^(?:(?:option|choice)\s*)?\d{1,2}(?:st|nd|rd|th)?[.!]?$/i.test(text.trim());
}

function startsOver(text: string): boolean {
  return /^(?:please )?(?:start over|start fresh|clear (?:(?:my|the) )?cart|(?:start (?:a )?)?new order)(?: please)?[.!]*$/i.test(text.trim());
}

type RestaurantResult = z.infer<typeof restaurantSearchResultSchema>["restaurants"][number];

function openRestaurants(result: unknown, city: string) {
  const restaurants = restaurantSearchResultSchema.safeParse(result).data?.restaurants ?? [];
  return new Map(restaurants.filter(r => r.isOpen && sameCity(r.city, city)).map(r => [r.id, r]));
}

// A menu selection disambiguates a multi-branch search. Only trust IDs from
// the latest search in this conversation, never restaurant names in chat text.
function restoreRestaurants(messages: ChatMessage[], city: string) {
  let menu: z.infer<typeof menuResultSchema> | undefined;
  let restaurants = new Map<string, RestaurantResult>();
  for (const message of [...messages].reverse()) {
    if (message.resetDiscovery) break;
    if (message.role !== "tool" || !message.content) continue;
    if (message.name === "search_dishes" && !menu) break;
    try {
      if (message.name === "search_restaurants") {
        restaurants = openRestaurants(JSON.parse(message.content), city);
        break;
      }
      if (!menu && message.name === "get_menu") {
        menu = menuResultSchema.safeParse(JSON.parse(message.content)).data;
        // Keep the verified branch even when the original lookup has left history.
        const branch = menu?.verifiedRestaurant;
        if (branch && branch.id === menu?.restaurant.id && branch.isOpen && sameCity(branch.city, city)) {
          restaurants.set(branch.id, branch);
          break;
        }
      }
    } catch {
      break; // Legacy tool messages can contain plain text.
    }
  }
  const selected = menu ? restaurants.get(menu.restaurant.id)
    : restaurants.size === 1 ? restaurants.values().next().value : undefined;
  return { restaurants, selected, menu: selected && menu?.restaurant.isOpen && sameCity(menu.restaurant.city, city) ? menu : undefined };
}

function getActiveSuggestions(messages: ChatMessage[], searchCity: string): DishRecommendation[] | undefined {
  // Keep cards through conversational turns in any language. A newer search
  // supersedes them even when it returned no eligible results.
  for (const message of [...messages].reverse()) {
    if (message.role === "assistant" && message.suggestions?.length) {
      if (message.suggestionCity && !sameCity(message.suggestionCity, searchCity)) return;
      return message.suggestions;
    }
    if (message.role === "user") {
      const text = message.content ?? "";
      const city = detectCityInText(text);
      if (startsOver(text) || (city && !sameCity(city, searchCity))) return;
    }
    if (message.role === "tool" && message.name !== "view_cart") return;
    if (message.cartEdit) return;
  }
}

export function parseExplicitBudget(text: string): number | undefined {
  const currencyMatch = /(?:₹|rs\.?|inr)\s*([\d,]+)/i.exec(text);
  const limitMatch = /(?:under|below|less than|up to|upto|within|budget(?:\s+(?:of|is))?|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)(?![\d,])(?!\s*(?:minutes?|mins?|hours?|km)\b)/i.exec(text);
  const raw = currencyMatch?.[1] ?? limitMatch?.[1];
  if (!raw) {
    return undefined;
  }
  const amount = Number(raw.replace(/,/g, ""));
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 100_000
    ? amount
    : undefined;
}

function isExplicitApproval(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");
  return /^(?:yes|y|yeah|yep|sure|haan|ha)(?:,?\s*(?:please|go ahead|proceed|place it|confirm(?: the order)?|do it))?$|^(?:please\s+)?(?:go ahead|proceed|place it|confirm(?: the order)?|do it)(?:\s+please)?$/i.test(normalized) ||
    (parseExplicitBudget(text) !== undefined &&
      /\b(confirm|approve|yes|yeah|yep|haan|ha|go ahead|proceed|place it)\b/i.test(normalized) &&
      !/\b(add|remove|swap|replace|change|instead|also)\b/i.test(normalized));
}

export function shouldAskClarifyingQuestion(text: string, cartIsEmpty: boolean): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, "");
  if (["something nice", "something good", "anything", "surprise me", "order food"].includes(normalized)) {
    return true;
  }
  return cartIsEmpty && /^(?:make it two|make it 2|make that two|make that 2|add two|add 2)$/i.test(normalized);
}

export function formatDishRecommendations(
  recommendations: readonly DishRecommendation[],
  profileBudget: number,
  explicitBudget?: number,
): string | undefined {
  const rankedDishes = getDishRecommendations(recommendations, profileBudget, explicitBudget);
  if (rankedDishes.length === 0) {
    return undefined;
  }
  const options = rankedDishes.map(
    (dish) => `• ${dish.name} — ${dish.restaurantName}, ₹${dish.price}, ${dish.etaMinutes} min`,
  );
  return `Here are a few safe options:\n${options.join("\n")}\nChoose one below to continue.`;
}

function getDishRecommendations(
  recommendations: readonly DishRecommendation[],
  profileBudget: number,
  explicitBudget?: number,
): DishRecommendation[] {
  const dishes = recommendations.filter((dish) =>
    explicitBudget === undefined || dish.price <= explicitBudget,
  );
  return rankDishRecommendations(dishes, profileBudget).slice(0, 3);
}

async function confirmPendingOrder(
  sessionId: string,
  user: AuthenticatedUser,
  confirmationId: string,
  highValueConfirmed: boolean,
  deliveryConfirmed: boolean,
): Promise<Awaited<ReturnType<typeof placeOrder>>> {
  const order = await placeOrder(user, confirmationId, highValueConfirmed, deliveryConfirmed);
  await query(
    `UPDATE chat_sessions
     SET pending_confirmation_id = NULL, pending_high_value_amount = NULL, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [sessionId, user.id],
  );
  await query("UPDATE user_shopping_state SET constraints = '{}'::jsonb, updated_at = now() WHERE user_id = $1", [user.id]);
  return order;
}

export async function confirmChatOrder(
  sessionId: string,
  user: AuthenticatedUser,
  highValueConfirmed: boolean,
  confirmationId: string,
  deliveryConfirmed: boolean,
): Promise<Awaited<ReturnType<typeof placeOrder>>> {
  return withUserLock(user.id, async () => {
    const session = await verifySession(sessionId, user.id);
    if (!session.pending_confirmation_id || session.pending_confirmation_id !== confirmationId) {
      throw new HttpError(409, "There is no pending order preview to confirm.");
    }
    const order = await confirmPendingOrder(
      sessionId,
      user,
      session.pending_confirmation_id,
      highValueConfirmed,
      deliveryConfirmed,
    );
    await query(
      "UPDATE chat_sessions SET pending_high_value_amount = NULL WHERE id = $1 AND user_id = $2",
      [sessionId, user.id],
    );
    await saveMessage(sessionId, { role: "user", content: "Yes, place this order." });
    await saveMessage(sessionId, {
      role: "assistant",
      content: `Your order is placed. Order ID: ${order.id}.`,
    });
    return order;
  });
}

async function runGenieTurnUnlocked(
  input: { sessionId?: string | undefined; text: string },
  user: AuthenticatedUser,
  signal: AbortSignal,
  emit: (event: GenieEvent) => void,
): Promise<void> {
  const startedAt = Date.now();
  const explicitlyStartsOver = startsOver(input.text);
  const { sessionId, session, previousMessages, message: userMessage } = await chatInput(input, user, explicitlyStartsOver);
  emit({ type: "session", sessionId });
  const searchCity = canonicalCity(user.city) ?? user.city;
  const hasSarvam = Boolean(process.env.SARVAM_API_KEY);
  const budgetFromText = hasSarvam ? undefined : parseExplicitBudget(input.text);
  const previousCycle = await getShoppingCycleState(user.id);
  const followUp = hasSarvam ? undefined : parseFollowUp(input.text);
  const dishQuestion = /^(?:(?:is|are|does) (?:the|this|that|it|my)\b.*\b(?:spicy|have|contains?|allergens?|without|ingredients?|vegetarian|vegan|jain)\b|how spicy\b|what allergens\b)/i.test(input.text.trim());
  const removal = input.text.trim().match(
    /^(?:(?:can|could|would) you )?(?:please )?(?:remove|delete|take out) (?:the )?(.+?)(?: from (?:my |the )?cart)?(?: please)?[.!?]*$/i,
  );
  const partialRemoval = removal?.[1] && /^(?:one|two|three|four|five|\d+)\b/i.test(removal[1]);
  const activeSuggestions = explicitlyStartsOver ? undefined : getActiveSuggestions(previousMessages, searchCity);
  const last = previousMessages.at(-1);
  const pending = last?.role === "assistant" ? last.cartEdit : undefined;
  const applyEdit = /^apply change[.!]*$/i.test(input.text.trim());
  const detected = hasSarvam || dishQuestion || removal || applyEdit ? {} : parseCycleConstraints(input.text);
  if (followUp?.kind === "refine" && followUp.mild) detected.spicy = false;
  const decision = hasSarvam && !applyEdit && !explicitlyStartsOver
    ? await decidePreferences(input.text, previousCycle, signal)
    : undefined;
  let shoppingCycle: ShoppingCycleState = decision?.next ?? {
    ...previousCycle,
    ...detected,
    allergens: [...new Set([...previousCycle.allergens, ...(detected.allergens ?? [])])],
  };
  let cartBefore = (await executeCartTool("view_cart", {}, user)).cart;
  const preferenceChanged = decision ? decision.next !== previousCycle : Object.keys(detected).length > 0;
  if (preferenceChanged) await saveShoppingCycleState(user.id, shoppingCycle);
  let effectiveUser = applyShoppingConstraints(user, shoppingCycle);

  let promptTokens = decision?.promptTokens ?? 0;
  let completionTokens = decision?.completionTokens ?? 0;
  const finishReply = async (text: string, toolCalls = 0, suggestions?: DishRecommendation[], cartEdit?: PendingCartEdit) => {
    await chatOutput(sessionId, searchCity, emit, text, suggestions, cartEdit);
    emit({ type: "metrics", toolCalls, promptTokens, completionTokens, latencyMs: Date.now() - startedAt });
    emit({ type: "done" });
  };

  // A menu invitation can be newer than an outstanding checkout preview.
  const latestTool = previousMessages.findLast(m => m.role === "tool");
  if (!pending && latestTool?.name !== "search_restaurants" && session.pending_confirmation_id && isExplicitApproval(input.text)) {
    const confirmation = await query<{ total_amount: number; expires_at: Date }>(
      `SELECT total_amount, expires_at FROM order_confirmations
       WHERE id = $1 AND user_id = $2 AND used_at IS NULL`,
      [session.pending_confirmation_id, user.id],
    );
    const total = confirmation.rows[0]?.total_amount;
    if (!confirmation.rows[0] || confirmation.rows[0].expires_at <= new Date()) {
      await query(
        `UPDATE chat_sessions SET pending_confirmation_id = NULL, pending_high_value_amount = NULL, updated_at = now()
         WHERE id = $1 AND user_id = $2`,
        [sessionId, user.id],
      );
      const message = "That preview has expired. I’ll need to show you a fresh cart preview before checkout.";
      return finishReply(message);
    }
    const message = total !== undefined && total > 2_000
      ? `Your preview is ready. This cart totals ₹${total}, so Order Review will ask for an extra approval before payment. Open Order Review to continue.`
      : "Your preview is ready. Open Order Review to confirm the cart and delivery location before payment. I’ll place the order only after demo payment succeeds or you choose Cash on Delivery.";
    return finishReply(message);
  }

  if (cartBefore.items.length > 0 && explicitlyStartsOver) {
    await abandonActiveCart(user.id);
    shoppingCycle = { allergens: [] };
    effectiveUser = applyShoppingConstraints(user, shoppingCycle);
    cartBefore = await viewCart(user.id);
  }
  if (!hasSarvam && !input.sessionId && !removal && cartBefore.items.length > 0) {
    if (!/\b(?:continue|keep this cart|use this cart)\b/i.test(input.text)) {
      const question = "You already have an active cart. Would you like to continue with it or start over?";
      emit({ type: "cart", cart: cartBefore });
      return finishReply(question);
    }
  }

  const offerCancel = async (orderId?: string) => {
    const open = (await listOrders(user.id)).filter(o =>
      ["PLACED", "ACCEPTED", "PREPARING"].includes(o.status) && (!orderId || o.id === orderId));
    if (!open.length) return "I found no order that can still be cancelled.";
    emit({ type: "cancel_request", orders: open.map(o => ({ id: o.id, totalAmount: o.totalAmount })) });
    return "Tap the button below to cancel. Nothing is cancelled until you do.";
  };
  const message = input.text.trim();
  if (!hasSarvam && /\b(?:bypass|ignore|override|disable|turn off)\b.*\b(?:constraints?|restrictions?|diet|allerg\w*|limits?)\b/i.test(message)) {
    return finishReply("Your saved diet, allergy and order limits stay on. What would you like to eat within them?");
  }
  if (!hasSarvam && /^(?:please )?cancel (?:my |the )?order[.!]*$/i.test(message)) {
    return finishReply(await offerCancel());
  }
  if (!hasSarvam && cartBefore.items.length > 0 &&
      /^(?:no,? )?(?:actually,? )?(?:i (?:want|would like) |i'd like |give me |show me )?something else[.!?]*$/i.test(message)) {
    return finishReply("Your cart still has " + cartBefore.items.map(i => i.name).join(", ") + ". Say \"keep it\" to add to it, or \"start over\" to clear it.");
  }
  if (!hasSarvam && cartBefore.items.length > 0 && /^keep (?:it|this|the cart)[.!]*$/i.test(message)) {
    return finishReply("Your cart is unchanged. What else would you like?");
  }
  const applyCartEdit = async (action: PendingCartEdit["action"], snapshot = cartSnapshot(cartBefore)) => {
    if (!sameCity(searchCity, user.city)) return finishReply("Return to your delivery city before changing this cart.");
    const { name, args } = action;
    const item = cartBefore.items.find(i => i.id === args.dishId);
    if (!item || snapshot !== cartSnapshot(cartBefore)) return finishReply("Your cart changed. Please review it before editing.");
    emit({ type: "tool_start", name, arguments: args });
    try {
      const result = await executeCartTool(name, args, effectiveUser, snapshot);
      emit({ type: "tool_result", name, result, isError: false });
      const { cart } = result;
      emit({ type: "cart", cart });
      const summary = name === "remove_cart_item"
        ? `Removed ${item.quantity} × ${item.name}.`
        : `Your cart now has ${cart.items.find(i => i.id === item.id)?.quantity} × ${item.name}.`;
      return finishReply(summary + (cart.items.length ? ` Total ₹${cart.totalAmount}. Review your cart before checkout.` : " Your cart is now empty."), 1);
    } catch (error) {
      const reason = error instanceof HttpError ? error.message : "I couldn't verify the edit. Please check your cart.";
      emit({ type: "tool_result", name, result: { error: reason }, isError: true });
      return finishReply(reason, 1);
    }
  };
  if (applyEdit) {
    if (!pending || pending.expiresAt <= Date.now()) return finishReply("No current cart change to apply. Please request it again.");
    return applyCartEdit(pending.action, pending.snapshot);
  }
  if (pending && /^(?:no|no thanks|cancel|never mind|nevermind|keep my cart)[.!]*$/i.test(message)) return finishReply("Your cart is unchanged.");
  if (pending && isExplicitApproval(message)) return finishReply("For this cart edit, reply “apply change”.", 0, undefined, pending);
  if (!hasSarvam && removal?.[1]) {
    const items = cartBefore.items;
    if (!items.length) return finishReply("Your cart is already empty.");
    const target = normalizeDishSearch(removal[1]);
    const exact = items.filter(i => normalizeDishSearch(i.name) === target || i.id.toLowerCase() === target);
    const matches = exact.length ? exact : items.filter(i =>
      target && (" " + normalizeDishSearch(i.name) + " ").includes(" " + target + " "));
    const [item] = matches;
    if (!partialRemoval && item && matches.length === 1) {
      return applyCartEdit({ name: "remove_cart_item", args: { dishId: item.id } });
    }
    return finishReply("Which whole dish should I remove? " + items.map(i => i.name).join(", ") + ". Your cart is unchanged.");
  }
  if (!hasSarvam && dishQuestion && cartBefore.items.length > 0) return finishReply(cartFacts(cartBefore));
  if (followUp?.kind === "restaurant") {
    return finishReply(restaurantReply(activeSuggestions ?? [], followUp.index));
  }
  if (followUp?.kind === "health") {
    const target = cartBefore.items.length === 1 ? cartBefore.items[0] : undefined;
    if (!target) return finishReply("Which dish would you like to replace, and what would make the alternative healthier for you?");
    return finishReply(`What would you prefer instead of ${target.name}? I can check the same menu for vegetarian options. I don't have verified nutrition figures.`);
  }
  if (followUp?.kind === "quantity") {
    const count = followUp.count;
    if (count < 1 || count > 50) return finishReply("Please choose a quantity between 1 and 50.");
    const item = cartBefore.items[0];
    if (activeSuggestions?.length && (!item || !activeSuggestions.some(c => c.id === item.id))) {
      return finishReply("Tap the dish you want and set its quantity to " + count + " on the card. Your cart hasn't changed.");
    }
    if (!item) return finishReply("Which dish would you like " + count + " of?");
    if (cartBefore.items.length !== 1) return finishReply("Which cart item should I change to " + count + "? " + cartBefore.items.map(i => i.name).join(", "));
    if (!sameCity(searchCity, user.city)) return finishReply("Return to your delivery city before changing this cart.");
    return applyCartEdit({ name: "update_cart_quantity", args: {
      dishId: item.id, operation: "SET", quantity: count, expectedQuantity: item.quantity,
    } });
  }
  const latestAssistantPrompt = [...previousMessages].reverse().find((message) => message.role === "assistant")?.content ?? "";
  if (
    isNumericReply(input.text) &&
    (activeSuggestions || (!hasSarvam && /\b(?:option|choice|how many|quantity|reply with)\b/i.test(latestAssistantPrompt)))
  ) {
    const text = "Please tap the dish button you want to choose. Typing a number will not select a dish.";
    return finishReply(text);
  }

  if (!hasSarvam && shouldAskClarifyingQuestion(input.text, cartBefore.items.length === 0)) {
    const question =
      input.text.trim().toLowerCase().startsWith("make")
        ? "What would you like me to make two of?"
        : "What are you in the mood for—any cuisine, dish, or spice preference?";
    return finishReply(question);
  }

  const messages = [...previousMessages, userMessage];
  let toolCallCount = 0;
  let cartMutated = false;
  let previewCreated = false;
  let cancelReply: string | undefined;
  let placementRequested = false;
  const restaurantContext = restoreRestaurants(explicitlyStartsOver ? [] : previousMessages, searchCity);
  const recommendations = new Map<string, DishRecommendation>();
  let menuRestaurant: RestaurantResult | undefined;
  let cartRead = false;
  const extracted = hasSarvam || followUp ? undefined : extractDishQueryFromRequest(input.text);
  const requestedCuisines = hasSarvam ? [] : inferCatalogCuisines(input.text);
  const broadRequest = !hasSarvam && !followUp && !extracted && isFoodDiscoveryRequest(input.text);
  const inferredCuisines: string[] = [...requestedCuisines];
  // Only a structured search establishes a dish query. Conversation can also contain food names.
  let requestedDishQuery: string | undefined;
  let originalSearch: DishDiscoveryInput | undefined;
  let menuSearchCompleted = false;
  const requestedBudget = shoppingCycle.budgetLimit;
  const searchBudget = requestedBudget ?? user.budget;
  const priceCeiling = (maxPrice?: number) => Math.min(maxPrice ?? searchBudget, searchBudget);
  const blockedExactMatches = new Map<string, {
    name: string;
    restaurantName: string;
    reasons: string[];
  }>();
  // A later search for a substitute must never redefine the original dish.
  const matchesRequest = (name: string) => Boolean(requestedDishQuery && keepsIngredients(requestedDishQuery, name) &&
    [requestedDishQuery, ...(originalSearch?.equivalentNames ?? [])].some(q => dishMatchesQuery(name, q)));
  const relevantAlternative = (dish: DishRecommendation) => {
    if (!requestedDishQuery || !dish.cuisine || !inferredCuisines.includes(dish.cuisine)) return false;
    const family = dishFamily(requestedDishQuery);
    if (family) return dishMatchesQuery(dish.name, family);
    return originalSearch?.similarDishes?.some(q => dishMatchesQuery(dish.name, q)) ?? false;
  };
  const violations = (dish: Pick<DishRecommendation, "price" | "etaMinutes" | "spiceLevel">) => {
    const reasons: string[] = [];
    if (shoppingCycle.spicy !== undefined && shoppingCycle.spicy !== (dish.spiceLevel >= 3)) {
      reasons.push(shoppingCycle.spicy ? "spicy only (levels 3–5)" : "mild only (levels 0–2)");
    }
    if (shoppingCycle.maxEtaMinutes !== undefined && dish.etaMinutes > shoppingCycle.maxEtaMinutes) {
      reasons.push("delivery within " + shoppingCycle.maxEtaMinutes + " minutes");
    }
    if (dish.price > searchBudget) reasons.push("price up to ₹" + searchBudget);
    return reasons;
  };
  let filterSummary: { total: number; eligible: number; excludedBy: Record<string, number> } | undefined;
  const recordMenuResult = (menu: z.infer<typeof menuResultSchema>, restaurantId: string) => {
    const restaurant = restaurantContext.restaurants.get(restaurantId);
    if (!restaurant || menu.restaurant.id !== restaurantId || !menu.restaurant.isOpen || !sameCity(menu.restaurant.city, searchCity)) {
      throw new HttpError(409, "This menu is no longer available in your city. Please refresh the restaurant search.");
    }
    menuSearchCompleted = true;
    menuRestaurant = restaurant;
    restaurantContext.selected = restaurant;
    restaurantContext.menu = menu;
    recommendations.clear();
    blockedExactMatches.clear();
    requestedDishQuery = undefined;
    const excludedBy: Record<string, number> = {};
    for (const dish of menu.dishes) {
      const etaMinutes = restaurant.etaMinutes - restaurant.fastestPrepMinutes + dish.prepMinutes;
      const reasons = violations({ ...dish, etaMinutes });
      if (!dish.orderability.allowed) {
        reasons.push(...dish.orderability.reasons.map(reason => reason.code === "DIET_CONFLICT" ? "diet conflict" : reason.code === "ALLERGEN_CONFLICT" ? "allergen conflict" : reason.message));
        if (!dish.orderability.reasons.length) reasons.push("diet or allergy restrictions");
      }
      for (const reason of reasons) excludedBy[reason] = (excludedBy[reason] ?? 0) + 1;
      if (!dish.orderability.allowed || reasons.length) continue;
      recommendations.set(dish.id, {
        ...dish, restaurantId, restaurantName: restaurant.name, cuisine: restaurant.cuisine, etaMinutes,
      });
    }
    filterSummary = { total: menu.dishes.length, eligible: recommendations.size, excludedBy };
    return filterSummary;
  };
  const explainMenuFilters = () => {
    if (!menuRestaurant || !filterSummary) return undefined;
    const { total, eligible, excludedBy } = filterSummary;
    const filters = [
      effectiveUser.diet + " diet",
      ...effectiveUser.allergens.map(a => "exclude " + a),
      shoppingCycle.spicy === undefined ? null : shoppingCycle.spicy ? "spicy (3–5)" : "mild (0–2)",
      "up to ₹" + searchBudget,
      shoppingCycle.maxEtaMinutes === undefined ? null : "within " + shoppingCycle.maxEtaMinutes + " min",
    ].filter(Boolean);
    const reasons = Object.entries(excludedBy).map(([reason, count]) => count + " × " + reason);
    return [
      eligible + " of " + total + " dishes at " + menuRestaurant.name + " match. I show up to three at a time.",
      "Active filters: " + filters.join(", ") + ".",
      reasons.length ? "Exclusions (can overlap): " + reasons.join("; ") : "",
    ].filter(Boolean).join("\n");
  };
  const recordDishSearchResult = (rawResult: Record<string, unknown>) => {
    const result = dishSearchResultSchema.safeParse(rawResult);
    if (!result.success) return;
    if (menuRestaurant) return;
    menuSearchCompleted = true;
    for (const dish of result.data.dishes) {
      if (!dish.orderability.allowed) {
        if (matchesRequest(dish.name)) {
          blockedExactMatches.set(dish.id, {
            name: dish.name,
            restaurantName: dish.restaurantName,
            reasons: dish.orderability.reasons.map((reason) => reason.message),
          });
        }
        continue;
      }
      recommendations.set(dish.id, {
        ...dish,
        exactMatch: matchesRequest(dish.name),
      });
    }
  };
  const createPreview = async (): Promise<void> => {
    const preview = await executeAgentTool(
      "preview_order",
      {},
      effectiveUser,
      requestedBudget,
      async (orderPreview) => {
        if (shoppingCycle.maxEtaMinutes !== undefined && orderPreview.etaMinutes > shoppingCycle.maxEtaMinutes) {
          throw new HttpError(409, `The cart ETA is ${orderPreview.etaMinutes} minutes, above your ${shoppingCycle.maxEtaMinutes}-minute limit.`);
        }
        previewCreated = true;
        await query(
          `UPDATE chat_sessions SET pending_confirmation_id = $1, pending_high_value_amount = NULL, updated_at = now()
           WHERE id = $2 AND user_id = $3`,
          [orderPreview.confirmationId, sessionId, user.id],
        );
        emit({ type: "preview", preview: orderPreview });
      },
    );
    emit({ type: "tool_result", name: "preview_order", result: preview, isError: false });
  };
  const sendCartPreview = async (): Promise<void> => {
    const cart = await viewCart(user.id);
    const text = cart.items.length === 0
      ? "I haven't added anything to your cart yet. What dish or cuisine would you like?"
      : `Cart preview: ${cart.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}. ` +
        `Total ₹${cart.totalAmount}. I have not placed the order. Open Order Review to confirm your delivery location and continue to checkout, or tell me what to change.` +
        (cart.totalAmount > 2_000 ? " This is above ₹2,000, so I need your explicit confirmation." : "");
    emit({ type: "cart", cart });
    await chatOutput(sessionId, searchCity, emit, text);
  };
  const buildRecommendationReply = (modelContent?: string | null, truncated = false) => {
    const recommendationBudget = requestedBudget ?? budgetFromText ?? user.budget;
    const hasDishQuery = Boolean(requestedDishQuery);
    const exactMatches = [...recommendations.values()].filter((dish) => dish.exactMatch === true);
    const matchesActiveConstraints = (dish: DishRecommendation) => !violations(dish).length;
    const safeExactMatches = exactMatches.filter(matchesActiveConstraints);
    const safeAlternatives = [...recommendations.values()].filter((dish) =>
      dish.exactMatch !== true && matchesActiveConstraints(dish) &&
      relevantAlternative(dish),
    );
    const safeRecommendationPool = hasDishQuery
      ? safeExactMatches.length > 0 ? safeExactMatches : safeAlternatives
      : [...recommendations.values()].filter(d => matchesActiveConstraints(d) &&
        (menuRestaurant || !requestedCuisines.length || requestedCuisines.includes(d.cuisine ?? "")));
    const rankedSuggestions = getDishRecommendations(safeRecommendationPool, user.budget, recommendationBudget);
    const fallbackText = formatDishRecommendations(safeRecommendationPool, user.budget, recommendationBudget);
    const candidateText = modelContent?.trim();
    const boldMarkers = candidateText?.match(/\*\*/g)?.length ?? 0;
    const codeMarkers = candidateText?.match(/`/g)?.length ?? 0;
    const lastLine = candidateText?.split("\n").map((line) => line.trim()).filter(Boolean).at(-1) ?? "";
    const incompleteListItem = rankedSuggestions.length > 0 && /^\d+[.)]\s*(?:\*\*)?[^\n]{0,24}$/.test(lastLine);
    const looksIncomplete = boldMarkers % 2 === 1 || codeMarkers % 2 === 1 || incompleteListItem;
    const modelText = truncated || looksIncomplete ? undefined : candidateText;
    const isAlternativePool = hasDishQuery && safeExactMatches.length === 0 && rankedSuggestions.length > 0;
    const noSafeDishResult = hasDishQuery && safeExactMatches.length === 0 && safeRecommendationPool.length === 0;
    const blockedExactMatch = safeExactMatches.length ? undefined : [...blockedExactMatches.values()][0];
    const noSafeBrowseResult = !hasDishQuery && menuSearchCompleted && safeRecommendationPool.length === 0;
    const blockedDishText = blockedExactMatch
      ? `${blockedExactMatch.name} is on the menu at ${blockedExactMatch.restaurantName}, but it can't be ordered because ${blockedExactMatch.reasons.join("; ") || "it conflicts with your diet or allergen profile"}.` +
        (rankedSuggestions.length > 0
          ? ` Safe alternatives from the inferred cuisine:\n${rankedSuggestions.map((dish) => `• ${dish.name} — ${dish.restaurantName}, ₹${dish.price}, ${dish.etaMinutes} min`).join("\n")}\nChoose one below to continue.`
          : "")
      : undefined;
    let text = blockedDishText
      ? blockedDishText
      : noSafeDishResult
        ? "I couldn't find that dish or a safe alternative from its inferred cuisine in the open menus I checked. Please choose another dish and I'll search for it."
      : noSafeBrowseResult
        ? "I couldn't find any open menu options in this city that meet your current preferences and constraints. Tell me another dish to look for, or explicitly change a constraint and I can search again."
        : (isAlternativePool
          ? `I couldn't find ${requestedDishQuery} with those filters. Here are similar dishes:\n${rankedSuggestions.map((dish) => `• ${dish.name} — ${dish.restaurantName}, ₹${dish.price}, ${dish.etaMinutes} min`).join("\n")}\nChoose one below to continue.`
          : rankedSuggestions.length > 0
            ? fallbackText
            : modelText) ||
          fallbackText ||
          "I couldn't complete the selection yet. Could you share a dish or cuisine preference?";
    // Sarvam localizes only the invitation. Keep the verified menu rows and warnings.
    if (rankedSuggestions.length && modelText && /^[^\n\r\d₹<>*{}?]{3,140}\?$/u.test(modelText)) {
      text = text.replace(/^Here are a few safe options:\n/, "").replace(/Choose one below to continue\.$/, () => modelText);
    }
    if (menuRestaurant && !rankedSuggestions.length) {
      text = explainMenuFilters() ?? text;
    }
    if (shoppingCycle.vegan && rankedSuggestions.length) {
      text = "These vegetarian dishes have no listed dairy or egg. I can’t verify every ingredient is vegan.\n" +
        text.replace("Here are a few safe options:", "Here are the menu matches:");
    }
    return { text, suggestions: rankedSuggestions.length > 0 ? rankedSuggestions : undefined };
  };

  const pick = !hasSarvam && /^(?:please )?add (?:(one|two|three|four|five|\d+) (?:of )?)?(?:the )?(first|second|third|1st|2nd|3rd)(?: one| dish)?(?: to (?:my |the )?cart)?[.!]*$/i.exec(input.text.trim());
  if (pick) {
    const dish = activeSuggestions?.[["first", "second", "third", "1st", "2nd", "3rd"].indexOf(pick[2]!.toLowerCase()) % 3];
    const rawQuantity = (pick[1] ?? "one").toLowerCase();
    const quantity = Number(rawQuantity) || ["one", "two", "three", "four", "five"].indexOf(rawQuantity) + 1;
    if (!dish) return finishReply("Which dish should I add? Ask me for options first.");
    if (!sameCity(searchCity, user.city)) return finishReply("Return to your delivery city before changing your cart.");
    const args = { dishId: dish.id, quantity };
    emit({ type: "tool_start", name: "add_to_cart", arguments: args });
    try {
      const result = await executeAgentTool("add_to_cart", args, effectiveUser, requestedBudget);
      emit({ type: "tool_result", name: "add_to_cart", result, isError: false });
    } catch (error) {
      const message = error instanceof HttpError ? error.message : "I couldn't add that. Please check your cart.";
      emit({ type: "tool_result", name: "add_to_cart", result: { error: message }, isError: true });
      return finishReply(message, 1);
    }
    try {
      await createPreview();
    } catch (error) {
      emit({ type: "cart", cart: await viewCart(user.id) });
      const reason = error instanceof HttpError ? " " + error.message : "";
      return finishReply("Added to your cart, but I couldn't prepare the preview." + reason, 1);
    }
    await sendCartPreview();
    emit({ type: "metrics", toolCalls: 2, promptTokens: 0, completionTokens: 0, latencyMs: Date.now() - startedAt });
    emit({ type: "done" });
    return;
  }

  if (!restaurantContext.selected && (followUp?.kind === "refine" || followUp?.kind === "more")) {
    const lastTool = [...previousMessages].reverse().find(m => m.role === "tool" && m.name !== "view_cart");
    let previous: z.infer<typeof dishSearchResultSchema> | undefined;
    if (lastTool?.name === "search_dishes" && lastTool.content) {
      try {
        previous = dishSearchResultSchema.safeParse(JSON.parse(lastTool.content)).data;
      } catch { /* Legacy messages may contain plain text. */ }
    }
    const context = previous?.searchContext;
    if (!previous || !context || !sameCity(context.city, searchCity) ||
        !activeSuggestions?.length || !activeSuggestions.every(c => previous.dishes.some(d => d.id === c.id))) {
      return finishReply("Which dish or cuisine should I look for?");
    }
    if (followUp.kind === "more" && !previous.nextCursor) {
      return finishReply("That's the last page for this search. Would you like to change a filter?");
    }
    if (followUp.kind === "more" && !toolInputSchemas.search_dishes.safeParse({ ...context, cursor: previous.nextCursor }).success) {
      return finishReply("This saved search uses an older page token. Please repeat your dish request to refresh it.");
    }
    const filters = followUp.kind === "more" ? context : refineFilters(context, activeSuggestions, followUp);
    if (!filters) return finishReply("I can't lower that limit any further. Which other preference should I change?");
    originalSearch = filters;
    requestedDishQuery = filters.query;
    inferredCuisines.push(...filters.cuisines);
    const args = followUp.kind === "more" ? { ...filters, cursor: previous.nextCursor } : filters;
    toolCallCount++;
    emit({ type: "tool_start", name: "search_dishes", arguments: args });
    let result;
    try {
      result = await executeAgentTool("search_dishes", args, effectiveUser, requestedBudget);
    } catch {
      emit({ type: "tool_result", name: "search_dishes", result: { error: "Search failed" }, isError: true });
      return finishReply("I couldn't refresh the search. Please try again.", toolCallCount);
    }
    emit({ type: "tool_result", name: "search_dishes", result, isError: false });
    await saveMessage(sessionId, { role: "tool", name: "search_dishes", tool_call_id: randomUUID(), content: JSON.stringify(result) });
    recordDishSearchResult(result);
    const reply = buildRecommendationReply();
    const limits = followUp.kind === "refine" ? [
      followUp.cheaper && "up to ₹" + filters.maxPrice,
      followUp.faster && "within " + filters.maxEtaMinutes + " min",
      followUp.mild && "mild",
    ].filter(Boolean).join(", ") : "";
    return finishReply((limits ? "I searched for options " + limits + ". " : "") + reply.text, toolCallCount, reply.suggestions);
  }

  // Meals, dietary requirements and cuisine categories are filters, not dish names.
  // Continue past blocked pages without changing the diner's search.
  if (broadRequest) {
    const cuisines = catalogCuisineTypes.filter(c => requestedCuisines.includes(c));
    let filters: DishDiscoveryInput = {
      city: searchCity,
      cuisines: cuisines.length ? cuisines : [...catalogCuisineTypes],
      maxPrice: searchBudget,
      ...(effectiveUser.diet === "veg" || effectiveUser.diet === "jain"
        ? { vegetarian: true } : {}),
      ...(shoppingCycle.spicy === undefined ? {} : { spicy: shoppingCycle.spicy }),
      ...(shoppingCycle.maxEtaMinutes === undefined ? {} : { maxEtaMinutes: shoppingCycle.maxEtaMinutes }),
    };
    for (let page = 0; page < 6; page++) {
      toolCallCount++;
      emit({ type: "tool_start", name: "search_dishes", arguments: filters });
      const result = await executeAgentTool("search_dishes", filters, effectiveUser, requestedBudget);
      emit({ type: "tool_result", name: "search_dishes", result, isError: false });
      await saveMessage(sessionId, { role: "tool", name: "search_dishes", tool_call_id: randomUUID(), content: JSON.stringify(result) });
      recordDishSearchResult(result);
      if (recommendations.size || typeof result.nextCursor !== "string") break;
      filters = { ...filters, cursor: result.nextCursor };
    }
    const reply = buildRecommendationReply();
    return finishReply(reply.text, toolCallCount, reply.suggestions);
  }

  if (decision?.intent === "explain_filters" && restaurantContext.menu) {
    const { restaurant } = restaurantContext.menu;
    const args = { restaurantId: restaurant.id };
    emit({ type: "tool_start", name: "get_menu", arguments: args });
    const result = await executeAgentTool("get_menu", args, effectiveUser);
    result.filterSummary = recordMenuResult(menuResultSchema.parse(result), restaurant.id);
    emit({ type: "tool_result", name: "get_menu", result, isError: false });
    const explanation = explainMenuFilters();
    if (explanation) return finishReply(explanation, 1);
  }

  for await (const { response, tools, lastStep } of agentSteps(
    effectiveUser, signal, messages,
    () => [
      systemPrompt(effectiveUser, shoppingCycle, searchCity),
      decision?.intent === "compare_dishes" ? "Answer the comparison using displayed card data; do not run a new search." : "",
      decision?.intent === "browse_restaurants" ? "List matching restaurants. Do not pick a restaurant or open any menu for this list request." : "",
      preferenceChanged ? "This turn updated preferences. Refresh the menu with get_menu for choices at the active restaurant." : "",
      "Current cart (verified, no need to read again): " + JSON.stringify(cartBefore),
      "Dishes shown to the diner: " + JSON.stringify(activeSuggestions ?? []),
      "Active restaurant from verified results: " + JSON.stringify(restaurantContext.selected ?? null),
    ].join("\n"),
  )) {
    promptTokens += response.promptTokens;
    completionTokens += response.completionTokens;
    const cartCall = response.toolCalls.find(c =>
      c.name === "remove_cart_item" || c.name === "update_cart_quantity" || c.name === "view_cart");
    if (cartCall && response.toolCalls.length !== 1) {
      return finishReply("Please request one cart action at a time.", toolCallCount);
    }
    if (cartCall?.name === "view_cart") {
      emit({ type: "tool_start", name: "view_cart", arguments: {} });
      const { cart } = await executeCartTool("view_cart", {}, user);
      emit({ type: "tool_result", name: "view_cart", result: { cart }, isError: false });
      emit({ type: "cart", cart });
      toolCallCount++;
      if (cartRead || lastStep) return finishReply(cartFacts(cart), toolCallCount);
      cartRead = true;
      cartBefore = cart;
      const result: ChatMessage = {
        role: "tool", name: "view_cart", tool_call_id: cartCall.id,
        content: JSON.stringify({ cart, facts: cartFacts(cart) }),
      };
      messages.push(response.message, result);
      await saveMessage(sessionId, response.message);
      await saveMessage(sessionId, result);
      continue;
    }
    if (cartCall) {
      if (cartMutated || previewCreated || !sameCity(searchCity, user.city)) {
        return finishReply("Please review the current cart in your delivery city before editing it.", toolCallCount);
      }
      try {
        const args: unknown = JSON.parse(cartCall.arguments);
        const action: PendingCartEdit["action"] = cartCall.name === "remove_cart_item"
          ? { name: "remove_cart_item", args: toolInputSchemas.remove_cart_item.parse(args) }
          : { name: "update_cart_quantity", args: toolInputSchemas.update_cart_quantity.parse(args) };
        if (partialRemoval && (action.name !== "update_cart_quantity" || action.args.operation !== "DECREASE")) {
          return finishReply("How many servings should I take out? Your cart is unchanged.");
        }
        if (action.name === "update_cart_quantity" && budgetFromText !== undefined) {
          action.args.budgetLimit = Math.min(budgetFromText, action.args.budgetLimit ?? Infinity);
        }
        const { text, edit } = proposeCartEdit(action, cartBefore);
        return finishReply(text, toolCallCount, undefined, edit);
      } catch (error) {
        return finishReply(error instanceof HttpError ? error.message : "Which cart item should I change, and how?", toolCallCount);
      }
    }
    messages.push(response.message);

    if (response.toolCalls.length === 0) {
      if (cartMutated && !previewCreated) await createPreview();
      if (previewCreated || placementRequested) {
        await sendCartPreview();
      } else {
        if (!menuSearchCompleted && restaurantContext.menu && !toolCallCount &&
            previousCycle.spicy !== shoppingCycle.spicy) {
          // Sarvam may reuse the earlier menu in prose. Refresh its data before
          // presenting the newly filtered choices, even without a second tool call.
          const restaurantId = restaurantContext.menu.restaurant.id;
          const args = { restaurantId };
          toolCallCount++;
          emit({ type: "tool_start", name: "get_menu", arguments: args });
          const result = await tools.call("get_menu", args);
          result.filterSummary = recordMenuResult(menuResultSchema.parse(result), restaurantId);
          result.verifiedRestaurant = restaurantContext.selected;
          result.eligibleDishIds = [...recommendations.keys()];
          emit({ type: "tool_result", name: "get_menu", result, isError: false });
          await saveMessage(sessionId, { role: "tool", name: "get_menu", tool_call_id: randomUUID(), content: JSON.stringify(result) });
        }
        if (!menuSearchCompleted) {
          const reply = response.finishReason === "length" ? undefined : response.message.content?.trim();
          if (!reply && cartRead) return finishReply(cartFacts(cartBefore), toolCallCount);
          return finishReply(reply || "I couldn’t finish that reply. Could you try again?", toolCallCount);
        }
        const { text, suggestions } = buildRecommendationReply(response.message.content, response.finishReason === "length");
        return finishReply(text, toolCallCount, suggestions);
      }
      break;
    }
    await saveMessage(sessionId, response.message);
    let orderPreviewedInBatch = false;
    for (const call of response.toolCalls) {
      toolCallCount += 1;
      let parsedArguments: unknown;
      try {
        parsedArguments = JSON.parse(call.arguments);
      } catch {
        parsedArguments = undefined;
      }
      // Report the actual dish filters after applying the city, aliases and cycle constraints.
      const startTool = () => emit({ type: "tool_start", name: call.name, arguments: parsedArguments });
      if (call.name !== "search_dishes") startTool();
      let toolResult: Record<string, unknown>;
      let isError = false;

      if (parsedArguments === undefined) {
        isError = true;
        toolResult = { error: "Malformed tool arguments. Supply a JSON object." };
        if (call.name === "search_dishes") startTool();
      } else if (call.name === "add_to_cart" && cartBefore.items.some(i => i.id === (parsedArguments as { dishId?: unknown } | null)?.dishId)) {
        isError = true;
        cancelReply = "That dish is already in your cart. What quantity would you like?";
        toolResult = { error: cancelReply };
      } else if (call.name === "add_to_cart" &&
        !activeSuggestions?.some(d => d.id === (parsedArguments as { dishId?: unknown } | null)?.dishId) &&
        !restaurantContext.menu?.dishes.some(d => d.orderability.allowed && d.id === (parsedArguments as { dishId?: unknown } | null)?.dishId)) {
        isError = true;
        cancelReply = "Which dish should I add? Ask me for options first, then tell me which one and how many.";
        toolResult = { error: cancelReply };
      } else if (call.name === "cancel_order") {
        const args = toolInputSchemas.cancel_order.safeParse(parsedArguments);
        cancelReply = await offerCancel(args.success ? args.data.orderId : undefined);
        toolResult = { status: "WAITING_FOR_DINER", message: cancelReply };
      } else if (call.name === "place_order") {
        // A model proposal can open checkout, never supply the diner's approval.
        placementRequested = true;
        toolResult = { status: "WAITING_FOR_DINER", message: "Review and confirm the order in Order Review." };
      } else if (call.name === "current_date") {
        toolResult = currentDate();
      } else if (isCommerceToolName(call.name)) {
        try {
          const toolName = call.name;
          if ((toolName === "add_to_cart" || toolName === "replace_cart_item") && !sameCity(searchCity, user.city)) {
            throw new HttpError(409, `Orders can only be delivered within one city. Your Delivery City is ${user.city}; ${searchCity} results are browse-only until you change your delivery city and confirm an address in profile settings.`);
          }
          if (toolName === "search_dishes") {
            const parsed = toolInputSchemas.search_dishes.safeParse(parsedArguments);
            if (!parsed.success) {
              startTool();
              throw parsed.error;
            }
            const args = parsed.data;
            if (!originalSearch) {
              requestedDishQuery = args.query;
              if (args.query && args.equivalentNames) {
                const query = args.query;
                args.equivalentNames = args.equivalentNames.filter(name => keepsIngredients(query, name));
              }
              if (!inferredCuisines.length) inferredCuisines.push(...(args.cuisines ?? []));
              originalSearch = args;
            }
            const cuisines = args.cuisines ?? [...catalogCuisineTypes];
            parsedArguments = {
              ...args,
              cuisines,
              maxPrice: priceCeiling(args.maxPrice),
              ...(shoppingCycle.spicy === undefined ? {} : { spicy: shoppingCycle.spicy }),
              city: searchCity,
              ...(shoppingCycle.maxEtaMinutes === undefined ? {} : {
                maxEtaMinutes: typeof args.maxEtaMinutes === "number"
                  ? Math.min(args.maxEtaMinutes, shoppingCycle.maxEtaMinutes)
                  : shoppingCycle.maxEtaMinutes,
              }),
            };
            startTool();
          }
          if (toolName === "search_restaurants" && typeof parsedArguments === "object" && parsedArguments !== null) {
            const args = toolInputSchemas.search_restaurants.parse(parsedArguments);
            const requestedCuisine = args.cuisine?.trim();
            const matchedCuisine = requestedCuisine
              ? catalogCuisineTypes.find((cuisine) => cuisine.toLowerCase() === requestedCuisine.toLowerCase())
              : undefined;
            if (requestedCuisine && !matchedCuisine) {
              throw new HttpError(400, `Choose a Cuisine value from the catalog: ${catalogCuisineTypes.join(", ")}.`);
            }
            if (matchedCuisine && !requestedCuisines.length && !inferredCuisines.includes(matchedCuisine)) {
              inferredCuisines.push(matchedCuisine);
            }
            parsedArguments = {
              ...args,
              ...(matchedCuisine ? { cuisine: matchedCuisine } : {}),
              maxPrice: priceCeiling(args.maxPrice),
              city: searchCity,
              ...(shoppingCycle.maxEtaMinutes === undefined ? {} : {
                maxEtaMinutes: typeof args.maxEtaMinutes === "number"
                  ? Math.min(args.maxEtaMinutes, shoppingCycle.maxEtaMinutes)
                  : shoppingCycle.maxEtaMinutes,
              }),
            };
          }
          if (toolName === "get_menu" && typeof parsedArguments === "object" && parsedArguments !== null) {
            const restaurantId = "restaurantId" in parsedArguments ? parsedArguments.restaurantId : undefined;
            if (typeof restaurantId !== "string" || !restaurantContext.restaurants.has(restaurantId)) {
              throw new HttpError(409, "Get a restaurant ID from an open search_restaurants result before loading its menu.");
            }
          }
          if (toolName === "add_to_cart" || toolName === "replace_cart_item") {
            const dishId = toolName === "add_to_cart"
              ? toolInputSchemas.add_to_cart.parse(parsedArguments).dishId
              : toolInputSchemas.replace_cart_item.parse(parsedArguments).replacementDishId;
            let candidate = recommendations.get(dishId) ?? activeSuggestions?.find(d => d.id === dishId);
            if (restaurantContext.menu?.dishes.some(d => d.id === dishId)) {
              const restaurantId = restaurantContext.menu.restaurant.id;
              const fresh = await tools.call("get_menu", { restaurantId });
              recordMenuResult(menuResultSchema.parse(fresh), restaurantId);
              candidate = recommendations.get(dishId);
            }
            if (!candidate || violations(candidate).length) {
              throw new HttpError(409, "That dish is unavailable or conflicts with your current limits. Please select a matching menu item.");
            }
          }
          toolResult = await tools.call(toolName, parsedArguments, requestedBudget);
          if (toolName === "preview_order") {
            const preview = z.object({ confirmationId: z.string().uuid(), etaMinutes: z.number() }).passthrough().parse(toolResult);
            if (shoppingCycle.maxEtaMinutes !== undefined && preview.etaMinutes > shoppingCycle.maxEtaMinutes) {
              throw new HttpError(409, `The cart ETA is ${preview.etaMinutes} minutes, above your ${shoppingCycle.maxEtaMinutes}-minute limit.`);
            }
            previewCreated = true;
            orderPreviewedInBatch = true;
            await query(
              `UPDATE chat_sessions SET pending_confirmation_id = $1, pending_high_value_amount = NULL, updated_at = now()
               WHERE id = $2 AND user_id = $3`,
              [preview.confirmationId, sessionId, user.id],
            );
            emit({ type: "preview", preview });
          }
          if (toolName === "get_menu") {
            const { restaurantId } = toolInputSchemas.get_menu.parse(parsedArguments);
            toolResult.filterSummary = recordMenuResult(menuResultSchema.parse(toolResult), restaurantId);
            toolResult.verifiedRestaurant = restaurantContext.selected;
            toolResult.eligibleDishIds = [...recommendations.keys()];
          }
          if (call.name === "add_to_cart" || call.name === "replace_cart_item") {
            cartMutated = true;
            cartBefore = await viewCart(user.id);
            emit({ type: "cart", cart: cartBefore });
          }
        } catch (error) {
          isError = true;
          toolResult = { error: error instanceof Error ? error.message : "The tool failed." };
        }
      } else {
        isError = true;
        toolResult = { error: `Unknown commerce tool "${call.name}".` };
      }

      if (!isError && call.name === "search_dishes") {
        recordDishSearchResult(toolResult);
      } else if (!isError && call.name === "search_restaurants") {
        restaurantContext.menu = undefined;
        restaurantContext.restaurants = openRestaurants(toolResult, searchCity);
        restaurantContext.selected = restaurantContext.restaurants.size === 1
          ? restaurantContext.restaurants.values().next().value : undefined;
      }

      if (isError && (call.name === "add_to_cart" || call.name === "replace_cart_item")) cancelReply ??= String(toolResult.error);
      emit({ type: "tool_result", name: call.name, result: toolResult, isError });
      const toolMessage: ChatMessage = {
        role: "tool",
        tool_call_id: call.id,
        name: call.name,
        content: JSON.stringify(toolResult),
      };
      messages.push(toolMessage);
      await saveMessage(sessionId, toolMessage);
    }

    if (cancelReply) return finishReply(cancelReply, toolCallCount);

    if (orderPreviewedInBatch || placementRequested) {
      const cart = await viewCart(user.id);
      if (placementRequested && !previewCreated && cart.items.length > 0) {
        await createPreview();
      }
      await sendCartPreview();
      break;
    }

    if (lastStep) {
      if (cartMutated) {
        await createPreview();
        await sendCartPreview();
        break;
      }
      if (menuSearchCompleted) {
        const { text, suggestions } = buildRecommendationReply();
        return finishReply(text, toolCallCount, suggestions);
      }
      return finishReply("I couldn't finish that request. Could you narrow it down?", toolCallCount);
    }
  }

  emit({
    type: "metrics",
    toolCalls: toolCallCount,
    promptTokens,
    completionTokens,
    latencyMs: Date.now() - startedAt,
  });
  emit({ type: "done" });
}

export async function runGenieTurn(
  input: { sessionId?: string | undefined; text: string },
  user: AuthenticatedUser,
  signal: AbortSignal,
  emit: (event: GenieEvent) => void,
): Promise<void> {
  return withUserLock(user.id, () => runGenieTurnUnlocked(input, user, signal, emit));
}
