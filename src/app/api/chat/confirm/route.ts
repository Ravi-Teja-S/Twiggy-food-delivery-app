import { z } from "zod";
import { confirmChatOrder } from "@/lib/agent";
import { withUser } from "@/lib/api-handler";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";

const confirmSchema = z.object({
  sessionId: z.string().uuid(),
  highValueConfirmed: z.boolean().default(false),
});

export const POST = withUser(async (request, user) => {
  const input = await readJson(request, confirmSchema);
  return Response.json(
    await confirmChatOrder(input.sessionId, user, input.highValueConfirmed),
    { status: 201 },
  );
});
