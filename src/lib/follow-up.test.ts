import { beforeEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "./agent";
import type { AuthenticatedUser } from "./types";
import { parseFollowUp } from "./follow-up";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), cart: vi.fn(), update: vi.fn(), search: vi.fn(),
}));
vi.mock("@/lib/genie/decide-preferences", () => ({ decidePreferences: async () => undefined }));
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
  vegType: "veg", jainFriendly: false, allergens: [],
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
async function turn(text: string, diner = user, events: GenieEvent[] = []) {
  await runGenieTurn({ text, sessionId: "s" }, diner, new AbortController().signal, e => events.push(e));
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

it.each([
  ["Suggest a Jain lunch", "jain", true],
  ["Suggest a vegetarian dinner", "veg", true],
  ["Suggest a vegan dinner", "veg", true],
  ["Suggest a non-veg dinner", "nonveg", false],
  ["Suggest a non vegetarian dinner", "nonveg", false],
] as const)("persists the requested diet before searching for %s", async (text, diet, vegOnly) => {
  history = [];
  mocks.search.mockResolvedValue({ ...page, nextCursor: null });
  const events: GenieEvent[] = [];
  const reply = await turn(text, { ...user, diet: "nonveg" }, events);
  const [profile, filters] = mocks.search.mock.calls[0]!;
  expect(events.find(e => e.type === "tool_start")).toMatchObject({ name: "search_dishes", arguments: filters });
  expect(profile.diet).toBe(diet);
  expect(Boolean(filters.vegetarian)).toBe(vegOnly);
  const saved = mocks.query.mock.calls.find(([sql]) => sql.includes("INSERT INTO user_shopping_state"));
  expect(JSON.parse(saved![1][1]).diet).toBe(diet);
  if (text.includes("vegan")) {
    expect(profile.allergens).toEqual(expect.arrayContaining(["dairy", "egg"]));
    expect(reply).toContain("can’t verify");
  }
});

it("retains vegan exclusions and the saved allergy on the next request", async () => {
  history = [];
  let constraints: unknown;
  mocks.query.mockImplementation((sql: string, values: string[]) => {
    if (sql.includes("INSERT INTO user_shopping_state")) constraints = JSON.parse(values[1]!);
    return { rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] :
      sql.includes("FROM user_shopping_state") ? [{ constraints }] : [] };
  });
  mocks.search.mockResolvedValue({ ...page, nextCursor: null });
  const diner = { ...user, diet: "nonveg" as const, allergens: ["peanut"] };
  await turn("suggest a vegan dinner", diner);
  await turn("show me Chinese food", diner);
  expect(mocks.search.mock.calls[1]?.[0]).toMatchObject({
    diet: "veg", allergens: expect.arrayContaining(["peanut", "dairy", "egg"]),
  });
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
  mocks.cart.mockResolvedValue({ items: [{ ...dishes[0], quantity: 1 }] });
  mocks.update.mockResolvedValue({ items: [{ ...dishes[0], quantity: 2 }], totalAmount: 300 });
  expect(await turn("Actually, make it two.")).toContain("300");
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: "u" }), "0", 2,
    expect.objectContaining({ expectedQuantity: 1, snapshot: expect.any(String) }));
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

it("does not accept Mutton Biryani as a model-provided equivalent of Chicken Biryani", async () => {
  history = [];
  const args = { query: "Chicken Biryani", equivalentNames: ["Chicken Biryani", "Mutton Biryani"], cuisines: ["Biryani"] };
  const stream = (delta: object) => new Response(
    "data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\ndata: [DONE]\n\n",
  );
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: "search", function: {
      name: "search_dishes", arguments: JSON.stringify(args),
    } }] }))
    .mockResolvedValueOnce(stream({ content: "Choose a dish." })));
  mocks.search.mockResolvedValue({ ...page, dishes: [
    { ...dishes[0], cuisine: "Biryani", name: "Mutton Biryani" },
    { ...dishes[1], cuisine: "Biryani", name: "Hyderabadi Chicken Biryani (Regular)" },
  ] });
  try {
    const events: GenieEvent[] = [];
    const reply = await turn("chicken biryani for two", { ...user, diet: "nonveg" }, events);
    expect(events.find(e => e.type === "tool_start")).toMatchObject({
      name: "search_dishes", arguments: mocks.search.mock.calls[0]?.[1],
    });
    expect(mocks.search.mock.calls[0]?.[1].equivalentNames).toEqual(["Chicken Biryani"]);
    expect(reply).toContain("Hyderabadi Chicken Biryani");
    expect(reply).not.toContain("Mutton");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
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
  const stream = (delta: object) => new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(stream({ tool_calls: [{ index: 0, id: "browse", function: {
      name: "search_dishes", arguments: JSON.stringify(cuisine ? { cuisines: [cuisine] } : {}),
    } }] }))
    .mockResolvedValueOnce(stream({ content: "Please choose." })));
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
  ["Show me dosa in Pune", "Dosa", "Dosai", "Masala Dosa", true],
  ["Show me dosa in Bombay", "Dosa", "Dosai", "Masala Dosai", true],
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
    expect(mocks.search.mock.calls[0]?.[1]).toMatchObject({ city: user.city, maxPrice: user.budget });
    expect(reply).toContain(name);
    expect(reply).toContain("Yaava dish beku?");
    expect(reply?.includes("similar dishes")).toBe(!exactMatch);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body).toMatchObject({ parallel_tool_calls: false, stream_options: { include_usage: true } });
    expect(body.messages[0].content).toContain("You are Twiggy");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it.each([
  "Hey, how does this work?",
  "I want to understand how delivery works",
  "Can you explain the difference between those dosas?",
  "something nice",
  "నాకు సహాయం చేస్తావా?",
  "more options",
  "Can I start over without losing my cart?",
  "How late can I cancel my order?",
  "remove the thing I mentioned earlier",
])("keeps Sarvam's conversational reply for %s without forcing a search", async text => {
  history = [{ role: "assistant", content: "How can I help?" }];
  if (text.includes("cart") || text.startsWith("remove")) {
    mocks.cart.mockResolvedValue({ items: [{ ...dishes[0], quantity: 1 }] });
  }
  const content = "Would you like me to explain delivery times?";
  const request = vi.fn().mockResolvedValue(new Response(
    "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n",
  ));
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", request);
  try {
    expect(await turn(text)).toBe(content);
    expect(request).toHaveBeenCalledOnce();
    expect(JSON.parse(request.mock.calls[0]![1].body).messages.slice(-2)).toEqual([
      ...history, { role: "user", content: text },
    ]);
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
