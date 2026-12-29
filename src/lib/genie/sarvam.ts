import { z } from "zod";
import type { ChatMessage, ModelMessage, ToolCall } from "./conversation";

const streamChunkSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    delta: z.object({
      content: z.string().nullable().optional(),
      tool_calls: z.array(z.object({
        index: z.number().int(),
        id: z.string().optional(),
        type: z.literal("function").optional(),
        function: z.object({
          name: z.string().optional(),
          arguments: z.string().optional(),
        }).optional(),
      })).optional(),
    }).optional(),
  })).optional().default([]),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
  }).optional(),
});

type AgentToolCall = {
  id: string;
  name: string;
  arguments: string;
};

type SarvamStreamResult = {
  message: ChatMessage;
  toolCalls: AgentToolCall[];
  promptTokens: number;
  completionTokens: number;
  finishReason?: string;
};

function getModelMessages(messages: ModelMessage[]) {
  // Local searches are saved for follow-ups but have no matching model tool call.
  const calls = new Set(messages.flatMap(m => m.role === "assistant" ? m.tool_calls?.map(c => c.id) ?? [] : []));
  return messages.filter(m => m.role !== "tool" || calls.has(m.tool_call_id ?? "")).map((message) => {
    const modelMessage = { ...message } as ChatMessage;
    delete modelMessage.resetDiscovery;
    delete modelMessage.suggestions;
    delete modelMessage.suggestionCity;
    delete modelMessage.cartEdit;
    return {
      ...modelMessage,
      ...(message.role === "assistant" && message.content === undefined ? { content: null } : {}),
    };
  });
}

export async function readSarvamStream(
  messages: ModelMessage[],
  signal: AbortSignal,
  tools: readonly unknown[],
): Promise<SarvamStreamResult> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is missing. Set it in .env.local or Vercel environment variables to use Genie.");
  }
  const endpoint = process.env.SARVAM_API_BASE_URL ?? "https://api.sarvam.ai/v2/chat/completions";
  const model = process.env.SARVAM_MODEL ?? "sarvam-105b";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      model,
      messages: getModelMessages(messages),
      tools,
      temperature: 0.1,
      tool_choice: "auto",
      parallel_tool_calls: false,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 1200,
      ...(model === "sarvam-105b-conversations" ? {} : { reasoning_effort: "medium" }),
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 800);
    throw new Error(`Sarvam API returned ${response.status}: ${body || response.statusText}`);
  }
  if (!response.body) {
    throw new Error("Sarvam API returned no streaming response body.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  let buffer = "";
  let content = "";
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason: string | undefined;

  const readEvent = (block: string) => {
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith("data:")) {
        continue;
      }
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") {
        continue;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(data);
      } catch {
        throw new Error("Sarvam returned a malformed streaming event.");
      }
      const chunk = streamChunkSchema.parse(raw);
      promptTokens = chunk.usage?.prompt_tokens ?? promptTokens;
      completionTokens = chunk.usage?.completion_tokens ?? completionTokens;
      const choice = chunk.choices[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta;
      if (delta?.content) {
        content += delta.content;
      }
      for (const callDelta of delta?.tool_calls ?? []) {
        const existing = calls.get(callDelta.index) ?? { id: "", name: "", arguments: "" };
        calls.set(callDelta.index, {
          id: callDelta.id ?? existing.id,
          name: `${existing.name}${callDelta.function?.name ?? ""}`,
          arguments: `${existing.arguments}${callDelta.function?.arguments ?? ""}`,
        });
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        readEvent(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      readEvent(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls: AgentToolCall[] = [];
  for (const [, call] of [...calls.entries()].sort(([left], [right]) => left - right)) {
    if (!call.id || !call.name) {
      throw new Error("Sarvam returned an incomplete tool call.");
    }
    toolCalls.push(call);
  }
  const normalizedCalls: ToolCall[] = toolCalls.map((call) => ({
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.arguments },
  }));
  const message: ChatMessage = {
    role: "assistant",
    content: content || null,
    ...(normalizedCalls.length > 0 ? { tool_calls: normalizedCalls } : {}),
  };

  return { message, toolCalls, promptTokens, completionTokens, ...(finishReason ? { finishReason } : {}) };
}
