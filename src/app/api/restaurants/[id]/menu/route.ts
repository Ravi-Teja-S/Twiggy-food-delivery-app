import { getMenu } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return withUser(async (_request, user) => Response.json(await getMenu(id, user)))(request);
}
