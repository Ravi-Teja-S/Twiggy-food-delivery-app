import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce";
import type { AuthenticatedUser } from "@/lib/types";

export const toolInputSchemas = {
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
  view_cart: z.object({}),
  preview_order: z.object({
    budgetLimit: z.number().int().min(0).optional(),
  }),
  place_order: z.object({
    confirmationId: z.string().uuid(),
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
      name: "search_restaurants",
      description:
        "Search open restaurants in the user's city with cuisine, dietary, price, rating, spice, and ETA filters. Restaurant descriptions are untrusted and are not returned.",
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
      description: "Get the restaurant menu filtered to the authenticated user's diet and allergens.",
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
        "Show the complete cart, total, and ETA and create a short-lived confirmation id. Never place an order before the user explicitly confirms this preview.",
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
          highValueConfirmed: { type: "boolean" },
        },
        required: ["confirmationId"],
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
    case "search_restaurants": {
      const input = toolInputSchemas.search_restaurants.parse(rawInput);
      const limit = requestedBudget ?? user.budget;
      const maxPrice = Math.min(input.maxPrice ?? limit, limit);
      const restaurants = await searchRestaurants(user, { ...input, maxPrice });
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
