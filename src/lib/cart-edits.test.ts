import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import { quantityInput, resultingQuantity } from "./cart-edits";
import { sarvamTools } from "./tool-specs";

const db = vi.hoisted(() => ({ query: vi.fn(), view: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/genie/decide-preferences", () => ({ decidePreferences: async () => undefined }));
vi.mock("./db", () => ({ query: db.query, withUserLock: (_: string, run: () => unknown) => run() }));
vi.mock("./commerce", () => ({ viewCart: db.view, updateCartItemQuantity: db.update }));

const user = { id: "u", email: "u@example.test", diet: "veg" as const, allergens: [], city: "Pune", budget: 500 };
const coffee = { id: "D1", name: "Filter Coffee", price: 50, quantity: 2, spiceLevel: 0, allergens: ["dairy"], vegType: "veg", prepMinutes: 5 };
const cart = { id: "c", items: [coffee], totalAmount: 100 };
const double = { dishId: coffee.id, expectedQuantity: 2, operation: "MULTIPLY", quantity: 2 };
const remove = { dishId: coffee.id };
let history: { message: unknown }[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SARVAM_API_KEY", "offline-test");
  vi.stubGlobal("fetch", vi.fn());
  history = [];
  db.query.mockImplementation((sql: string, params: string[]) => {
    if (sql.includes("INSERT INTO chat_messages")) history.unshift({ message: JSON.parse(params[1]!) });
    if (sql.includes("FROM chat_messages")) return { rows: [...history] };
    if (sql.includes("FROM chat_sessions")) return { rows: [{ id: "s", pending_confirmation_id: "preview" }] };
    return { rows: [] };
  });
  db.view.mockResolvedValue(cart);
  db.update.mockResolvedValue({ ...cart, items: [], totalAmount: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

// Exercise the actual streaming parser and turn orchestration with scripted model output.
function propose(name: string, args: unknown, count = 1) {
  const tool_calls = Array.from({ length: count }, (_, index) => ({
    index, id: "call" + index, function: { name, arguments: JSON.stringify(args) },
  }));
  vi.mocked(fetch).mockResolvedValueOnce(new Response("data: " + JSON.stringify({ choices: [{ delta: { tool_calls } }] }) + "\n\n"));
  if (name === "view_cart") {
    vi.mocked(fetch).mockImplementationOnce(async (_, init) => {
      const result = JSON.parse(String(init?.body)).messages.at(-1);
      expect(result.name).toBe("view_cart");
      const delta = { content: JSON.parse(result.content).facts };
      return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
    });
  }
}

async function turn(text: string) {
  const events: GenieEvent[] = [];
  await runGenieTurn({ sessionId: "s", text }, user, new AbortController().signal, event => events.push(event));
  expect(events.at(-1)?.type).toBe("done");
  return events.find(e => e.type === "text")?.text;
}

it.each(["Coffee vaddu", "कॉफ़ी हटा दो", "Let's skip the coffee", "కాఫీ వద్దు"])("requires an explicit cart action for %s", async text => {
  propose("remove_cart_item", remove);
  expect(await turn(text)).toContain("Remove all 2 × Filter Coffee");
  expect(await turn("yes")).toContain("apply change");
  expect(db.update).not.toHaveBeenCalled();
  expect(await turn("apply change")).toContain("empty");
  expect(await turn("apply change")).toContain("No current");
  expect(db.update).toHaveBeenCalledTimes(1);
  expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ id: "u" }), "D1", 0, expect.anything());
});

it("computes relative quantities and displays the returned total", async () => {
  propose("update_cart_quantity", double);
  expect(await turn("Coffee double karo")).toContain("₹200");
  expect(db.update).not.toHaveBeenCalled();
  db.update.mockResolvedValue({ items: [{ ...coffee, quantity: 4 }], totalAmount: 200 });
  expect(await turn("apply change")).toContain("4 × Filter Coffee");
  expect(db.update).toHaveBeenCalledWith(expect.anything(), "D1", 4, expect.objectContaining({ expectedQuantity: 2 }));
  expect(sarvamTools.some(t => t.function.name === "update_cart_quantity")).toBe(true);
});

it.each(["Is coffee vegetarian?", "దీంట్లో పాలు ఉన్నాయా?", "Is mein milk hai?", "How spicy is this?"])("answers %s with verified facts only", async text => {
  propose("view_cart", {});
  const answer = await turn(text);
  expect(answer).toContain("dairy");
  expect(answer).toContain("spice level 0");
  expect(db.update).not.toHaveBeenCalled();
  expect(db.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO user_shopping_state"))).toBe(false);
});

it.each(["Don't drop my coffee", "What if I skipped coffee?", "Maybe later"])("cannot silently mutate after a mistaken tool call for %s", async text => {
  propose("remove_cart_item", remove);
  await turn(text);
  await turn("no");
  await turn("apply change");
  expect(db.update).not.toHaveBeenCalled();
});

it("refuses full removal when the diner requests one less", async () => {
  propose("remove_cart_item", remove);
  expect(await turn("remove one coffee")).toContain("unchanged");
  expect(await turn("apply change")).toContain("No current");
  expect(db.update).not.toHaveBeenCalled();
});

it("uses the shared quantity tool for partial removal", async () => {
  propose("update_cart_quantity", { ...double, quantity: 1, operation: "DECREASE" });
  expect(await turn("remove one coffee")).toContain("from 2 to 1");
  expect(db.update).not.toHaveBeenCalled();
});

it("never saves an incidental price in a read-only question as a budget", async () => {
  propose("view_cart", {});
  expect(await turn("Is coffee under ₹200?")).toContain("₹100");
  expect(db.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO user_shopping_state"))).toBe(false);
});

it("rejects a changed cart, even when the selected dish still exists", async () => {
  propose("remove_cart_item", remove);
  await turn("Skip coffee");
  db.view.mockResolvedValue({ ...cart, items: [{ ...coffee, price: 70 }] });
  expect(await turn("apply change")).toContain("changed");
  expect(db.update).not.toHaveBeenCalled();
});

it("expires the edit independently of checkout", async () => {
  propose("remove_cart_item", remove);
  await turn("Skip coffee");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 121000);
  try {
    expect(await turn("apply change")).toContain("No current");
    expect(db.update).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});

it.each([
  [{ ...double, dishId: "missing" }, 1], [{ ...double, expectedQuantity: 3 }, 1],
  [{ ...double, quantity: 0 }, 1], [{ ...double, quantity: 26 }, 1],
  [{ ...double, operation: "DECREASE" }, 1], [{ ...double, quantity: 1.5 }, 1],
  [{ ...double, userId: "other" }, 1], [double, 2],
] as const)("blocks invalid or duplicate proposals %j", async (args, count) => {
  propose("update_cart_quantity", args, count);
  await turn("Change coffee count");
  expect(await turn("apply change")).toContain("No current");
  expect(db.update).not.toHaveBeenCalled();
});

it.each([["SET", 3], ["INCREASE", 5], ["DECREASE", 1], ["MULTIPLY", 6]] as const)("calculates %s on the server", (operation, expected) => {
  const quantity = operation === "DECREASE" ? 1 : 3;
  expect(resultingQuantity(quantityInput.parse({ ...double, operation, quantity }))).toBe(expected);
});
