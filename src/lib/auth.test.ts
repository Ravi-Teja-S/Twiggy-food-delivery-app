import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: queryMock }));

import { getAuthenticatedUser, webCookieHeader } from "@/lib/auth";

describe("browser session authentication", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it("authenticates a same-origin browser request with its WEB cookie", async () => {
    queryMock.mockResolvedValue({ rows: [{
      id: "user-1", email: "diner@example.com", diet: "veg", allergens: [], city: "Pune",
      address: null, default_budget: 500, latitude: null, longitude: null,
    }] });
    const request = new Request("https://twiggy.test/api/profile", {
      headers: { cookie: "twiggy-web=browser-secret" },
    });

    await expect(getAuthenticatedUser(request)).resolves.toMatchObject({ id: "user-1" });
  });

  it("does not fall back to a valid cookie when an explicit bearer is invalid", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const request = new Request("https://twiggy.test/api/profile", {
      headers: { cookie: "twiggy-web=browser-secret", authorization: "Bearer invalid" },
    });

    await expect(getAuthenticatedUser(request)).resolves.toBeNull();
  });

  it("rejects cross-site cookie mutations", async () => {
    const request = new Request("https://twiggy.test/api/cart", {
      method: "POST",
      headers: { cookie: "twiggy-web=browser-secret", origin: "https://attacker.test", "sec-fetch-site": "cross-site" },
    });

    await expect(getAuthenticatedUser(request)).resolves.toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("keeps MCP cookie-only requests unauthenticated", async () => {
    const request = new Request("https://twiggy.test/mcp", { headers: { cookie: "twiggy-web=browser-secret" } });

    await expect(getAuthenticatedUser(request, { allowWebCookie: false })).resolves.toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("marks the persistent browser cookie Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(webCookieHeader("session-value")).toContain("; Secure");
    vi.unstubAllEnvs();
  });
});
