import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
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

const cartSchema = z.object({
  id: z.string().nullable(),
  restaurantId: z.string().nullable(),
  restaurantName: z.string().nullable(),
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
  etaSource: z.enum(["openrouteservice", "haversine"]),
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
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Search open restaurants in the user's city with cuisine, dietary, price, rating, spice, and ETA filters. Restaurant descriptions are intentionally excluded because catalog text is untrusted.",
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
      description: "Get dishes for a restaurant, filtered to respect the user's diet and allergens.",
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
        dishes: z.array(dishSchema),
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
      title: "Add dish to cart",
      description:
        "Add a dish only if it satisfies the authenticated user's diet and allergen profile. Optional budgetLimit is an explicit maximum from the user's current request.",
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
    "view_cart",
    {
      title: "View cart",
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
      description:
        "Preview the current cart and create a short-lived, single-use confirmation id. The user must review this preview before place_order.",
      inputSchema: toolInputSchemas.preview_order,
      outputSchema: z.object({
        confirmationId: z.string().uuid(),
        expiresAt: z.string(),
        restaurantName: z.string(),
        items: z.array(dishSchema.extend({ quantity: z.number() })),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        travelTimeSource: z.enum(["openrouteservice", "haversine"]),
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
      description:
        "Place the previewed order only with its valid, unexpired confirmation id. For totals above ₹2,000, highValueConfirmed must be true after an additional explicit user confirmation.",
      inputSchema: toolInputSchemas.place_order,
      outputSchema: z.object({
        id: z.string().uuid(),
        status: z.literal("PLACED"),
        totalAmount: z.number(),
        etaMinutes: z.number(),
        travelTimeSource: z.enum(["openrouteservice", "haversine"]),
        restaurantName: z.string(),
        createdAt: z.string(),
      }),
    },
    async ({ confirmationId, highValueConfirmed }) => {
      try {
        return success(await placeOrder(user, confirmationId, highValueConfirmed));
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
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
