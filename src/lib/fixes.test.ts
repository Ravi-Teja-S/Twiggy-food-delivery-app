import { beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import { hasAllergenConflict } from "./guardrails";
import { sarvamTools } from "./tool-specs";

const mocks = vi.hoisted(() => ({ query: vi.fn(), cart: vi.fn(), orders: vi.fn(), update: vi.fn(), add: vi.fn() }));
vi.mock("@/lib/genie/decide-preferences", () => ({ decidePreferences: async () => undefined }));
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
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: "u" }), "D1", 0, expect.objectContaining({ snapshot: expect.any(String) }));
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

it("keeps an open preview and avoids inventing ingredients when the diner asks a question", async () => {
  mocks.query.mockClear();
  mocks.cart.mockResolvedValue({ items: [{ id: "D1", name: "Dosa", spiceLevel: 2, allergens: [],
    price: 100, quantity: 1, prepMinutes: 5, vegType: "veg" }], totalAmount: 100 });
  mocks.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s", pending_confirmation_id: "p" }] : [],
  }));
  expect(await reply("is it without onion?")).toContain("doesn't verify all ingredients");
  expect(mocks.query.mock.calls.some(([sql]) => sql.includes("pending_confirmation_id = NULL"))).toBe(false);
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

it("keeps the displayed dish through spice and price questions without saving a spice preference", async () => {
  const suggestions = [0, 1].map(i => ({
    id: "D" + i, name: i ? "Onion Dosa" : "Masala Dosa", restaurantName: "Cafe",
    price: i ? 110 : 150, rating: 4, spiceLevel: i ? 1 : 3, etaMinutes: 25,
  }));
  const history = [{ message: { role: "assistant", content: "Options", suggestions } }];
  mocks.cart.mockResolvedValue({ items: [] });
  mocks.add.mockClear();
  mocks.query.mockClear();
  mocks.query.mockImplementation((sql: string, args: string[]) => {
    if (sql.includes("INSERT INTO chat_messages")) history.unshift({ message: JSON.parse(args[1]!) });
    return { rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] :
      sql.includes("FROM chat_messages") ? [...history] : [] };
  });
  const responses = [
    { content: "Onion Dosa is the least spicy." },
    { content: "Two cost ₹220." },
    { tool_calls: [{ index: 0, id: "add", function: {
      name: "add_to_cart", arguments: JSON.stringify({ dishId: "D1", quantity: 2 }),
    } }] },
  ];
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    "data: " + JSON.stringify({ choices: [{ delta: responses.shift() }] }) + "\n\n",
  )));
  mocks.add.mockRejectedValueOnce(new Error("Stop before checkout"));
  try {
    await reply("Which of those is the least spicy?");
    await reply("How much would two of that one cost?");
    await reply("Add two of that one please");
    expect(mocks.add).toHaveBeenCalledWith(expect.anything(), "D1", 2, undefined);
    expect(mocks.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO user_shopping_state"))).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
