import { withUser } from "@/lib/api-handler";
import { cancelOrder, trackOrder } from "@/lib/commerce";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return withUser(async (_request, user) => Response.json(await trackOrder(user.id, id)))(request);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return withUser(async (_request, user) => Response.json(await cancelOrder(user.id, id)))(request);
}
