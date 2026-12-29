import { randomUUID } from "node:crypto";
import { z } from "zod";
import { pendingCartEdit, type PendingCartEdit } from "../cart-edits";
import { query } from "../db";
import { HttpError } from "../http";
import type { AuthenticatedUser } from "../types";

const toolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function"),
  function: z.object({
    name: z.string(),
    arguments: z.string(),
  }),
});

const dishRecommendationSchema = z.object({
  id: z.string(),
  restaurantId: z.string().optional(),
  name: z.string(),
  restaurantName: z.string(),
  price: z.number().nonnegative(),
  rating: z.number().min(0).max(5),
  spiceLevel: z.number().min(0).max(5),
  etaMinutes: z.number().int().nonnegative(),
  exactMatch: z.boolean().optional(),
});

const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant", "tool", "system"]),
  content: z.string().nullable().optional(),
  resetDiscovery: z.literal(true).optional(),
  suggestionCity: z.string().optional(),
  suggestions: z.array(dishRecommendationSchema).max(3).optional(),
  cartEdit: pendingCartEdit.optional(),
  tool_calls: z.array(toolCallSchema).optional(),
  tool_call_id: z.string().optional(),
  name: z.string().optional(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;
export type ModelMessage = ChatMessage | { role: "system"; content: string };
export type DishRecommendation = {
  id: string;
  restaurantId?: string | undefined;
  name: string;
  restaurantName: string;
  cuisine?: string | undefined;
  price: number;
  rating: number;
  spiceLevel: number;
  etaMinutes: number;
  exactMatch?: boolean | undefined;
};

export type GenieEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string; suggestions?: DishRecommendation[]; cartEditPending?: boolean }
  | { type: "tool_start"; name: string; arguments: unknown }
  | { type: "tool_result"; name: string; result: unknown; isError: boolean }
  | { type: "cart"; cart: unknown }
  | { type: "preview"; preview: unknown }
  | { type: "cancel_request"; orders: { id: string; totalAmount: number }[] }
  | { type: "order"; order: unknown }
  | { type: "error"; message: string }
  | { type: "metrics"; toolCalls: number; promptTokens: number; completionTokens: number; latencyMs: number }
  | { type: "done" };

export async function saveMessage(sessionId: string, message: ChatMessage): Promise<void> {
  await query(
    "INSERT INTO chat_messages (session_id, message) VALUES ($1, $2::jsonb)",
    [sessionId, JSON.stringify(message)],
  );
}

export async function loadMessages(sessionId: string): Promise<ChatMessage[]> {
  const result = await query<{ message: unknown }>(
    `SELECT message FROM chat_messages
     WHERE session_id = $1 ORDER BY id DESC LIMIT 100`,
    [sessionId],
  );
  return result.rows
    .reverse()
    .map((row) => chatMessageSchema.parse(row.message));
}

export async function getChatHistory(sessionId: string, user: AuthenticatedUser) {
  await verifySession(sessionId, user.id);
  const messages = await loadMessages(sessionId);
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .filter((message) => typeof message.content === "string")
    .map((message) => ({
      role: message.role,
      content: message.content ?? "",
      ...(message.cartEdit ? { cartEditPending: true } : {}),
    }));
}

export async function getChatSessions(user: AuthenticatedUser) {
  const result = await query<{
    id: string;
    title: string | null;
    last_message_at: Date;
  }>(
    `SELECT s.id,
            (SELECT m.message->>'content'
             FROM chat_messages m
             WHERE m.session_id = s.id AND m.message->>'role' = 'user'
             ORDER BY m.id ASC LIMIT 1) AS title,
            COALESCE((SELECT max(m.created_at) FROM chat_messages m WHERE m.session_id = s.id), s.created_at) AS last_message_at
     FROM chat_sessions s
     WHERE s.user_id = $1
       AND EXISTS (SELECT 1 FROM chat_messages m WHERE m.session_id = s.id AND m.message->>'role' IN ('user', 'assistant'))
     ORDER BY last_message_at DESC
     LIMIT 50`,
    [user.id],
  );
  return result.rows.map((session) => ({
    id: session.id,
    title: session.title?.trim().slice(0, 90) || "New conversation",
    updatedAt: session.last_message_at.toISOString(),
  }));
}

export async function createSession(userId: string): Promise<string> {
  const sessionId = randomUUID();
  await query("INSERT INTO chat_sessions (id, user_id) VALUES ($1, $2)", [sessionId, userId]);
  return sessionId;
}

export async function verifySession(sessionId: string, userId: string) {
  const result = await query<{
    id: string;
    pending_confirmation_id: string | null;
    pending_high_value_amount: number | null;
    budget_limit: number | null;
  }>(
    `SELECT id, pending_confirmation_id, pending_high_value_amount, budget_limit
     FROM chat_sessions WHERE id = $1 AND user_id = $2`,
    [sessionId, userId],
  );
  const session = result.rows[0];
  if (!session) {
    throw new HttpError(404, "Chat session not found.");
  }
  return session;
}


export async function chatInput(
  input: { sessionId?: string | undefined; text: string },
  user: AuthenticatedUser,
  resetDiscovery: boolean,
) {
  const sessionId = input.sessionId ?? await createSession(user.id);
  const session = await verifySession(sessionId, user.id);
  const previousMessages = await loadMessages(sessionId);
  const message: ChatMessage = { role: "user", content: input.text, ...(resetDiscovery ? { resetDiscovery: true } : {}) };
  await saveMessage(sessionId, message);
  return { sessionId, session, previousMessages, message };
}

export async function chatOutput(
  sessionId: string, city: string, emit: (event: GenieEvent) => void,
  text: string, suggestions?: DishRecommendation[], cartEdit?: PendingCartEdit,
) {
  const cards = suggestions?.length ? { suggestions } : {};
  await saveMessage(sessionId, {
    role: "assistant", content: text, ...cards,
    ...(suggestions?.length ? { suggestionCity: city } : {}),
    ...(cartEdit ? { cartEdit } : {}),
  });
  emit({ type: "text", text, ...cards, ...(cartEdit ? { cartEditPending: true } : {}) });
}
