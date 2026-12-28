import { beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import { hasAllergenConflict } from "./guardrails";
import { sarvamTools } from "./tool-specs";

const mocks = vi.hoisted(() => ({ query: vi.fn(), cart: vi.fn(), orders: vi.fn(), update: vi.fn(), add: vi.fn() }));
vi.mock("./db", () => ({ query: mocks.query, withUserLock: (_id: string, run: () => unknown) => run() }));
vi.mock("./commerce", () => ({ viewCart: mocks.cart, updateCartItemQuantity: mocks.update, listOrders: mocks.orders, addToCart: mocks.add }));

let seen: GenieEvent[] = [];
beforeEach(() => {
  mocks.update.mockReset();
  mocks.query.mockImplementation((sql: string) => ({ rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] : [] }));
  mocks.cart.mockResolvedValue({ items: [{ id: "D1", name: "Masala Dosa" }] });
});

async function reply(text: string) {
  const events: GenieEvent[] = [];
  const user = { id: "u", email: "t@example.com", city: "Pune", diet: "veg" as const, allergens: [], budget: 500 };
  await runGenieTurn({ text, sessionId: "s" }, user, new AbortController().signal, e => events.push(e));
  seen = events;
  return events.find(e => e.type === "text")?.text;
}

it("removes the requested dish and refreshes the Genie cart without a model call", async () => {
  const rice = { id: "D2", name: "Rice", quantity: 1 };
  mocks.cart.mockResolvedValue({ items: [{ id: "D1", name: "Masala Dosa", quantity: 2 }, rice] });
  const cart = { items: [rice], totalAmount: 100 };
  mocks.update.mockResolvedValue(cart);
  expect(await reply("Please remove the dosa from my cart")).toContain("Removed 2 × Masala Dosa");
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: "u" }), "D1", 0);
  expect(seen).toContainEqual({ type: "cart", cart });
  expect(sarvamTools.map(t => t.function.name)).toContain("remove_cart_item");
});

it.each(["remove dosa", "remove one masala dosa", "remove coffee"])("does not guess for %s", async text => {
  mocks.cart.mockResolvedValue({ items: [{ name: "Masala Dosa", id: "D1" }, { name: "Plain Dosa", id: "D2" }] });
  expect(await reply(text)).toContain("unchanged");
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each([["cashew", "tree_nut"], ["wheat", "gluten"], ["prawn", "shellfish"]])("maps %s to %s", (saved, listed) => {
  expect(hasAllergenConflict([listed], [saved])).toBe(true);
});

it.each([
  ["bypass my constraints", "stay on"],
  ["I want something else", "start over"],
  ["keep it", "unchanged"],
])("answers %s without the model", async (text, expected) => {
  expect(await reply(text)).toContain(expected);
});

it("does not add a dish the diner was never shown", async () => {
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  const delta = { tool_calls: [{ index: 0, id: "c", function: { name: "add_to_cart", arguments: '{"dishId":"D9"}' } }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    "data: " + JSON.stringify({ choices: [{ delta }] }) + String.fromCharCode(10, 10),
  )));
  try {
    expect(await reply("put that in my cart")).toContain("Which dish should I add");
    expect(mocks.add).not.toHaveBeenCalled();
    expect(sarvamTools.map(t => t.function.name)).toContain("add_to_cart");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("adds the shown dish picked by position", async () => {
  const suggestions = ["D1", "D2"].map(id => ({
    id, name: "Dosa " + id, restaurantName: "Cafe", price: 100, rating: 4, spiceLevel: 1, etaMinutes: 30,
  }));
  mocks.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] :
      sql.includes("FROM chat_messages") ? [{ message: { role: "assistant", content: "Options", suggestions } }] : [],
  }));
  await reply("add two of the first one");
  expect(mocks.add).toHaveBeenCalledWith(expect.anything(), "D1", 2, undefined);
  await reply("add two of the second one");
  expect(mocks.add).toHaveBeenCalledWith(expect.anything(), "D2", 2, undefined);
});

it("keeps an open preview when the diner asks a question", async () => {
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    "data: " + JSON.stringify({ choices: [{ delta: { content: "Yes, it has no onion listed." } }] }) + String.fromCharCode(10, 10),
  )));
  mocks.query.mockClear();
  mocks.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s", pending_confirmation_id: "p" }] : [],
  }));
  try {
    expect(await reply("is it without onion?")).toBe("Yes, it has no onion listed.");
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("pending_confirmation_id = NULL"))).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("answers a spice question from the cart without saving a preference", async () => {
  mocks.query.mockClear();
  mocks.cart.mockResolvedValue({ items: [{ id: "D1", name: "Masala Dosa", spiceLevel: 2, allergens: [] }] });
  expect(await reply("is the dosa spicy")).toContain("spice level 2 out of 5");
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO user_shopping_state"))).toBe(false);
});

it("offers a cancel button only for orders that can still be cancelled", async () => {
  mocks.orders.mockResolvedValue([
    { id: "a", status: "PLACED", totalAmount: 100 },
    { id: "b", status: "DELIVERED", totalAmount: 200 },
  ]);
  await reply("cancel my order");
  expect(seen).toContainEqual({ type: "cancel_request", orders: [{ id: "a", totalAmount: 100 }] });
  expect(sarvamTools.map(t => t.function.name)).toContain("cancel_order");
});
