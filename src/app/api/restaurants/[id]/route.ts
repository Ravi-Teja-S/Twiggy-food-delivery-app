import { getRestaurantDetails } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return withUser(async () => Response.json(await getRestaurantDetails(id)))(request);
}
