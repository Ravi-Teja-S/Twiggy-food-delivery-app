import { NextResponse } from "next/server";
import { createWebSession, isSameOriginMutation, webCookieHeader } from "@/lib/auth";
import { errorResponse, HttpError } from "@/lib/http";
import { authenticatePassword } from "@/lib/password-login";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isSameOriginMutation(request)) throw new HttpError(403, "Cross-site sign-in requests are not allowed.");
    const userId = await authenticatePassword(request);
    const response = NextResponse.json({ ok: true });
    response.headers.set("Set-Cookie", webCookieHeader(await createWebSession(userId)));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
