import { createMcpSession } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { authenticatePassword } from "@/lib/password-login";

export async function POST(request: Request): Promise<Response> {
  try {
    const userId = await authenticatePassword(request);
    const token = await createMcpSession(userId);
    return Response.json({ token }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
