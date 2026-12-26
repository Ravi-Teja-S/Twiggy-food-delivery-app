import { getChatHistory, getChatSessions, runGenieTurn, type GenieEvent } from "@/lib/agent";
import { withUser } from "@/lib/api-handler";
import { HttpError, readJson } from "@/lib/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const chatRequestSchema = z.object({
  sessionId: z.string().uuid().optional(),
  text: z.string().trim().min(1).max(4_000),
});

function formatEvent(event: GenieEvent): Uint8Array {
  return new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

export const POST = withUser(async (request, user) => {
  const input = await readJson(request, chatRequestSchema);
  if (!input.text) {
    throw new HttpError(400, "Message cannot be empty.");
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: GenieEvent) => controller.enqueue(formatEvent(event));
      void runGenieTurn(input, user, request.signal, emit)
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : "Genie could not complete this request.";
          emit({ type: "error", message });
          emit({ type: "done" });
        })
        .finally(() => controller.close());
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});

export const GET = withUser(async (request, user) => {
  const sessionId = new URL(request.url).searchParams.get("sessionId");
  if (!sessionId) {
    return Response.json({ sessions: await getChatSessions(user) });
  }
  const parsed = z.string().uuid().safeParse(sessionId);
  if (!parsed.success) {
    throw new HttpError(400, "A valid sessionId query parameter is required.");
  }
  return Response.json({
    sessionId: parsed.data,
    messages: await getChatHistory(parsed.data, user),
  });
});
