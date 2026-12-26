import { createHash, randomBytes } from "node:crypto";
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

export function createOpaqueCredential(): string {
  return randomBytes(32).toString("base64url");
}

export function credentialDigest(credential: string): string {
  return createHash("sha256").update(credential).digest("hex");
}

export const WEB_COOKIE_NAME = "twiggy-web";
export const WEB_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export async function createWebSession(userId: string): Promise<string> {
  const credential = createOpaqueCredential();
  await query(
    `INSERT INTO auth_sessions (user_id, session_type, credential_digest, expires_at)
     VALUES ($1, 'WEB', $2, now() + interval '30 days')`,
    [userId, credentialDigest(credential)],
  );
  return credential;
}

export async function listActiveSessions(request: Request, ownerId: string) {
  const credential = request.headers.get("authorization")?.slice("Bearer ".length)
    ?? cookieValue(request, WEB_COOKIE_NAME);
  const result = await query(
    `SELECT id, session_type AS type, created_at AS "createdAt", credential_digest = $2 AS current
     FROM auth_sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC`,
    [ownerId, credential ? credentialDigest(credential) : null],
  );
  return result.rows;
}

export async function revokeSession(ownerId: string, sessionId: string): Promise<boolean> {
  const result = await query(
    `UPDATE auth_sessions SET revoked_at = now()
     WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL`,
    [ownerId, sessionId],
  );
  return result.rowCount === 1;
}

export async function revokeWebSession(request: Request): Promise<void> {
  const credential = cookieValue(request, WEB_COOKIE_NAME);
  if (!credential) return;
  await query(
    `UPDATE auth_sessions SET revoked_at = now()
     WHERE credential_digest = $1 AND session_type = 'WEB' AND revoked_at IS NULL`,
    [credentialDigest(credential)],
  );
}

export function webCookieHeader(credential: string, secure = process.env.NODE_ENV === "production"): string {
  return `${WEB_COOKIE_NAME}=${credential}; Path=/; Max-Age=${WEB_SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function expiredWebCookieHeader(secure = process.env.NODE_ENV === "production"): string {
  return `${WEB_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function isSameOriginMutation(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (origin) return origin === new URL(request.url).origin;
  return fetchSite === "same-origin";
}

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

export async function getAuthenticatedUser(
  request: Request,
  options: { allowWebCookie?: boolean } = {},
): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("authorization");
  if (authorization !== null) {
    if (!authorization.startsWith("Bearer ")) return null;
    const credential = authorization.slice(7);
    if (!credential) return null;

    // Opaque credentials are resolved on every request. Keep MCP and legacy JWT clients valid.
    if (credential.split(".").length !== 3) {
      const result = await query<UserRow>(
        `SELECT u.id, u.email, u.diet, u.allergens, u.city, u.address, u.default_budget, u.latitude, u.longitude
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
         WHERE s.credential_digest = $1 AND s.session_type = 'MCP'
           AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [credentialDigest(credential)],
      );
      const row = result.rows[0];
      return row ? userFromRow(row) : null;
    }

    const secret = jwtSecret();
    let userId: string;
    try {
      const verified = await jwtVerify(credential, secret);
      if (!verified.payload.sub) return null;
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
    return row ? userFromRow(row) : null;
  }

  if (options.allowWebCookie === false) return null;
  const credential = cookieValue(request, WEB_COOKIE_NAME);
  if (!credential) return null;
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method.toUpperCase()) && !isSameOriginMutation(request)) {
    return null;
  }
  const result = await query<UserRow>(
    `SELECT u.id, u.email, u.diet, u.allergens, u.city, u.address, u.default_budget, u.latitude, u.longitude
     FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.credential_digest = $1 AND s.session_type = 'WEB'
       AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [credentialDigest(credential)],
  );
  const row = result.rows[0];
  // A different tab may have replaced the cookie. This hint can only reject a mismatch.
  const expectedDiner = request.headers.get("x-twiggy-diner");
  if (expectedDiner !== null && expectedDiner !== row?.id) return null;
  return row ? userFromRow(row) : null;
}

function userFromRow(row: UserRow): AuthenticatedUser {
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
