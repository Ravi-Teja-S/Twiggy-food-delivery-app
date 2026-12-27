import bcrypt from "bcryptjs";
import { query } from "@/lib/db";
import { HttpError, readJson } from "@/lib/http";
import { loginSchema } from "@/lib/types";

export async function authenticatePassword(request: Request): Promise<string> {
  const input = await readJson(request, loginSchema);
  const result = await query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE lower(email) = lower($1)",
    [input.email],
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
    throw new HttpError(401, "Email or password is incorrect.");
  }
  return user.id;
}
