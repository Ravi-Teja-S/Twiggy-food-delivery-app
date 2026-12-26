import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, hashMock, credentialMock, digestMock, transactionMock, clientQueryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  hashMock: vi.fn(),
  credentialMock: vi.fn(),
  digestMock: vi.fn(),
  transactionMock: vi.fn(),
  clientQueryMock: vi.fn(),
}));

vi.mock("bcryptjs", () => ({ default: { hash: hashMock } }));
vi.mock("@/lib/auth", () => ({ createOpaqueCredential: credentialMock, credentialDigest: digestMock }));
vi.mock("@/lib/db", () => ({ inTransaction: transactionMock }));

import { POST } from "@/app/api/eval/token/route";

describe("evaluation token endpoint", () => {
  beforeEach(() => {
    queryMock.mockResolvedValue({ rows: [] });
    hashMock.mockResolvedValue("hashed-random-password");
    credentialMock.mockReturnValue("test-bearer-token");
    digestMock.mockReturnValue("credential-digest");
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
    await expect(response.json()).resolves.toEqual({ token: "test-bearer-token" });
    expect(clientQueryMock).toHaveBeenCalledTimes(2);
    expect(clientQueryMock.mock.calls[0]?.[1]).toEqual([
      expect.any(String),
      expect.stringMatching(/^eval\+[0-9a-f-]+@twiggy\.test$/),
      "hashed-random-password",
      "veg",
      ["peanut"],
      "Hyderabad",
      500,
    ]);
    expect(hashMock).toHaveBeenCalledOnce();
    expect(clientQueryMock.mock.calls[1]?.[1]).toEqual([expect.any(String), "credential-digest"]);
  });
});
