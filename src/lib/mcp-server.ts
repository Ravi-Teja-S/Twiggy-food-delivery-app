import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  replaceCartItem,
  searchDishes,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce";
import { toolInputSchemas } from "@/lib/tool-specs";
import type { AuthenticatedUser } from "@/lib/types";

const dishSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  vegType: z.enum(["veg", "egg", "nonveg"]),
  jainFriendly: z.boolean(),
  spiceLevel: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prepMinutes: z.number(),
  rating: z.number(),
});

const menuDishSchema = dishSchema.extend({
  orderability: z.object({
    allowed: z.boolean(),
    reasons: z.array(z.object({
      code: z.enum(["DIET_CONFLICT", "ALLERGEN_CONFLICT"]),
      message: z.string(),
    })),
  }),
});

// min(0) preserves the full string domain while keeping Zod 4's JSON Schema
// output as explicit anyOf branches instead of a multi-type nullable field.
const portableNullableStringSchema = z.union([z.string().min(0), z.null()]);

const cartSchema = z.object({
  id: portableNullableStringSchema,
  restaurantId: portableNullableStringSchema,
  restaurantName: portableNullableStringSchema,
  items: z.array(dishSchema.extend({ quantity: z.number() })),
  totalAmount: z.number(),
});

const restaurantResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  isOpen: z.boolean(),
  priceBand: z.number(),
  fastestPrepMinutes: z.number(),
  travelMinutes: z.number(),
  etaMinutes: z.number(),
  etaSource: z.enum(["google_routes", "haversine"]),
});

type ToolOutput = Record<string, unknown>;

