import { getAuthenticatedUser } from "@/lib/auth";
import { errorResponse, HttpError } from "@/lib/http";
import type { AuthenticatedUser } from "@/lib/types";

export function withUser(
  handler: (request: Request, user: AuthenticatedUser) => Promise<Response>,
) {
  return async (request: Request): Promise<Response> => {
    try {
      const user = await getAuthenticatedUser(request);
      if (!user) {
        throw new HttpError(401, "A valid bearer token is required.");
      }
      return await handler(request, user);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
