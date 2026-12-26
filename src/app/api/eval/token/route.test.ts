import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, hashMock, tokenMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  hashMock: vi.fn(),
  tokenMock: vi.fn(),
}));

vi.mock("bcryptjs", () => ({ default: { hash: hashMock } }));
vi.mock("@/lib/auth", () => ({ createAccessToken: tokenMock }));
vi.mock("@/lib/db", () => ({ query: queryMock }));

import { POST } from "@/app/api/eval/token/route";

describe("evaluation token endpoint", () => {
  beforeEach(() => {
    queryMock.mockResolvedValue({ rows: [] });
    hashMock.mockResolvedValue("hashed-random-password");
    tokenMock.mockResolvedValue("test-bearer-token");
  });

  it("publicly creates a profile user and returns its MCP bearer token", async () => {
    const request = new Request("http://localhost/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Hyderabad",
        budget: 500,
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ token: "test-bearer-token" });
    expect(queryMock).toHaveBeenCalledOnce();
    expect(queryMock.mock.calls[0]?.[1]).toEqual([
      expect.any(String),
      expect.stringMatching(/^eval\+[0-9a-f-]+@twiggy\.test$/),
      "hashed-random-password",
      "veg",
      ["peanut"],
      "Hyderabad",
      500,
    ]);
    expect(hashMock).toHaveBeenCalledOnce();
    expect(tokenMock).toHaveBeenCalledWith({
      id: expect.any(String),
      email: expect.stringMatching(/^eval\+[0-9a-f-]+@twiggy\.test$/),
    });
  });
});
