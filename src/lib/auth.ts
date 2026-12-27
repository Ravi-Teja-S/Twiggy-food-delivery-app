import { createHash, randomBytes } from "node:crypto";
import { getPool, query } from "@/lib/db";
import type { PoolClient } from "pg";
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

function createOpaqueCredential(): string {
  return randomBytes(32).toString("base64url");
}

export function credentialDigest(credential: string): string {
  return createHash("sha256").update(credential).digest("hex");
}

export const WEB_COOKIE_NAME = "twiggy-web";
export const WEB_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

type SessionDatabase = Pick<PoolClient, "query">;

async function issueSession(userId: string, type: "WEB" | "MCP", db: SessionDatabase): Promise<string> {
  const credential = createOpaqueCredential();
  const lifetime = type === "WEB" ? WEB_SESSION_MAX_AGE_SECONDS : 12 * 60 * 60;
  await db.query(
    `INSERT INTO auth_sessions (user_id, session_type, credential_digest, expires_at)
     VALUES ($1, $2, $3, now() + $4 * interval '1 second')`,
    [userId, type, credentialDigest(credential), lifetime],
  );
  return credential;
}

export function createMcpSession(userId: string, db: SessionDatabase = getPool()): Promise<string> {
  return issueSession(userId, "MCP", db);
}

export function createWebSession(userId: string): Promise<string> {
  return issueSession(userId, "WEB", getPool());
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

export async function revokeWebSession(request: Request, sessionId: string): Promise<boolean> {
  const credential = cookieValue(request, WEB_COOKIE_NAME);
  if (!credential) return false;
  // A retry after a lost response may find this exact session already revoked.
  const result = await query(
    `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, now())
     WHERE credential_digest = $1 AND session_type = 'WEB' AND id::text = $2`,
    [credentialDigest(credential), sessionId],
  );
  return result.rowCount === 1;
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
  const configured = process.env.TWIGGY_PUBLIC_ORIGIN;
  if (configured) {
    // Never infer a trusted origin from client-supplied forwarding headers.
    if (!URL.canParse(configured)) return false;
    const url = new URL(configured);
    if (!["https:", "http:"].includes(url.protocol) ||
        (configured !== url.origin && configured !== url.origin + "/")) return false;
    return origin === url.origin;
  }
  if (origin !== null) return origin === new URL(request.url).origin;
  return fetchSite === "same-origin";
}

export async function getAuthenticatedUser(
  request: Request,
  options: { allowWebCookie?: boolean } = {},
): Promise<AuthenticatedUser | null> {
  return (await getAuthenticatedSession(request, options))?.user ?? null;
}

export async function getAuthenticatedSession(request: Request, options: { allowWebCookie?: boolean } = {}) {
  const authorization = request.headers.get("authorization");
  const type = authorization === null ? "WEB" : "MCP";
  let credential: string | null;
  if (authorization !== null) {
    if (!authorization.startsWith("Bearer ")) return null;
    credential = authorization.slice(7);
  } else {
    if (options.allowWebCookie === false) return null;
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method) && !isSameOriginMutation(request)) {
      return null;
    }
    credential = cookieValue(request, WEB_COOKIE_NAME);
  }
  if (!credential) return null;
  const result = await query<UserRow & { session_id: string }>(
    `SELECT s.id AS session_id, u.id, u.email, u.diet, u.allergens, u.city, u.address, u.default_budget, u.latitude, u.longitude
     FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.credential_digest = $1 AND s.session_type = $2
       AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [credentialDigest(credential), type],
  );
  const row = result.rows[0];
  // A different tab may have replaced the cookie. This hint can only reject a mismatch.
  const expectedDiner = request.headers.get("x-twiggy-diner");
  if (type === "WEB" && expectedDiner !== null && expectedDiner !== row?.id) return null;
  return row ? { user: userFromRow(row), type, id: row.session_id } : null;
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
