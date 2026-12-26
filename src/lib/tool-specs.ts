import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  previewOrder,
  replaceCartItem,
  searchDishes,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce";
import type { AuthenticatedUser } from "@/lib/types";

export const catalogCuisineTypes = ["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"] as const;

const filters = {
  city: z.string().trim().min(1).max(80).optional().describe("Browse city. Omit for active city. Browsing does not change delivery city."),
  vegetarian: z.boolean().optional().describe("True for veg only. False or omitted allows all types, including egg."),
  maxPrice: z.number().int().min(0).optional().describe("Inclusive unit price ceiling in INR, independent of quantity."),
  minRating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating out of five."),
  maxEtaMinutes: z.number().int().min(1).optional().describe("Maximum estimated preparation plus travel minutes."),
  spicy: z.boolean().optional().describe("True for spice level >=3, false for <=2. Omit for either."),
};
const dishFilters = {
  ...filters,
  cuisines: z.array(z.enum(catalogCuisineTypes)).min(1).max(8).optional().describe("Required for fresh searches. Infer likely categories for a dish, or send all eight for broad requests."),
  equivalentNames: z.array(z.string().trim().min(1).max(80)).max(4).optional().describe("Other spellings or regional names for the SAME dish only. Keep all requested variants and ingredients."),
  similarDishes: z.array(z.string().trim().min(1).max(80)).max(4).optional().describe("Closest distinct dish names in preference order. Only used when no name or equivalent matches. Prefer specific menu names. Never list a cuisine or generic ingredient."),
  query: z.string().trim().min(1).max(100).optional().describe("Extract only the dish from any script or mixed-language request. Use its common Romanised menu spelling. Omit for broad browsing."),
};
const budgetLimit = z.number().int().min(0).optional().describe("Explicit cap on the entire resulting cart in INR.");
const orderId = z.string().uuid().describe("Exact order UUID from order history or placement. Ask if ambiguous. Never use a cart or preview ID.");
const cursor = z.string().max(2048).optional();

export const toolInputSchemas = {
  search_dishes: z.object({
    ...dishFilters,
    cursor: cursor.describe("Alias for nextCursor. Send only one."),
    nextCursor: cursor.describe("Copy the last page token unchanged with its searchContext only for more results."),
    searchContext: z.object(dishFilters).optional().describe("Copy the previous searchContext unchanged for pagination. Omit it and both cursor fields when filters change."),
  }),
  search_restaurants: z.object({
    ...filters,
    cuisine: z.string().trim().min(1).max(80).optional().describe("One cuisine. Omit to browse across cuisines."),
  }),
  get_menu: z.object({
    restaurantId: z.string().min(1).max(32).describe("Copy restaurants[].id from an open search result."),
  }),
  add_to_cart: z.object({
    dishId: z.string().min(1).max(32).describe("Selected allowed dishes[].id."),
    quantity: z.number().int().min(1).max(50).default(1).describe("Units to add to the current count. Defaults to one."),
    budgetLimit,
  }),
  replace_cart_item: z.object({
    existingDishId: z.string().min(1).max(32).describe("Current cart.items[].id to remove."),
    replacementDishId: z.string().min(1).max(32).describe("Allowed dishes[].id from the same restaurant."),
    quantity: z.number().int().min(1).max(50).optional().describe("Replacement quantity. Omit to preserve the original count."),
    budgetLimit,
  }),
  view_cart: z.object({}),
  preview_order: z.object({ budgetLimit }),
  place_order: z.object({
    confirmationId: z.string().uuid().describe("Single-use confirmationId from the latest approved, unchanged, unexpired preview."),
    deliveryConfirmed: z.literal(true).describe("True only after explicit approval of this preview and destination."),
    highValueConfirmed: z.boolean().default(false).describe("Set true only after separate explicit approval when requiresAdditionalConfirmation is true."),
  }),
  track_order: z.object({ orderId }),
  cancel_order: z.object({ orderId }),
} as const;

export type CommerceToolName = keyof typeof toolInputSchemas;

const safety = "Explain blocked matches using orderability.reasons[].message. Offer only dishes with orderability.allowed=true.";
const cartResult = "Read cart.items (price per unit, quantity) and cart.totalAmount in INR from the result. Any change invalidates earlier previews.";

