import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { parseCycleConstraints } from "./agent";
import { createTwiggyMcpServer } from "./mcp-server";
import { sarvamTools, toolInputSchemas } from "./tool-specs";
import type { AuthenticatedUser } from "./types";

it("exposes documented MCP contracts without advertising UI-only operations to Genie", async () => {
  const server = createTwiggyMcpServer({} as AuthenticatedUser);
  const client = new Client({ name: "contract-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(right);
    await client.connect(left);
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name).sort()).toEqual(Object.keys(toolInputSchemas).sort());
    for (const tool of tools) {
      expect(tool.outputSchema?.type).toBe("object");
      for (const field of Object.values(tool.inputSchema.properties ?? {})) {
        expect(field).toHaveProperty("description");
      }
    }
    const chat = JSON.parse(JSON.stringify(sarvamTools)) as typeof sarvamTools;
    expect(chat.map(t => t.function.name).sort()).toEqual(
      tools.map(t => t.name).filter(n => !["place_order", "add_to_cart"].includes(n)).sort(),
    );
    for (const { function: fn } of chat) {
      expect(fn.parameters).toMatchObject({ type: "object", additionalProperties: false });
      expect(fn.description).toEqual(tools.find(t => t.name === fn.name)?.description);
      for (const field of Object.values(fn.parameters.properties ?? {})) {
        expect(field).toHaveProperty("description");
      }
    }
  } finally {
    await client.close();
    await server.close();
  }
});

it("distinguishes mild requests from spicy ones and unspecified preferences", () => {
  for (const text of ["not spicy", "less spicy", "mild"]) {
    expect(parseCycleConstraints(text).spicy).toBe(false);
  }
  expect(parseCycleConstraints("extra spicy").spicy).toBe(true);
  expect(parseCycleConstraints("dosa").spicy).toBeUndefined();
});
