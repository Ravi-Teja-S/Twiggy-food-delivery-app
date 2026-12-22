import { withUser } from "@/lib/api-handler";
import { listOrders } from "@/lib/commerce";

export const runtime = "nodejs";

export const GET = withUser(async (_request, user) =>
  Response.json({ orders: await listOrders(user.id) }),
);