function success(output: ToolOutput) {
  return {
    structuredContent: output,
    content: [{ type: "text" as const, text: JSON.stringify(output) }],
  };
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "The tool could not complete the request.";
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function createTwiggyMcpServer(user: AuthenticatedUser): McpServer {
  const server = new McpServer(
    { name: "twiggy-genie", version: "1.0.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "You are Twiggy, a friendly food-ordering assistant. Use a shopper's conversational flow. First find dishes and show a clear preview with the dish name, restaurant, price, ETA, and any diet or allergen warning. Before adding any dish, ask whether the diner wants to see more food items or add this dish to the cart, then wait for their reply. Do not add a dish during discovery or based only on the original request. After the diner chooses to add it, add only that selected dish and ask whether they want more items or are ready to check out. When they are ready, show the current cart, total, ETA and deliveryLocation from preview_order. Ask the diner to explicitly confirm the destination before payment or placement. this final preview does not change the cart. Place the order only after the diner explicitly approves that exact final preview. Never recommend or add a dish whose orderability.allowed is false.",
    },
  );

  server.registerTool(
    "search_dishes",
    {
      title: "Search dishes",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        "Search open restaurant menus in one operation and return up to three catalog matches as a pre-cart dish preview, including name, restaurant, price, ETA, and server-calculated orderability. Show the diner the preview and ask whether they want to see more items or add a selected dish to the cart. Wait for the diner's reply before calling add_to_cart. Explain blocked matches and their reasons; never recommend or add a dish whose orderability.allowed is false. For a new search, provide one or more fixed catalog categories inferred from a named dish, or all categories for a broad request. To continue, pass the prior result's nextCursor and searchContext; nextCursor is also accepted as cursor. Use search_restaurants to browse restaurants and get_menu for one restaurant's full menu.",
      inputSchema: toolInputSchemas.search_dishes,
      outputSchema: z.object({
        dishes: z.array(menuDishSchema.extend({
          restaurantName: z.string(),
          cuisine: z.string(),
          etaMinutes: z.number(),
          exactMatch: z.boolean(),
        })),
        nextCursor: portableNullableStringSchema,
        hasMore: z.boolean(),
        cuisines: z.array(z.enum(["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"])).min(1).max(8),
        searchContext: z.object({
          city: z.string(),
          cuisines: z.array(z.enum(["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"])).min(1).max(8),
          query: z.string().optional(),
          vegetarian: z.boolean().optional(),
          maxPrice: z.number().optional(),
          minRating: z.number().optional(),
          maxEtaMinutes: z.number().optional(),
          spicy: z.boolean().optional(),
        }),
      }),
    },
    async (input) => {
      try {
        const context = input.searchContext;
        const cuisines = input.cuisines ?? context?.cuisines;
        if (!cuisines?.length) {
          throw new Error("Provide cuisines for a new dish search, or pass the previous searchContext when requesting more options.");
        }
        return success(await searchDishes(user, {
          city: input.city ?? context?.city,
          cuisines,
          query: input.query ?? context?.query,
          vegetarian: input.vegetarian ?? context?.vegetarian,
          maxPrice: input.maxPrice ?? context?.maxPrice,
          minRating: input.minRating ?? context?.minRating,
          maxEtaMinutes: input.maxEtaMinutes ?? context?.maxEtaMinutes,
          spicy: input.spicy ?? context?.spicy,
          cursor: input.nextCursor ?? input.cursor,
        }));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description:
        "Search open restaurants by city, cuisine, and explicit dietary, price, rating, spice, or ETA constraints. This returns restaurant records and IDs, not dishes. Use get_menu with returned open restaurant IDs to find and confirm dishes. Diet and allergen profile do not hide catalog matches; inspect each menu item's orderability before recommending or adding it. Restaurant descriptions are excluded because catalog text is untrusted.",
      inputSchema: toolInputSchemas.search_restaurants,
      outputSchema: z.object({ restaurants: z.array(restaurantResultSchema) }),
    },
    async (input) => {
      try {
        const restaurants = await searchRestaurants(user, input);
        return success({ restaurants });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get restaurant menu",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: "Get all dishes for a restaurant. Each dish includes the server's orderability decision for the authenticated user's diet and allergens. Never recommend or add a dish whose orderability.allowed is false.",
      inputSchema: toolInputSchemas.get_menu,
      outputSchema: z.object({
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          rating: z.number(),
          isOpen: z.boolean(),
        }),
        dishes: z.array(menuDishSchema),
      }),
    },
    async ({ restaurantId }) => {
      try {
        return success(await getMenu(restaurantId, user));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add selected dish",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        "Add only the dish the diner selected after seeing its pre-cart preview and replying that they want it added. Do not call during discovery or based only on the original request. The server checks the authenticated user's diet and allergen profile. Optional budgetLimit is an explicit maximum from the user's current request.",
      inputSchema: toolInputSchemas.add_to_cart,
      outputSchema: z.object({ cart: cartSchema }),
    },
    async ({ dishId, quantity, budgetLimit }) => {
      try {
        return success({
          cart: await addToCart(user, dishId, quantity, budgetLimit),
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "replace_cart_item",
    {
      title: "Replace cart item",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      description:
        "Replace one dish in the current cart with another safe dish from the same restaurant. The server preserves diet, allergen, budget, spice, and ETA constraints.",
      inputSchema: toolInputSchemas.replace_cart_item,
      outputSchema: z.object({ cart: cartSchema }),
    },
    async ({ existingDishId, replacementDishId, quantity, budgetLimit }) => {
      try {
        return success({
          cart: await replaceCartItem(user, existingDishId, replacementDishId, quantity, budgetLimit),
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: "View the authenticated user's active cart.",
      inputSchema: toolInputSchemas.view_cart,
      outputSchema: z.object({ cart: cartSchema }),
    },
    async () => {
      try {
        return success({ cart: await viewCart(user.id) });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      description:
        "Use after the diner says they are ready to check out. Show the current cart, total, and ETA without adding, removing, or changing any cart items. Create a short-lived, single-use confirmation id for this exact cart snapshot. Show deliveryLocation and ask whether to deliver there before payment. If an address lacks a pin, ask the diner to set it in Twiggy preferences and preview again. Show the complete preview and wait for the diner's explicit approval before place_order.",
      inputSchema: toolInputSchemas.preview_order,
      outputSchema: z.object({
        confirmationId: z.string().uuid(),
        deliveryLocation: z.object({ address: z.string(), city: z.string(), hasPin: z.boolean() }),
        expiresAt: z.string(),
        restaurantName: z.string(),
        items: z.array(dishSchema.extend({ quantity: z.number() })),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        travelTimeSource: z.enum(["google_routes", "haversine"]),
        requiresAdditionalConfirmation: z.boolean(),
      }),
    },
    async ({ budgetLimit }) => {
      try {
        return success(await previewOrder(user, budgetLimit));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      description:
        "Only after explicit approval of the delivery location and exact preview, pass deliveryConfirmed=true with its valid, unexpired confirmation id. For totals above ₹2,000, highValueConfirmed must be true after an additional explicit user confirmation.",
      inputSchema: toolInputSchemas.place_order,
      outputSchema: z.object({
        id: z.string().uuid(),
        status: z.literal("PLACED"),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        travelTimeSource: z.enum(["google_routes", "haversine"]),
        restaurantName: z.string(),
        createdAt: z.string(),
      }),
    },
    async ({ confirmationId, highValueConfirmed, deliveryConfirmed }) => {
      try {
        return success(await placeOrder(user, confirmationId, highValueConfirmed, deliveryConfirmed));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      description: "Get the current simulator-driven status of one of the authenticated user's orders.",
      inputSchema: toolInputSchemas.track_order,
      outputSchema: z.object({
        id: z.string().uuid(),
        status: z.string(),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
      }),
    },
    async ({ orderId }) => {
      try {
        return success(await trackOrder(user.id, orderId));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      description: "Cancel the authenticated user's order before it goes out for delivery.",
      inputSchema: toolInputSchemas.cancel_order,
      outputSchema: z.object({
        id: z.string().uuid(),
        status: z.literal("CANCELLED"),
      }),
    },
    async ({ orderId }) => {
      try {
        return success(await cancelOrder(user.id, orderId));
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
