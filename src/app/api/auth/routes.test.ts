import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, hashMock, compareMock, createSessionMock, revokeSessionMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  hashMock: vi.fn(),
  compareMock: vi.fn(),
  createSessionMock: vi.fn(),
  revokeSessionMock: vi.fn(),
}));

vi.mock("bcryptjs", () => ({ default: { hash: hashMock, compare: compareMock } }));
vi.mock("@/lib/db", () => ({ query: queryMock }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth")>(),
  createWebSession: createSessionMock,
  revokeWebSession: revokeSessionMock,
}));

import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";

const sameOrigin = { origin: "https://twiggy.test" };

describe("browser authentication routes", () => {
  beforeEach(() => {
    queryMock.mockReset();
    hashMock.mockResolvedValue("password-hash");
    compareMock.mockResolvedValue(true);
    createSessionMock.mockResolvedValue("opaque-browser-session");
    revokeSessionMock.mockReset().mockResolvedValue(true);
  });

  it("signs up with a persistent HttpOnly cookie and no credential in JSON", async () => {
    queryMock.mockResolvedValue({ rows: [{ id: "user-1", email: "diner@example.com" }] });
    const response = await signup(new Request("https://twiggy.test/api/auth/signup", {
      method: "POST", headers: { ...sameOrigin, "content-type": "application/json" },
      body: JSON.stringify({ email: "diner@example.com", password: "safe-password", diet: "veg", city: "Pune", address: "12 Main Road" }),
    }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=Lax");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=2592000");
    expect(createSessionMock).toHaveBeenCalledWith("user-1");
  });

  it("signs in without returning a credential in JSON", async () => {
    queryMock.mockResolvedValue({ rows: [{ id: "user-1", email: "diner@example.com", password_hash: "password-hash" }] });
    const response = await login(new Request("https://twiggy.test/api/auth/login", {
      method: "POST", headers: { ...sameOrigin, "content-type": "application/json" },
      body: JSON.stringify({ email: "diner@example.com", password: "safe-password" }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.headers.get("set-cookie")).toContain("twiggy-web=opaque-browser-session");
  });

  it("expires and revokes the browser session on sign-out", async () => {
    const response = await logout(new Request("https://twiggy.test/api/auth/logout", {
      method: "POST", headers: { ...sameOrigin, cookie: "twiggy-web=opaque-browser-session", "X-Twiggy-Session": "current" },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(revokeSessionMock).toHaveBeenCalledOnce();
  });

  it.each(["Bearer invalid", "Basic bad", ""])("rejects explicit authorization %s before logout", async authorization => {
    const response = await logout(new Request("https://twiggy.test/api/auth/logout", {
      method: "POST", headers: { ...sameOrigin, cookie: "twiggy-web=valid", authorization, "X-Twiggy-Session": "current" },
    }));
    expect(response.status).toBe(401);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(revokeSessionMock).not.toHaveBeenCalled();
  });

  it("does not clear the replacement cookie when the page is stale", async () => {
    revokeSessionMock.mockResolvedValue(false);
    const response = await logout(new Request("https://twiggy.test/api/auth/logout", {
      method: "POST", headers: { ...sameOrigin, cookie: "twiggy-web=new", "X-Twiggy-Session": "previous" },
    }));
    expect(response.status).toBe(409);
    expect(response.headers.has("set-cookie")).toBe(false);
  });

  it("blocks a cross-site login request", async () => {
    const response = await login(new Request("https://twiggy.test/api/auth/login", {
      method: "POST", headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: JSON.stringify({ email: "diner@example.com", password: "safe-password" }),
    }));

    expect(response.status).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
