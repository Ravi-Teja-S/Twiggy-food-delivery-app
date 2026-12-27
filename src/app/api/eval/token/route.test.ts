import { beforeEach, describe, expect, it, vi } from "vitest";

const { hashMock, transactionMock, clientQueryMock } = vi.hoisted(() => ({
  hashMock: vi.fn(),
  transactionMock: vi.fn(),
  clientQueryMock: vi.fn(),
}));

vi.mock("bcryptjs", () => ({ default: { hash: hashMock } }));
vi.mock("@/lib/db", () => ({ inTransaction: transactionMock }));

import { POST } from "@/app/api/eval/token/route";

describe("evaluation token endpoint", () => {
  beforeEach(() => {
    hashMock.mockResolvedValue("hashed-random-password");
    clientQueryMock.mockResolvedValue({ rows: [] });
    transactionMock.mockImplementation((action) => action({ query: clientQueryMock }));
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
    const body = await response.json();
    expect(Object.keys(body)).toEqual(["token"]);
    expect(typeof body.token).toBe("string");
    expect(body.token.trim()).toBeTruthy();
    expect(response.headers.has("set-cookie")).toBe(false);
  });
});
