import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import restaurants from "../../restaurants.json";
import dishes from "../../dishes.json";

const query = vi.hoisted(() => vi.fn());
vi.mock("./db", () => ({ query, withUserLock: (_: string, run: () => unknown) => run() }));
vi.mock("./commerce", async original => ({
  ...await original<typeof import("./commerce")>(),
  viewCart: async () => cart(),
  addToCart: async (_: unknown, id: string, quantity: number) => {
    cartItems.push(item(id, quantity));
    return cart();
  },
  replaceCartItem: async (_: unknown, old: string, id: string, quantity = 1) => {
    const index = cartItems.findIndex(d => d.id === old);
    if (index < 0) throw new Error("Missing cart item");
    cartItems[index] = item(id, quantity);
    return cart();
  },
  previewOrder: async () => ({
    items: cart().items, totalAmount: cart().totalAmount, restaurantName: cart().restaurantName, confirmationId: "a8a68430-30f1-4dde-beb4-2abcff1ad3b5", etaMinutes: 45,
    deliveryLocation: { address: "Test", city: "Bengaluru", hasPin: false },
    expiresAt: new Date(Date.now() + 60000).toISOString(), travelTimeSource: "haversine",
    requiresAdditionalConfirmation: false,
  }),
}));

const diner = { id: "test", email: "test@example.com", city: "Bengaluru", diet: "veg" as const, allergens: ["peanut"], budget: 600 };
const live = process.env.TWIGGY_LIVE_MENU_TEST === "1";
const history: { message: unknown }[] = [];
const responses: object[] = [];

let preferences: { spicy?: boolean } = {};
function item(id: string, quantity: number) {
  const d = dishes.find(dish => dish.id === id)!;
  return { id: d.id, name: d.name, price: d.price, allergens: d.allergens, rating: d.rating, quantity, restaurantId: d.restaurant_id, vegType: d.veg_type,
    spiceLevel: d.spice_level, jainFriendly: d.jain_friendly, prepMinutes: d.prep_minutes };
}
const cartItems: ReturnType<typeof item>[] = [];
function cart() {
  const restaurantId = cartItems[0]?.restaurantId ?? null;
  return { id: "test-cart", restaurantId, items: [...cartItems],
    restaurantName: restaurants.find(r => r.id === restaurantId)?.name ?? null,
    totalAmount: cartItems.reduce((sum, d) => sum + d.price * d.quantity, 0) };
}

beforeEach(() => {
  preferences = {};
  cartItems.length = 0;
  history.length = responses.length = 0;
  // Use a fixed dinner time and the project's catalog without touching a real cart.
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-29T20:00:00+05:30"));
  query.mockImplementation((sql: string, args: string[]) => {
    if (sql.includes("INSERT INTO user_shopping_state")) preferences = JSON.parse(args[1]!);
    if (sql.includes("FROM user_shopping_state")) return { rows: [{ constraints: preferences }] };
    if (sql.includes("INSERT INTO chat_messages")) history.unshift({ message: JSON.parse(args[1]!) });
    if (sql.includes("FROM chat_messages")) return { rows: [...history] };
    if (sql.includes("FROM chat_sessions")) return { rows: [{ id: "s" }] };
    if (sql.includes("FROM restaurants")) {
      const [city, cuisine, , , , name] = args;
      const matches = restaurants.filter(r => sql.includes("WHERE id =") ? r.id === args[0] :
        r.city === city && (!cuisine || r.cuisine === cuisine) && (!name || r.name.toLowerCase().includes(name.toLowerCase())));
      return { rows: matches.map(r => ({ ...r, latitude: r.lat, longitude: r.lng })) };
    }
    if (sql.includes("FROM dishes")) {
      const ids = args[0];
      return { rows: dishes.filter(d => Array.isArray(ids) ? ids.includes(d.restaurant_id) : ids === d.restaurant_id) };
    }
    return { rows: [] };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function scriptModel() {
  vi.stubEnv("SARVAM_API_KEY", "offline-test");
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body);
    const delta = body.tool_choice === "required"
      ? (responses[0] && "tool_calls" in responses[0] && (responses[0] as ReturnType<typeof call>).tool_calls[0]?.function.name === "update_preferences"
          ? responses.shift() : call("update_preferences", { intent: "other" }))
      : responses.shift();
    if (!delta) throw new Error("Unexpected model call");
    return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
  }));
}

