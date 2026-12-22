import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { createAccessToken } from "@/lib/auth";
import { query } from "@/lib/db";
import { errorResponse, HttpError, readJson } from "@/lib/http";
import { loginSchema } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const input = await readJson(request, loginSchema);
    const result = await query<{ id: string; email: string; password_hash: string }>(
      "SELECT id, email, password_hash FROM users WHERE lower(email) = lower($1)",
      [input.email],
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
      throw new HttpError(401, "Email or password is incorrect.");
    }
    return NextResponse.json({ token: await createAccessToken(user) });
  } catch (error) {
    return errorResponse(error);
  }
}
