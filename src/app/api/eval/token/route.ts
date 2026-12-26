import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { createOpaqueCredential, credentialDigest } from "@/lib/auth";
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
    const token = createOpaqueCredential();
    await inTransaction(async (client) => {
      await client.query(
        `INSERT INTO users (id, email, password_hash, diet, allergens, city, default_budget)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, email, passwordHash, profile.diet, profile.allergens.map((allergen) => allergen.trim().toLowerCase()), profile.city, profile.budget],
      );
      await client.query(
        `INSERT INTO auth_sessions (user_id, session_type, credential_digest, expires_at)
         VALUES ($1, 'MCP', $2, now() + interval '12 hours')`,
        [id, credentialDigest(token)],
      );
    });
    return NextResponse.json({ token }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
