import { z } from "zod";
import { updateCartItemQuantity } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";

const quantitySchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

type RouteContext = { params: Promise<{ dishId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { dishId } = await context.params;
  return withUser(async (authorizedRequest, user) => {
    const input = await readJson(authorizedRequest, quantitySchema);
    return Response.json({
      cart: await updateCartItemQuantity(user, dishId, input.quantity),
    });
  })(request);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { dishId } = await context.params;
  return withUser(async (_authorizedRequest, user) => Response.json({
    cart: await updateCartItemQuantity(user, dishId, 0),
  }))(request);
}
