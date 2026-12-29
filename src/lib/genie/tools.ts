import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { createTwiggyMcpServer } from "../mcp-server";
import type { AuthenticatedUser } from "../types";
import { sarvamTools, type CommerceToolName } from "../tool-specs";

const dateTool = {
  type: "function",
  function: {
    name: "current_date",
    description: "Get the current local date and time in India.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
};

export function currentDate() {
  return { date: new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "long",
  }).format(new Date()) };
}

// Per-turn transports keep the MCP server bound to the authenticated diner.
// No service URL, shared credentials or network round trip is needed.
export async function connectTools(user: AuthenticatedUser) {
  const server = createTwiggyMcpServer(user);
  const client = new Client({ name: "twiggy-chat", version: "1" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const close = async () => { await Promise.allSettled([client.close(), server.close()]); };
  try {
    await server.connect(remote);
    await client.connect(local);
    const { tools } = await client.listTools();
    // Match the connected MCP catalog to the Sarvam function schemas.
    const available = new Set(tools.map(tool => tool.name));
    const definitions = sarvamTools.filter(tool => available.has(tool.function.name));
    return {
      close,
      definitions: [...definitions, dateTool],
      async call(name: CommerceToolName, input: unknown, budget?: number) {
        // These proposals must go through the server's explicit approval flow.
        if (["place_order", "cancel_order", "update_cart_quantity", "remove_cart_item"].includes(name)) {
          throw new Error("Diner confirmation required.");
        }
        const args = z.record(z.string(), z.unknown()).parse(input);
        if (budget !== undefined && ["add_to_cart", "replace_cart_item", "preview_order"].includes(name)) {
          args.budgetLimit = budget;
        }
        const response = await client.callTool({ name, arguments: args });
        if (response.isError || !response.structuredContent) {
          const first = Array.isArray(response.content) ? response.content[0] : undefined;
          throw new Error(first?.type === "text" ? first.text : "The tool returned no verified data.");
        }
        return response.structuredContent as Record<string, unknown>;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
