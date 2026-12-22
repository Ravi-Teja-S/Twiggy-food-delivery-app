import { query } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  await query("SELECT 1");
  return Response.json({ status: "ok" });
}
