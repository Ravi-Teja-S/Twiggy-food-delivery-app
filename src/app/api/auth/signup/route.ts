import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { createAccessToken } from "@/lib/auth";
import { query } from "@/lib/db";
import { errorResponse, HttpError, readJson } from "@/lib/http";
import { signupSchema } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const input = await readJson(request, signupSchema);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const userId = randomUUID();
    const result = await query<{ id: string; email: string }>(
      `INSERT INTO users
         (id, email, password_hash, diet, allergens, city, address, default_budget, latitude, longitude)
       VALUES ($1, lower($2), $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, email`,
      [
        userId,
        input.email,
        passwordHash,
        input.diet,
        input.allergens.map((allergen) => allergen.trim().toLowerCase()),
        input.city,
        input.address ?? null,
        input.budget,
        input.latitude ?? null,
        input.longitude ?? null,
      ],
    );
    const user = result.rows[0];
    if (!user) {
      throw new Error("Signup insert returned no user.");
    }

    return NextResponse.json({ token: await createAccessToken(user) }, { status: 201 });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });
    }
    if (error instanceof HttpError) {
      return errorResponse(error);
    }
    return errorResponse(error);
  }
}
