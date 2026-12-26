import { z } from "zod";
import { withUser } from "@/lib/api-handler";
import { revokeSession } from "@/lib/auth";
import { HttpError, readJson } from "@/lib/http";

const target = z.strictObject({ sessionId: z.uuid() });

export const DELETE = withUser(async (request, user) => {
  const { sessionId } = await readJson(request, target);
  if (!await revokeSession(user.id, sessionId)) {
    throw new HttpError(404, "Session not found.");
  }
  return new Response(null, { status: 204 });
});
