import { SignJWT, jwtVerify } from "jose";
import { query } from "@/lib/db";
import type { AuthenticatedUser } from "@/lib/types";

type UserRow = {
  id: string;
  email: string;
  diet: AuthenticatedUser["diet"];
  allergens: string[];
  city: string;
  address: string | null;
  default_budget: number;
  latitude: number | null;
  longitude: number | null;
};

function jwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters.");
  }
  return new TextEncoder().encode(secret);
}

export async function createAccessToken(user: Pick<AuthenticatedUser, "id" | "email">): Promise<string> {
  return new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(jwtSecret());
}

export async function getAuthenticatedUser(request: Request): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  const secret = jwtSecret();
  let userId: string;
  try {
    const verified = await jwtVerify(authorization.slice(7), secret);
    if (!verified.payload.sub) {
      return null;
    }
    userId = verified.payload.sub;
  } catch {
    return null;
  }

  const result = await query<UserRow>(
    `SELECT id, email, diet, allergens, city, address, default_budget, latitude, longitude
     FROM users WHERE id = $1`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    diet: row.diet,
    allergens: row.allergens,
    city: row.city,
    address: row.address ?? undefined,
    budget: row.default_budget,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
  };
}
