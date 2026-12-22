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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
  return schema.parse(body);
}
