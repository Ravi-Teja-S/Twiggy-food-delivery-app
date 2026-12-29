import type { AuthenticatedUser } from "../types";
import type { ChatMessage } from "./conversation";
import { readSarvamStream } from "./sarvam";
import { connectTools } from "./tools";

const maxIterations = 6;

// The agent appends verified results to messages between model steps.
// Returning early for a confirmation or an aborted request also closes MCP.
export async function* agentSteps(
  user: AuthenticatedUser,
  signal: AbortSignal,
  messages: ChatMessage[],
  prompt: () => string,
) {
  const tools = await connectTools(user);
  try {
    for (let i = 0; i < maxIterations; i++) {
      signal.throwIfAborted();
      const response = await readSarvamStream(
        [{ role: "system", content: prompt() }, ...messages], signal, tools.definitions,
      );
      yield { response, tools, lastStep: i === maxIterations - 1 };
      if (!response.toolCalls.length) return;
    }
  } finally {
    await tools.close();
  }
}