let sequence = 0;
function call(name: string, args: object) {
  return { tool_calls: [{ index: 0, id: "call-" + ++sequence, function: { name, arguments: JSON.stringify(args) } }] };
}

async function turn(text: string) {
  const events: GenieEvent[] = [];
  await runGenieTurn({ sessionId: "s", text }, diner, new AbortController().signal, e => events.push(e));
  const reply = events.find(e => e.type === "text");
  const calls = events.filter(e => e.type === "tool_start");
  if (live || process.env.DEBUG_MENU) console.log(events.filter(e => e.type === "tool_result" && e.isError),text, calls.map(c => [c.name, c.arguments]), reply?.text, preferences, cartItems.map(d => d.id));
  expect(events.at(-1)?.type).toBe("done");
  return { reply, calls };
}

function expectMenu(result: Awaited<ReturnType<typeof turn>>, restaurantId: string) {
  expect(result.reply?.suggestions?.length).toBeGreaterThan(0);
  expect(result.reply?.suggestions?.map(d => d.restaurantId)).toEqual(
    result.reply?.suggestions?.map(() => restaurantId),
  );
  expect(result.reply?.suggestions?.some(d => d.name.includes("Peanut"))).toBe(false);
}

it("keeps a named restaurant through a menu invitation and switches on a new selection", async () => {
  if (!live) {
    scriptModel();
    responses.push(
      call("search_restaurants", { restaurantName: "Biryani Express" }), { content: "Biryani Express 31 is open. Want the menu?" },
      call("get_menu", { restaurantId: "R031" }), { content: "Here is the menu." },
      { content: "Biryani Express 31" },
      call("search_restaurants", { restaurantName: "Chaat Hub" }), call("get_menu", { restaurantId: "R001" }),
      { content: "Chaat Hub 1" },
    );
  }
  const first = await turn("is biryani express open");
  expect(first.reply?.text).toContain("Biryani Express 31");
  expect(first.calls.map(c => c.name)).toEqual(["search_restaurants"]);
  expect(first.reply?.suggestions).toBeUndefined();
  const menu = await turn("yes");
  expectMenu(menu, "R031");
  expect(menu.calls.map(c => c.name)).toEqual(["get_menu"]);
  expect((await turn("Which restaurant are these from?")).reply?.text).toContain("Biryani Express 31");
  expectMenu(await turn("Switch to Chaat Hub 1 and show me their menu"), "R001");
}, 180000);

it("keeps only the explicitly opened menu after a broad restaurant lookup", async () => {
  scriptModel();
  responses.push(
    call("search_restaurants", {}), { content: "Which restaurant?" },
    call("get_menu", { restaurantId: "R031" }), { content: "Here you go." },
    call("get_menu", { restaurantId: "R031" }), { content: "Here you go." },
  );
  const browse = await turn("What restaurants are around?");
  expect(browse.calls).toHaveLength(1);
  expect(browse.reply?.suggestions).toBeUndefined();
  expectMenu(await turn("Biryani Express menu please"), "R031");
  expectMenu(await turn("ಅದೇ ಮೆನು ತೋರಿಸಿ"), "R031");
});

it("rejects a stale ID after a different restaurant search", async () => {
  scriptModel();
  responses.push(
    call("search_restaurants", { restaurantName: "Biryani Express" }), { content: "Open." },
    call("search_restaurants", { restaurantName: "Chaat Hub" }), { content: "Want the menu?" },
    call("get_menu", { restaurantId: "R031" }), { content: "Please clarify." },
  );
  await turn("Is Biryani Express open?");
  await turn("What about Chaat Hub?");
  const result = await turn("Go ahead");
  expect(result.reply?.suggestions).toBeUndefined();
  expect(result.calls).toHaveLength(1);
  expect(query.mock.calls.some(([sql]) => sql.includes("FROM restaurants WHERE id ="))).toBe(false);
});

