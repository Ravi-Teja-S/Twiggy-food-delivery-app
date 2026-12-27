import { NextResponse } from "next/server";
import { expiredWebCookieHeader, isSameOriginMutation, revokeWebSession } from "@/lib/auth";
import { errorResponse, HttpError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginMutation(request)) {
    return errorResponse(new HttpError(403, "Cross-site sign-out requests are not allowed."));
  }
  if (request.headers.has("authorization")) {
    return errorResponse(new HttpError(401, "Sign-out requires a browser session only."));
  }
  const sessionId = request.headers.get("x-twiggy-session");
  if (!sessionId || !await revokeWebSession(request, sessionId)) {
    return errorResponse(new HttpError(409, "The browser session has changed."));
  }
  const response = NextResponse.json({ ok: true });
  response.headers.set("Set-Cookie", expiredWebCookieHeader());
  return response;
}
