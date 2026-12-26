import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { searchContextSchema } from "./dish-search";
import { expect, it, vi } from "vitest";
import { createTwiggyMcpServer } from "./mcp-server";
import { executeAgentTool, sarvamTools, toolInputSchemas } from "./tool-specs";
import type { AuthenticatedUser } from "./types";

const profile: AuthenticatedUser = {
  id: "test", email: "test@example.com", diet: "veg", city: "Bengaluru", budget: 300, allergens: [],
};

vi.mock("./db", () => ({
  query: async (sql: string) => {
    if (sql.includes("FROM restaurants r")) return { rows: [{
      id: "R1", name: "Cafe", cuisine: "South Indian", city: "Bengaluru", rating: 4,
      latitude: 12.97, longitude: 77.59, is_open: true, open_hours: "06:00-23:00", price_band: 1,
    }] };
    if (!sql.includes("FROM dishes d")) throw new Error("Unexpected query");
    return { rows: Array.from({ length: 4 }, (_, i) => ({
      id: "D" + i, restaurant_id: "R1", name: "Rava Upma " + i, veg_type: "veg",
      spice_level: 1, allergens: [], prep_minutes: 12, jain_friendly: false, price: 90, rating: 4,
    })) };
  },
}));

it("rejects duplicate pagination fields and aliases without a query", () => {
  for (const input of [{ nextCursor: "3" }, { searchContext: {} }, { equivalentNames: ["Upma"] }, { similarDishes: ["Idli"] }]) {
    expect(toolInputSchemas.search_dishes.safeParse(input).success).toBe(false);
  }
});

it("publishes one flat contract and pages the same results as Genie", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T08:00:00Z"));
  const server = createTwiggyMcpServer(profile);
  const client = new Client({ name: "dish-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  const call = (args: Record<string, unknown>) => client.callTool({ name: "search_dishes", arguments: args });
  try {
    await server.connect(right);
    await client.connect(left);
    const tool = (await client.listTools()).tools.find(t => t.name === "search_dishes")!;
    const chat = sarvamTools.find(t => t.function.name === "search_dishes")!;
    const keys = Object.keys(tool.inputSchema.properties ?? {}).sort();
    expect(keys).toEqual(Object.keys(chat.function.parameters.properties ?? {}).sort());
    expect(keys).toContain("cursor");
    expect(keys).not.toContain("searchContext");
    expect(keys).not.toContain("nextCursor");
    expect(Object.keys(tool.outputSchema?.properties ?? {}).sort()).toEqual(["dishes", "nextCursor", "searchContext"]);
    const first = await call({ query: "Upma" });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent).toEqual(await executeAgentTool("search_dishes", { query: "Upma" }, profile));
    const input = { query: "Uppittu", equivalentNames: ["Upma"], spicy: false, maxPrice: 100 };
    const result = z.strictObject({
      dishes: z.array(z.unknown()),
      searchContext: searchContextSchema,
      nextCursor: z.string().nullable(),
    });
    const page = result.parse((await call(input)).structuredContent);
    expect(page.dishes).toHaveLength(3);
    expect(page.searchContext).toMatchObject(input);
    const next = { ...page.searchContext, cursor: page.nextCursor };
    const last = result.parse((await call(next)).structuredContent);
    expect(last.nextCursor).toBeNull();
    expect(last.dishes).toMatchObject([{ id: "D3", exactMatch: true }]);
    expect((await call({ ...next, maxPrice: 95 })).isError).toBe(true);
    expect((await call({ ...next, spicy: true })).isError).toBe(true);
    expect((await call({ query: "Dosa" })).structuredContent).toMatchObject({ dishes: [], nextCursor: null });
  } finally {
    vi.useRealTimers();
    await client.close();
    await server.close();
  }
});
