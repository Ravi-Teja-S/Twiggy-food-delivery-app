import { quantityInput, resultingQuantity } from "./cart-edits";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  previewOrder,
  replaceCartItem,
  updateCartItemQuantity,
  searchDishes,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce";
import type { AuthenticatedUser } from "@/lib/types";

import { catalogCuisineTypes, dishSearchSchema, filters } from "./dish-search";
export { catalogCuisineTypes } from "./dish-search";

const budgetLimit = z.number().int().min(0).optional().describe("Explicit cap on the entire resulting cart in INR.");
const orderId = z.string().uuid().describe("Exact order UUID from order history or placement. Ask if ambiguous. Never use a cart or preview ID.");
export const toolInputSchemas = {
  search_dishes: dishSearchSchema,
  search_restaurants: z.object({
    ...filters,
    restaurantName: z.string().trim().min(1).max(120).optional().describe("Full or partial restaurant name. Omit branch numbers unless provided. Do not infer cuisine from the name."),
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
  update_cart_quantity: quantityInput,
  remove_cart_item: z.strictObject({
    dishId: z.string().trim().min(1).max(32).describe("Exact cart.items[].id from view_cart. Removes all units of this dish."),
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
  search_dishes: `Find dishes across open menus. Show up to three dishes with name, restaurantName, price in INR and etaMinutes. For a named query, label exactMatch=false as an alternative. ${safety} If dishes is empty, explain the filters and ask what to change. For more, copy searchContext fields to the top level and set cursor to nextCursor. Stop when nextCursor is null. Drop cursor when changing filters. Wait for selection.`,
  search_restaurants: "Find open restaurants. For a named restaurant or opening status use restaurantName alone, regardless of cuisine. If absent, say you could not verify it as open. Use the result's id for get_menu only when the diner wants the menu.",
  get_menu: `Read restaurant and its full dishes array. Check restaurant.isOpen and reapply search filters. prepMinutes excludes travel. ${safety}`,
  add_to_cart: `Only after the diner selects a previewed dish and asks to add it. Never retry blindly. ${cartResult} Ask whether to browse more or check out.`,
  update_cart_quantity: `Change one existing dish on explicit request. Read view_cart first. Use the observed expectedQuantity. Never retry a stale edit. Ask if ambiguous. ${cartResult}`,
  remove_cart_item: `Only remove a whole dish on explicit request. Use view_cart first and ask if ambiguous. Never use for a partial decrease. ${cartResult}`,
  replace_cart_item: `Only for a requested swap. First view_cart and verify the replacement on the same menu. ${cartResult}`,
  view_cart: `Read current items, unit prices, diet, spice, prep time and listed allergens for questions or before edits. Never infer unlisted ingredients or allergy safety. Empty items means no order to preview. ${cartResult}`,
  preview_order: "Review checkout without placing an order. Show restaurantName, items with quantities, totalAmount in INR, etaMinutes and deliveryLocation (address and city). Ask for explicit approval. If requiresAdditionalConfirmation, ask separately for additional approval. Refresh after expiry or any cart or destination change.",
  place_order: "Submit only after explicit approval of the exact preview and destination. Report placement only on status PLACED. Share id, restaurantName, totalAmount and etaMinutes. Never retry blindly.",
  track_order: "Read status and updatedAt for the selected order. etaMinutes is the original estimate, not a countdown. Do not infer live location.",
  cancel_order: "Only for an explicit cancellation request identifying one order before dispatch. Report cancellation only on status CANCELLED with the requested id. Do not promise a refund.",
} satisfies Record<CommerceToolName, string>;

// Cart additions and placement belong to the UI and server approval flow.
const chatTools = [
  "search_dishes", "search_restaurants", "get_menu", "add_to_cart", "replace_cart_item", "remove_cart_item", "update_cart_quantity",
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

export async function executeCartTool(
  name: "view_cart" | "remove_cart_item" | "update_cart_quantity",
  rawInput: unknown,
  user: AuthenticatedUser,
  snapshot?: string,
) {
  if (name === "view_cart") {
    toolInputSchemas.view_cart.parse(rawInput);
    return { cart: await viewCart(user.id) };
  }
  const expected = snapshot === undefined ? {} : { snapshot };
  if (name === "remove_cart_item") {
    const { dishId } = toolInputSchemas.remove_cart_item.parse(rawInput);
    return { cart: await updateCartItemQuantity(user, dishId, 0, expected) };
  }
  const input = quantityInput.parse(rawInput);
  return { cart: await updateCartItemQuantity(user, input.dishId, resultingQuantity(input), {
    ...expected, expectedQuantity: input.expectedQuantity, budgetLimit: input.budgetLimit,
  }) };
}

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
      return searchDishes(user, input);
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
    case "remove_cart_item":
    case "update_cart_quantity":
    case "view_cart":
      return executeCartTool(name, rawInput, user);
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
