import { beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import type { AuthenticatedUser } from "./types";
import { parseFollowUp } from "./follow-up";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), cart: vi.fn(), update: vi.fn(), search: vi.fn(),
}));
vi.mock("./db", () => ({
  query: mocks.query, withUserLock: (_id: string, run: () => unknown) => run(),
}));
vi.mock("./commerce", () => ({
  viewCart: mocks.cart, updateCartItemQuantity: mocks.update, searchDishes: mocks.search,
}));

const user: AuthenticatedUser = { id: "u", email: "test@example.com", city: "Bengaluru", budget: 400, allergens: [], diet: "veg" };
const context = { city: user.city, query: "dosa", cuisines: ["South Indian"], vegetarian: true, spicy: true, minRating: 4 };
const dishes = ["A", "A", "B"].map((restaurantName, i) => ({
  name: "Dosa " + i, id: String(i), restaurantName, restaurantId: restaurantName,
  price: 150 - i * 10, etaMinutes: 20 + i, rating: 4, spiceLevel: 3, prepMinutes: 5,
  exactMatch: true, cuisine: "South Indian", orderability: { allowed: true, reasons: [] },
}));
const page = { dishes, searchContext: context, nextCursor: "3.0123456789abcdef" };
let history: unknown[];
beforeEach(() => {
  vi.clearAllMocks();
  history = [
    { role: "assistant", content: "Options", suggestions: dishes },
    { role: "tool", name: "search_dishes", content: JSON.stringify(page) },
  ];
  mocks.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] :
      sql.includes("FROM chat_messages") ? history.map(message => ({ message })) : [],
  }));
  mocks.search.mockResolvedValue({ ...page, dishes: [] });
  mocks.cart.mockResolvedValue({ items: [] });
});
async function turn(text: string) {
  const events: GenieEvent[] = [];
  await runGenieTurn({ text, sessionId: "s" }, user, new AbortController().signal, e => events.push(e));
  expect(events.at(-1)?.type).toBe("done");
  return events.find(e => e.type === "text")?.text;
}

it.each([
  ["Show me cheaper ones.", { maxPrice: 129 }],
  ["Can you get it delivered faster?", { maxEtaMinutes: 19 }],
  ["Something similar but less spicy.", { spicy: false }],
  ["cheaper and faster", { maxPrice: 129, maxEtaMinutes: 19 }],
])("refines the existing search for %s without reusing a cursor", async (text, changes) => {
  await turn(text);
  expect(mocks.search.mock.calls[0]?.[1]).toMatchObject({ ...context, ...changes });
  expect(mocks.search.mock.calls[0]?.[1].cursor).toBeUndefined();
});

it("paginates only the prior search", async () => {
  await turn("more options");
  expect(mocks.search.mock.calls[0]?.[1]).toMatchObject({ ...context, cursor: page.nextCursor });
});
it("does not reuse results after a topic change", async () => {
  history.unshift({ role: "user", content: "start over" });
  expect(await turn("cheaper")).toContain("Which dish");
  expect(mocks.search).not.toHaveBeenCalled();
});
it("resolves the second distinct restaurant in card order", async () => {
  expect(await turn("What about the second restaurant?")).toContain("From B");
});
it("sets the absolute quantity only for a single cart item", async () => {
  history = [];
  mocks.cart.mockResolvedValue({ items: dishes.slice(0, 1) });
  mocks.update.mockResolvedValue({ totalAmount: 300 });
  expect(await turn("Actually, make it two.")).toContain("300");
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: "u" }), "0", 2);
});
it("clarifies ambiguous edits without writing", async () => {
  history = [];
  mocks.cart.mockResolvedValue({ items: dishes });
  expect(await turn("make it 2")).toContain("Which cart item");
  expect(await turn("Replace that with something healthier.")).toContain("Which dish");
  expect(mocks.update).not.toHaveBeenCalled();
});
it("leaves named dishes to normal discovery", () => {
  expect(parseFollowUp("show me cheaper dosa")).toBeUndefined();
});

it("does not relabel an unrelated later search as an exact dish or an alternative", async () => {
  history = [];
  const responses = ["Chicken Biryani", "Chicken", ""];
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn(async () => {
    const query = responses.shift();
    const delta = query ? { tool_calls: [{ index: 0, id: query, function: {
      name: "search_dishes", arguments: JSON.stringify({ query }),
    } }] } : { content: "Here are chicken dishes." };
    return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\ndata: [DONE]\n\n");
  }));
  mocks.search.mockResolvedValueOnce({ ...page, dishes: [] }).mockResolvedValueOnce({
    ...page, dishes: [{ ...dishes[0], name: "Chicken Kathi Roll", exactMatch: true, cuisine: "Street Food" }],
  });
  try {
    const reply = await turn("chicken biryani for two");
    expect(reply).toContain("couldn't find");
    expect(reply).not.toContain("Chicken Kathi Roll");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it.each([
  ["jain food, gluten free", undefined],
  ["a vegetarian dinner without dairy under 350", undefined],
  ["Chinese food, I am allergic to soy", "Chinese"],
  ["a dessert under 150", "Desserts"],
])("keeps meal and allergy words out of dish names for %s", async (text, cuisine) => {
  history = [];
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Response(
    'data: {"choices":[{"delta":{"content":"Please choose."}}]}\n\ndata: [DONE]\n\n',
  )));
  try {
    await turn(text);
    const filters = mocks.search.mock.calls[0]?.[1];
    expect(filters).toBeDefined();
    expect(filters.query).toBeUndefined();
    if (cuisine) expect(filters.cuisines).toEqual([cuisine]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it.each([
  ["Nanage uppittu beku", "Upma", "Uppittu", "Rava Upma", true],
  ["Uthappam irukka?", "Uttapam", "Uthappam", "Masala Dosa", false],
  ["ನನಗೆ ಉಪ್ಪಿಟ್ಟು ಬೇಕು", "Upma", "Uppittu", "Rava Upma", true],
])("keeps Sarvam's dish interpretation for %s", async (text, query, alias, name, exactMatch) => {
  history = [];
  const args = { query, cuisines: context.cuisines, equivalentNames: [alias], similarDishes: ["Masala Dosa"] };
  const stream = (delta: object) => new Response(
    "data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n" +
    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n',
  );
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: "search", function: { name: "search_dishes", arguments: JSON.stringify(args) } }] }))
    .mockResolvedValueOnce(stream({ content: "Yaava dish beku?" }));
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", fetchMock);
  mocks.search.mockResolvedValue({ ...page, dishes: [{ ...dishes[0], name, exactMatch }] });
  try {
    const reply = await turn(text);
    expect(mocks.search.mock.calls[0]?.[1]).toMatchObject(args);
    expect(reply).toContain(name);
    expect(reply).toContain("Yaava dish beku?");
    expect(reply?.includes("similar dishes")).toBe(!exactMatch);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body).toMatchObject({ parallel_tool_calls: false, stream_options: { include_usage: true } });
    expect(body.messages[0].content).toContain("Rava Upma");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