it("retains the reopened branch and accepts a verified dish outside the three cards", async () => {
  scriptModel();
  responses.push(
    call("search_restaurants", { restaurantName: "Royal Co" }), { content: "Open." },
    call("update_preferences", { intent: "change_preferences", spice: "mild" }),
    call("search_dishes", { city: "Bengaluru", spicy: false }),
    call("get_menu", { restaurantId: "R019" }), { content: "Menu" },
    call("add_to_cart", { dishId: "D0465", quantity: 1 }), { content: "Review" },
    call("replace_cart_item", { existingDishId: "D0465", replacementDishId: "D0456" }), { content: "Review" },
    call("update_preferences", { intent: "explain_filters" }),
  );
  await turn("Is Royal Co open?");
  const menu = await turn("Anything mild there?");
  expectMenu(menu, "R019");
  expect(menu.reply?.suggestions?.map(d => d.id)).not.toContain("D0456");
  await turn("The combo please");
  expect(cartItems.map(d => d.id)).toEqual(["D0465"]);
  await turn("Switch to D0456");
  expect(cartItems.map(d => d.id)).toEqual(["D0456"]);
  const result = await turn("Which limits are active?");
  expect(result.reply?.text).toContain("Royal Co 19");
  expect(result.reply?.text).toContain("600");
});

it("keeps mild choices selectable across Royal Co and Desi Cafe", async () => {
  if (!live) {
    scriptModel();
    responses.push(
      call("search_restaurants", { restaurantName: "Royal Co" }), { content: "Open" },
      call("update_preferences", { intent: "change_preferences", spice: "spicy" }), call("get_menu", { restaurantId: "R019" }), { content: "Menu" },
      { content: "Spice levels 4 and 5." },
      call("update_preferences", { intent: "change_preferences", spice: "mild" }), { content: "The mild noodles include a combo." },
      call("add_to_cart", { dishId: "D0465", quantity: 1 }), { content: "Review" },
      { content: "Which noodles?" },
      call("add_to_cart", { dishId: "D0451", quantity: 1 }), { content: "Review" },
      { content: "Restaurants?" }, call("search_restaurants", {}), { content: "Restaurants." },
      call("search_restaurants", { cuisine: "Desserts" }), { content: "Desi Cafe 55" },
      call("get_menu", { restaurantId: "R055" }), { content: "Menu" },
      { content: "" }, { content: "Your preference is mild." },
    );
  }
  await turn("is royal co open");
  await turn("well, i waht something spicy from there");
  const spicy = preferences.spicy;
  await turn("well, are they very spicy or medium");
  const compared = preferences.spicy;
  const mildReply = await turn("i want something mild from there");
  const mild = preferences.spicy;
  await turn("ok i want veg hakka noodles combo");
  const combo = cartItems.map(d => d.id);
  await turn("ok, i want veg hakka noodles");
  await turn("i want D0451");
  if (live && !cartItems.some(d => d.id === "D0451")) {
    await turn("Replace the combo with one D0451 please.");
  }
  const noodles = cartItems.map(d => d.id);
  await turn("which hotels are open");
  await turn("restaurants");
  await turn("yes, any sweet selling restaurants");
  const desserts = await turn("desi cafe");
  const explanation = await turn("but, what is the limit? why did you not find any dish");
  expect([spicy, compared, mild, preferences.spicy]).toEqual([true, true, false, false]);
  expectMenu(mildReply, "R019");
  expect(mildReply.reply?.suggestions?.every(d => d.spiceLevel <= 2)).toBe(true);
  expect(combo).toContain("D0465");
  expect(noodles).toContain("D0451");
  expectMenu(desserts, "R055");
  expect(explanation.reply?.text).not.toContain("finish that reply");
}, 180000);
