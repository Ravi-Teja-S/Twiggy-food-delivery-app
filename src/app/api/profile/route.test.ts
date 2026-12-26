import { expect, it, vi } from "vitest";
import { PATCH } from "./route";

const update = vi.hoisted(() => vi.fn().mockResolvedValue({ rowCount: 1 }));
vi.mock("@/lib/auth", () => ({
  getAuthenticatedUser: async () => ({ id: "owner", city: "Bengaluru" }),
}));
vi.mock("@/lib/db", () => ({
  inTransaction: (run: (client: { query: typeof update }) => unknown) => run({ query: update }),
  query: async () => ({ rows: [{ account: {} }] }),
}));

function save(account: unknown) {
  return PATCH(new Request("http://localhost/api/profile", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account }),
  }));
}

it("preserves food preferences and the default pin on account edits", async () => {
  for (const account of [{ name: "Test", age: null }, { theme: "dark" },
    { others: [{ label: "Work", address: "Test Road", city: "Pune" }] }]) {
    expect((await save(account)).status).toBe(200);
    expect(update).toHaveBeenLastCalledWith(
      "UPDATE users SET account_details = account_details || $1::jsonb WHERE id = $2",
      [JSON.stringify(account), "owner"],
    );
  }
});

it("rejects an incomplete saved pin", async () => {
  update.mockClear();
  const result = await save({ others: [{
    label: "Work", address: "Test Road", city: "Pune", pin: { latitude: 18 },
  }] });
  expect(result.status).toBe(400);
  expect(update).not.toHaveBeenCalled();
});
