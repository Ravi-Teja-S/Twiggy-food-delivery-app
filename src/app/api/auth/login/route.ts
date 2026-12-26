import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { createWebSession, isSameOriginMutation, webCookieHeader } from "@/lib/auth";
import { query } from "@/lib/db";
import { errorResponse, HttpError, readJson } from "@/lib/http";
import { loginSchema } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isSameOriginMutation(request)) throw new HttpError(403, "Cross-site sign-in requests are not allowed.");
    const input = await readJson(request, loginSchema);
    const result = await query<{ id: string; email: string; password_hash: string }>(
      "SELECT id, email, password_hash FROM users WHERE lower(email) = lower($1)",
      [input.email],
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
      throw new HttpError(401, "Email or password is incorrect.");
    }
    const response = NextResponse.json({ ok: true });
    response.headers.set("Set-Cookie", webCookieHeader(await createWebSession(user.id)));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
