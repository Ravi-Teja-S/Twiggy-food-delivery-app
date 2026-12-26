import { z } from "zod";
import { withUser } from "@/lib/api-handler";
import { placeOrder } from "@/lib/commerce";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";

const placeSchema = z.object({
  confirmationId: z.string().uuid(),
  deliveryConfirmed: z.literal(true),
  highValueConfirmed: z.boolean().default(false),
});

export const POST = withUser(async (request, user) => {
  const input = await readJson(request, placeSchema);
  return Response.json(await placeOrder(user, input.confirmationId, input.highValueConfirmed, input.deliveryConfirmed), {
    status: 201,
  });
});
