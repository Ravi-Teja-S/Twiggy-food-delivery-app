import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ZodError) {
    return Response.json(
      { error: "Invalid request.", details: error.issues },
      { status: 400 },
    );
  }
  if (error instanceof HttpError) {
    return Response.json({ error: error.message }, { status: error.status });
  }

  console.error("Unhandled API error.", error);
  return Response.json({ error: "Internal server error." }, { status: 500 });
}

export function requireUser(
  user: Awaited<ReturnType<typeof import("@/lib/auth").getAuthenticatedUser>>,
) {
  if (!user) {
    throw new HttpError(401, "A valid bearer token is required.");
  }
  return user;
}

export async function readJson<T>(request: Request, schema: { parse(value: unknown): T }): Promise<T> {
  const maxBytes = 64 * 1024;
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && Number(declaredLength) > maxBytes) {
    throw new HttpError(413, "Request body is too large.");
  }

  const reader = request.body?.getReader();
  if (!reader) {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Request body is too large.");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Request body must be valid JSON.");
  }

  let body: unknown;
  try {
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  return schema.parse(body);
}
