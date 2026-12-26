import { z } from "zod";
import { addToCart, viewCart } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";

const addSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  budgetLimit: z.number().int().min(0).optional(),
  replaceExistingRestaurant: z.boolean().default(false),
  expectedExistingRestaurantId: z.string().min(1).optional(),
});

export const GET = withUser(async (_request, user) =>
  Response.json({ cart: await viewCart(user.id) }),
);

export const POST = withUser(async (request, user) => {
  const input = await readJson(request, addSchema);
  return Response.json({
    cart: await addToCart(
      user,
      input.dishId,
      input.quantity,
      input.budgetLimit,
      input.replaceExistingRestaurant,
      input.expectedExistingRestaurantId,
    ),
  });
});