export const toolDescriptions = {
  search_dishes: `Find dishes across open menus. Show up to three dishes with name, restaurantName, price in INR and etaMinutes. For a named query, label exactMatch=false as an alternative. ${safety} If dishes is empty, explain the filters and ask what to change. Continue only with hasMore=true and a non-null nextCursor plus searchContext. Wait for selection.`,
  search_restaurants: "Browse restaurants. Show restaurants[].name, cuisine, rating and etaMinutes. Use an open result's id for get_menu. Recheck individual dishes against preferences.",
  get_menu: `Read restaurant and its full dishes array. Check restaurant.isOpen and reapply search filters. prepMinutes excludes travel. ${safety}`,
  add_to_cart: `Only after the diner selects a previewed dish and asks to add it. Never retry blindly. ${cartResult} Ask whether to browse more or check out.`,
  replace_cart_item: `Only for a requested swap. First view_cart and verify the replacement on the same menu. ${cartResult}`,
  view_cart: `Read the current cart before edits or checkout. Empty items means no order to preview. ${cartResult}`,
  preview_order: "Review checkout without placing an order. Show restaurantName, items with quantities, totalAmount in INR, etaMinutes and deliveryLocation (address and city). Ask for explicit approval. If requiresAdditionalConfirmation, ask separately for additional approval. Refresh after expiry or any cart or destination change.",
  place_order: "Submit only after explicit approval of the exact preview and destination. Report placement only on status PLACED. Share id, restaurantName, totalAmount and etaMinutes. Never retry blindly.",
  track_order: "Read status and updatedAt for the selected order. etaMinutes is the original estimate, not a countdown. Do not infer live location.",
  cancel_order: "Only for an explicit cancellation request identifying one order before dispatch. Report cancellation only on status CANCELLED with the requested id. Do not promise a refund.",
} satisfies Record<CommerceToolName, string>;

// Cart additions and placement belong to the UI and server approval flow.
const chatTools = [
  "search_dishes", "search_restaurants", "get_menu", "replace_cart_item",
  "view_cart", "preview_order", "track_order", "cancel_order",
] as const satisfies readonly CommerceToolName[];

export const sarvamTools = chatTools.map((name) => {
  const schema = name === "search_restaurants"
    ? toolInputSchemas.search_restaurants.extend({ cuisine: z.enum(catalogCuisineTypes).optional().describe("One catalog cuisine or omit.") })
    : toolInputSchemas[name];
  const parameters = z.toJSONSchema(schema, { io: "input", target: "draft-7" });
  delete parameters.$schema;
  return {
    type: "function",
    function: { name, description: toolDescriptions[name], parameters: { ...parameters, additionalProperties: false } },
  };
});

export async function executeAgentTool(
  name: CommerceToolName,
  rawInput: unknown,
  user: AuthenticatedUser,
  requestedBudget?: number,
  onPreview?: (preview: Awaited<ReturnType<typeof previewOrder>>) => Promise<void>,
): Promise<Record<string, unknown>> {
  switch (name) {
    case "search_dishes": {
      const input = toolInputSchemas.search_dishes.parse(rawInput);
      const context = input.searchContext;
      const cuisines = input.cuisines ?? context?.cuisines;
      if (!cuisines?.length) {
        throw new Error("Provide cuisines for a new dish search, or pass the previous searchContext when requesting more options.");
      }
      return searchDishes(user, {
        city: input.city ?? context?.city,
        cuisines,
        query: input.query ?? context?.query,
        equivalentNames: input.equivalentNames ?? context?.equivalentNames,
        similarDishes: input.similarDishes ?? context?.similarDishes,
        vegetarian: input.vegetarian ?? context?.vegetarian,
        maxPrice: input.maxPrice ?? context?.maxPrice,
        minRating: input.minRating ?? context?.minRating,
        maxEtaMinutes: input.maxEtaMinutes ?? context?.maxEtaMinutes,
        spicy: input.spicy ?? context?.spicy,
        cursor: input.nextCursor ?? input.cursor,
      });
    }
    case "search_restaurants": {
      const input = toolInputSchemas.search_restaurants.parse(rawInput);
      const restaurants = await searchRestaurants(user, input);
      return { restaurants };
    }
    case "get_menu": {
      const input = toolInputSchemas.get_menu.parse(rawInput);
      return getMenu(input.restaurantId, user);
    }
    case "add_to_cart": {
      const input = toolInputSchemas.add_to_cart.parse(rawInput);
      const budgetLimit = requestedBudget ?? input.budgetLimit;
      return {
        cart: await addToCart(user, input.dishId, input.quantity, budgetLimit),
      };
    }
    case "replace_cart_item": {
      const input = toolInputSchemas.replace_cart_item.parse(rawInput);
      const budgetLimit = requestedBudget ?? input.budgetLimit;
      return {
        cart: await replaceCartItem(
          user,
          input.existingDishId,
          input.replacementDishId,
          input.quantity,
          budgetLimit,
        ),
      };
    }
    case "view_cart":
      toolInputSchemas.view_cart.parse(rawInput);
      return { cart: await viewCart(user.id) };
    case "preview_order": {
      const input = toolInputSchemas.preview_order.parse(rawInput);
      const preview = await previewOrder(user, requestedBudget ?? input.budgetLimit);
      await onPreview?.(preview);
      return preview;
    }
    case "place_order":
      toolInputSchemas.place_order.parse(rawInput);
      throw new Error("Genie cannot place an order from a model tool call. The user must confirm the preview explicitly.");
    case "track_order": {
      const input = toolInputSchemas.track_order.parse(rawInput);
      return trackOrder(user.id, input.orderId);
    }
    case "cancel_order": {
      const input = toolInputSchemas.cancel_order.parse(rawInput);
      return cancelOrder(user.id, input.orderId);
    }
  }
}
