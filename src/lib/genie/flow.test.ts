import { afterEach, expect, it, vi } from "vitest";
import { runGenieTurn, type GenieEvent } from "../agent";
import { toolInputSchemas } from "../tool-specs";
import { connectTools, currentDate } from "./tools";

const db = vi.hoisted(() => ({ query: vi.fn(), cart: vi.fn(), place: vi.fn(), preview: vi.fn() }));
vi.mock("@/lib/genie/decide-preferences", () => ({ decidePreferences: async () => undefined }));
vi.mock("../db", () => ({ query: db.query, withUserLock: (_: string, run: () => unknown) => run() }));
vi.mock("../commerce", () => ({ viewCart: db.cart, placeOrder: db.place, previewOrder: db.preview }));

const user = { id: "test", city: "Pune", diet: "veg" as const, allergens: [], budget: 400, email: "test@example.com" };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

it("exposes all connected MCP tools and keeps final placement in Order Review", async () => {
  const tools = await connectTools(user);
  try {
    expect(tools.definitions.map(t => t.function.name).sort()).toEqual(
      [...Object.keys(toolInputSchemas), "current_date"].sort(),
    );
    for (const name of ["place_order", "cancel_order", "remove_cart_item", "update_cart_quantity"] as const) {
      await expect(tools.call(name, {})).rejects.toThrow("Diner confirmation required");
    }
    expect(currentDate().date).toBeTruthy();
  } finally {
    await tools.close();
  }
});

it("feeds parsing errors and tool results back to Sarvam and stops after six iterations", async () => {
  db.cart.mockResolvedValue({ items: [], totalAmount: 0 });
  vi.stubEnv("SARVAM_API_KEY", "offline-test");
  db.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] : [],
  }));
  const requests: { temperature: number; messages: {content: string}[] }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const id = String(requests.length);
    const delta = { tool_calls: [{ index: 0, id, function: {
      name: "current_date", arguments: id === "1" ? "{" : "{}",
    } }] };
    return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
  }));
  const events: GenieEvent[] = [];
  await runGenieTurn({ text: "What day is it?", sessionId: "s" }, user,
    new AbortController().signal, e => events.push(e));
  expect(requests).toHaveLength(6);
  expect(requests[0]?.temperature).toBe(0.1);
  expect(requests[1]?.messages.at(-1)?.content).toContain("Malformed tool arguments");
  expect(JSON.parse(requests[2]!.messages.at(-1)!.content)).toHaveProperty("date");
  expect(events.filter(e => e.type === "done")).toHaveLength(1);
  expect(events.some(e => e.type === "preview")).toBe(false);
});

it("exposes place_order to Sarvam and sends a placement request to Order Review", async () => {
  vi.stubEnv("SARVAM_API_KEY", "offline-test");
  db.query.mockImplementation((sql: string) => ({
    rows: sql.includes("FROM chat_sessions") ? [{ id: "s" }] : [],
  }));
  db.cart.mockResolvedValue({ items: [{ id: "d1", name: "Dosa", quantity: 1 }], totalAmount: 120 });
  db.preview.mockResolvedValue({ confirmationId: "review", etaMinutes: 20 });
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    const names = JSON.parse(init.body).tools.map((t: { function: { name: string } }) => t.function.name);
    expect(names).toContain("place_order");
    const delta = { tool_calls: [{ index: 0, id: "checkout", function: {
      name: "place_order", arguments: JSON.stringify({ deliveryConfirmed: true, highValueConfirmed: true }),
    } }] };
    return new Response("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
  }));
  const events: GenieEvent[] = [];
  await runGenieTurn({ text: "Place my order", sessionId: "s" }, user,
    new AbortController().signal, e => events.push(e));
  expect(events.find(e => e.type === "preview")).toMatchObject({ preview: { confirmationId: "review" } });
  expect(events.find(e => e.type === "text")?.text).toContain("Order Review");
  expect(db.place).not.toHaveBeenCalled();
});
