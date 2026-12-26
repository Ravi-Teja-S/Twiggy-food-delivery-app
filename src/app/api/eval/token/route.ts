import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { createMcpSession } from "@/lib/auth";
import { inTransaction } from "@/lib/db";
import { errorResponse, readJson } from "@/lib/http";
import { evalProfileSchema } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const profile = await readJson(request, evalProfileSchema);
    const id = randomUUID();
    const email = `eval+${id}@twiggy.test`;
    const passwordHash = await bcrypt.hash(randomUUID(), 10);
    const token = await inTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (id, email, password_hash, diet, allergens, city, default_budget)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, email, passwordHash, profile.diet, profile.allergens.map((allergen) => allergen.trim().toLowerCase()), profile.city, profile.budget],
      );
      return createMcpSession(id, client);
    });
    return NextResponse.json({ token }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
