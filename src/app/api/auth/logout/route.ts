import { NextResponse } from "next/server";
import { expiredWebCookieHeader, isSameOriginMutation, revokeWebSession } from "@/lib/auth";
import { errorResponse, HttpError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginMutation(request)) {
    return errorResponse(new HttpError(403, "Cross-site sign-out requests are not allowed."));
  }
  await revokeWebSession(request);
  const response = NextResponse.json({ ok: true });
  response.headers.set("Set-Cookie", expiredWebCookieHeader());
  return response;
}
