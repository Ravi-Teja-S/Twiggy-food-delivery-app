import { z } from "zod";
import { cancelActiveCartAndPreview, previewOrder } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";
import { withUserLock } from "@/lib/db";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";

const previewSchema = z.object({
  budgetLimit: z.number().int().min(0).optional(),
});

export const POST = withUser(async (request, user) => {
  const input = await readJson(request, previewSchema);
  return Response.json(await previewOrder(user, input.budgetLimit));
});

export const DELETE = withUser(async (_request, user) =>
  Response.json(await withUserLock(user.id, () => cancelActiveCartAndPreview(user.id))),
);
