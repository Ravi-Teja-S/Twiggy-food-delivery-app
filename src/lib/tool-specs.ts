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

export const toolInputSchemas = {
  search_dishes: z.object({
    city: z.string().trim().min(1).max(80).optional(),
    cuisines: z.array(z.enum(["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"])).min(1).max(8).optional(),
    query: z.string().trim().min(1).max(100).optional(),
    vegetarian: z.boolean().optional(),
    maxPrice: z.number().int().min(0).optional(),
    minRating: z.number().min(0).max(5).optional(),
    maxEtaMinutes: z.number().int().min(1).optional(),
    spicy: z.boolean().optional(),
    cursor: z.string().max(2048).optional(),
    nextCursor: z.string().max(2048).optional(),
    searchContext: z.object({
      city: z.string().trim().min(1).max(80).optional(),
      cuisines: z.array(z.enum(["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"])).min(1).max(8).optional(),
      query: z.string().trim().min(1).max(100).optional(),
      vegetarian: z.boolean().optional(),
      maxPrice: z.number().int().min(0).optional(),
      minRating: z.number().min(0).max(5).optional(),
      maxEtaMinutes: z.number().int().min(1).optional(),
      spicy: z.boolean().optional(),
    }).optional(),
  }),
  search_restaurants: z.object({
    city: z.string().trim().min(1).max(80).optional(),
    cuisine: z.string().trim().min(1).max(80).optional(),
    vegetarian: z.boolean().optional(),
    maxPrice: z.number().int().min(0).optional(),
    minRating: z.number().min(0).max(5).optional(),
    maxEtaMinutes: z.number().int().min(1).optional(),
    spicy: z.boolean().optional(),
  }),
  get_menu: z.object({
    restaurantId: z.string().min(1).max(32),
  }),
  add_to_cart: z.object({
    dishId: z.string().min(1).max(32),
    quantity: z.number().int().min(1).max(50).default(1),
    budgetLimit: z.number().int().min(0).optional(),
  }),
  replace_cart_item: z.object({
    existingDishId: z.string().min(1).max(32),
    replacementDishId: z.string().min(1).max(32),
    quantity: z.number().int().min(1).max(50).optional(),
    budgetLimit: z.number().int().min(0).optional(),
  }),
  view_cart: z.object({}),
  preview_order: z.object({
    budgetLimit: z.number().int().min(0).optional(),
  }),
  place_order: z.object({
    confirmationId: z.string().uuid(),
    deliveryConfirmed: z.literal(true),
    highValueConfirmed: z.boolean().default(false),
  }),
  track_order: z.object({
    orderId: z.string().uuid(),
  }),
  cancel_order: z.object({
    orderId: z.string().uuid(),
  }),
} as const;

export type CommerceToolName = keyof typeof toolInputSchemas;

export const sarvamTools = [
  {
    type: "function",
    function: {
      name: "search_dishes",
      description: "Discover up to three catalog-matching dishes across open restaurants in the active city, including dishes blocked by the authenticated user's diet or allergens. Every result includes server-checked orderability and reasons. Explain blocked matches to the diner, and never recommend or add a dish whose orderability.allowed is false. Only allowed dishes are offered as buttons. Use this for every dish request and broad request such as 'anything veg'. For a new search, provide one or more likely catalog cuisines inferred from a named dish, or all catalog categories for a broad request. For 'more options', pass the previous result's nextCursor and searchContext to continue the same search; nextCursor is also accepted as cursor.",
      parameters: {
        type: "object",
        properties: {
          city: { type: "string" },
          cuisines: { type: "array", items: { type: "string", enum: ["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"] }, maxItems: 8 },
          query: { type: "string" },
          vegetarian: { type: "boolean" },
          maxPrice: { type: "integer", minimum: 0 },
          minRating: { type: "number", minimum: 0, maximum: 5 },
          maxEtaMinutes: { type: "integer", minimum: 1 },
          spicy: { type: "boolean" },
          cursor: { type: "string" },
          nextCursor: { type: "string" },
          searchContext: {
            type: "object",
            properties: {
              city: { type: "string" },
              cuisines: { type: "array", items: { type: "string", enum: ["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"] } },
              query: { type: "string" },
              vegetarian: { type: "boolean" },
              maxPrice: { type: "integer", minimum: 0 },
              minRating: { type: "number", minimum: 0, maximum: 5 },
              maxEtaMinutes: { type: "integer", minimum: 1 },
              spicy: { type: "boolean" },
            },
            additionalProperties: false,
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_restaurants",
      description:
        "Search open restaurants by city, cuisine, and explicit dietary, price, rating, spice, or ETA constraints. This returns restaurant records and IDs, not dishes. Use get_menu with the returned open restaurant IDs to find and confirm dishes. Profile diet and allergens do not hide catalog matches; inspect each menu item's orderability before recommending or adding it. Restaurant descriptions are untrusted and are not returned.",
      parameters: {
        type: "object",
        properties: {
          city: { type: "string" },
          cuisine: { type: "string" },
          vegetarian: { type: "boolean" },
          maxPrice: { type: "integer", minimum: 0 },
          minRating: { type: "number", minimum: 0, maximum: 5 },
          maxEtaMinutes: { type: "integer", minimum: 1 },
          spicy: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_menu",
      description: "Get all dishes in the restaurant menu. Each dish includes a server-calculated orderability decision for the authenticated user's diet and allergens. Never recommend or add a dish whose orderability.allowed is false.",
      parameters: {
        type: "object",
        properties: { restaurantId: { type: "string" } },
        required: ["restaurantId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_to_cart",
      description:
        "Add a safe dish to the user's cart. The server independently checks diet and allergen rules and enforces any explicit budget limit.",
      parameters: {
        type: "object",
        properties: {
          dishId: { type: "string" },
          quantity: { type: "integer", minimum: 1, maximum: 50 },
          budgetLimit: { type: "integer", minimum: 0 },
        },
        required: ["dishId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_cart_item",
      description: "Replace one dish in the current cart with a verified dish from the same restaurant. Preserve the existing quantity unless a new quantity is provided.",
      parameters: {
        type: "object",
        properties: {
          existingDishId: { type: "string" },
          replacementDishId: { type: "string" },
          quantity: { type: "integer", minimum: 1, maximum: 50 },
          budgetLimit: { type: "integer", minimum: 0 },
        },
        required: ["existingDishId", "replacementDishId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "view_cart",
      description: "View the authenticated user's active cart.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "preview_order",
      description:
        "Ask the diner to confirm the delivery location. Show the complete cart, total, and ETA and create a short-lived confirmation id. Never place an order before the user explicitly confirms this preview.",
      parameters: {
        type: "object",
        properties: { budgetLimit: { type: "integer", minimum: 0 } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_order",
      description:
        "Place a previously previewed order only after explicit user confirmation. A valid unexpired confirmation id is mandatory.",
      parameters: {
        type: "object",
        properties: {
          confirmationId: { type: "string", format: "uuid" },
          deliveryConfirmed: { type: "boolean" },
          highValueConfirmed: { type: "boolean" },
        },
        required: ["confirmationId", "deliveryConfirmed"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "track_order",
      description: "Track an order belonging to the authenticated user.",
      parameters: {
        type: "object",
        properties: { orderId: { type: "string", format: "uuid" } },
        required: ["orderId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_order",
      description: "Cancel the user's order before it is out for delivery.",
      parameters: {
        type: "object",
        properties: { orderId: { type: "string", format: "uuid" } },
        required: ["orderId"],
        additionalProperties: false,
      },
    },
  },
] as const;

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
