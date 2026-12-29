import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import restaurants from "../../restaurants.json";
import dishes from "../../dishes.json";

const query = vi.hoisted(() => vi.fn());
vi.mock("./db", () => ({ query, withUserLock: (_: string, run: () => unknown) => run() }));
vi.mock("./commerce", async original => ({
  ...await original<typeof import("./commerce")>(),
  viewCart: async () => ({ items: [], totalAmount: 0 }),
}));

const diner = { id: "test", email: "test@example.com", city: "Bengaluru", diet: "veg" as const, allergens: ["peanut"], budget: 500 };
const live = process.env.TWIGGY_LIVE_MENU_TEST === "1";
const history: { message: unknown }[] = [];
const responses: object[] = [];

beforeEach(() => {
  history.length = responses.length = 0;
  // Use a fixed dinner time and the project's catalog without touching a real cart.
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-29T20:00:00+05:30"));
  query.mockImplementation((sql: string, args: string[]) => {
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
  vi.stubGlobal("fetch", vi.fn(async () => {
    const delta = responses.shift();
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
  if (live) console.log(text, calls.map(c => [c.name, c.arguments]), reply?.text);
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
