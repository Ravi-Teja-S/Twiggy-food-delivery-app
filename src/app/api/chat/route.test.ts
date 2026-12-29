import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/genie/decide-preferences", () => ({ decidePreferences: async () => undefined }));
vi.mock("@/lib/db", () => ({ query, withUserLock: (_: string, run: () => unknown) => run() }));
vi.mock("@/lib/commerce", () => ({ viewCart: async () => ({ items: [], totalAmount: 0 }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("refreshes Twiggy's restricted profile from the authenticated database row on each turn", async () => {
  const row = {
    id: "user-1", email: "private@example.com", address: "Private street", diet: "veg",
    city: "Pune", allergens: ["egg"], default_budget: 500, latitude: 18.52, longitude: 73.85,
  };
  query.mockImplementation((sql: string) => {
    if (sql.includes("JOIN users")) return { rows: [row] };
    if (sql.includes("FROM chat_sessions")) return { rows: [{ id: "session", search_city: "Mumbai" }] };
    if (sql.includes("FROM user_shopping_state")) {
      return { rows: [{ constraints: { allergens: ["soy"], budgetLimit: 300, maxEtaMinutes: 25 } }] };
    }
    return { rows: [] };
  });
  const prompts: string[] = [];
  vi.stubEnv("SARVAM_API_KEY", "test-only");
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    prompts.push(JSON.parse(init.body).messages[0].content);
    return new Response('data: {"choices":[{"delta":{"content":"Hello!"}}]}\n\n');
  }));
  for (const city of ["Pune", "Chennai"]) {
    row.city = city;
    const response = await POST(new Request("https://twiggy.test/api/chat", {
      method: "POST",
      headers: { authorization: "Bearer test-token", "content-type": "application/json" },
      body: JSON.stringify({ text: "Hello", user_profile: { city: "Mumbai", diet: "nonveg" } }),
    }));
    expect(await response.text()).toContain("Hello!");
    const prompt = prompts.at(-1)!;
    expect(prompt).toMatch(/^You are Twiggy/);
    expect(prompt).not.toMatch(/user-1|private@example|Private street|18\.52|73\.85|Mumbai|nonexistent|\{user_profile\}/);
    const profile = JSON.parse(prompt.split("### Active User Profile Context\n")[1]!.split("\n")[0]!);
    expect(profile).toEqual({
      city, diet: row.diet, allergens: [...row.allergens, "soy"], budget: row.default_budget,
      max_total: 300, maxEtaMinutes: 25,
    });
    row.diet = "jain";
    row.allergens = ["peanut"];
    row.default_budget = 450;
  }
  expect(prompts).toHaveLength(2);
});
