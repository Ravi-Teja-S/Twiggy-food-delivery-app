import { expect, it } from "vitest";
import { DELETE, GET } from "./route";

it("requires authentication to discover session IDs", async () => {
  const response = await GET(new Request("https://twiggy.test/api/auth/sessions"));
  expect(response.status).toBe(401);
});

it("rejects cross-site session revocation", async () => {
  const response = await DELETE(new Request("https://twiggy.test/api/auth/sessions", {
    method: "DELETE",
    headers: { cookie: "twiggy-web=browser-secret", origin: "https://attacker.test" },
    body: JSON.stringify({ sessionId: "7f3742df-4de9-44ce-be6b-40eaf93dd201" }),
  }));
  expect(response.status).toBe(401);
});
