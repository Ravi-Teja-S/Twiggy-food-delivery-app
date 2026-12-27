import { NextResponse } from "next/server";
import { getAuthenticatedSession, getAuthenticatedUser } from "@/lib/auth";
import { accountChanges } from "@/lib/account";
import { inTransaction, query } from "@/lib/db";
import { errorResponse, HttpError, readJson } from "@/lib/http";
import { profileSchema } from "@/lib/types";
import { canonicalCity } from "@/lib/cities";
import { z } from "zod";

export const runtime = "nodejs";

const profileUpdateSchema = z.object({
  ...profileSchema.shape,
  // Signup defaults must never overwrite omitted fields on a partial update.
  allergens: profileSchema.shape.allergens.removeDefault(),
  budget: profileSchema.shape.budget.removeDefault(),
  account: accountChanges.optional(),
  clearPin: z.boolean().optional(),
  confirmCityChange: z.boolean().optional(),
}).partial().refine(
  (profile) =>
    (profile.latitude === undefined && profile.longitude === undefined) ||
    (profile.latitude !== undefined && profile.longitude !== undefined),
  { message: "Latitude and longitude must be updated together." },
);

async function withDetails(user: { id: string }) {
  const result = await query(
    "SELECT to_jsonb(u)->'account_details' AS account FROM users u WHERE id = $1", [user.id],
  );
  return { ...user, account: result.rows[0]?.account ?? {} };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await getAuthenticatedSession(request);
    if (!session) {
      throw new HttpError(401, "A valid bearer token is required.");
    }
    const response = NextResponse.json({ user: await withDetails(session.user) });
    response.headers.set("Cache-Control", "private, no-store");
    if (session.type === "WEB") response.headers.set("X-Twiggy-Session", session.id);
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      throw new HttpError(401, "A valid bearer token is required.");
    }
    const input = await readJson(request, profileUpdateSchema);
    const nextCity = input.city === undefined ? user.city : canonicalCity(input.city);
    if (!nextCity) {
      throw new HttpError(400, "Choose one of the supported delivery cities: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, or Pune.");
    }
    const cityChanged = nextCity !== canonicalCity(user.city);
    if (cityChanged && input.confirmCityChange !== true) {
      throw new HttpError(409, "Confirm that your delivery address is in the new city before changing your delivery city.");
    }
    if (cityChanged && !input.address?.trim()) {
      throw new HttpError(400, "Enter a delivery address in the new city before saving the city change.");
    }
    const clearPin = input.clearPin || cityChanged ||
      (input.address !== undefined && input.address !== user.address);
    const values: unknown[] = [];
    const assignments: string[] = [];
    const fields = {
      diet: input.diet,
      allergens: input.allergens?.map((allergen) => allergen.trim().toLowerCase()),
      city: input.city === undefined ? undefined : nextCity,
      address: input.address,
      default_budget: input.budget,
      latitude: input.latitude ?? (clearPin ? null : undefined),
      longitude: input.longitude ?? (clearPin ? null : undefined),
    } as const;
    for (const [field, value] of Object.entries(fields)) {
      if (value !== undefined) {
        values.push(value);
        assignments.push(`${field} = $${values.length}`);
      }
    }
    if (input.account) {
      values.push(JSON.stringify(input.account));
      assignments.push(`account_details = account_details || $${values.length}::jsonb`);
    }
    if (assignments.length === 0) {
      return NextResponse.json({ user });
    }
    values.push(user.id);
    const updated = await inTransaction(async (client) => {
      // Local dev servers may already be running against a pre-008 database.
      if (input.account && process.env.NODE_ENV === "development") {
        const check = await client.query("SELECT 1 FROM pg_attribute WHERE attrelid = 'users'::regclass AND attname = 'account_details' AND NOT attisdropped");
        if (!check.rowCount) {
          await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS account_details jsonb NOT NULL DEFAULT '{}'");
        }
      }
      const result = await client.query(
        `UPDATE users SET ${assignments.join(", ")} WHERE id = $${values.length}`,
        values,
      );
      if (cityChanged) {
        await client.query(
          "UPDATE chat_sessions SET search_city = NULL, updated_at = now() WHERE user_id = $1",
          [user.id],
        );
      }
      return result;
    });
    if (updated.rowCount !== 1) {
      throw new Error("Profile update did not affect exactly one user.");
    }
    const refreshed = await getAuthenticatedUser(request);
    if (!refreshed) throw new HttpError(401, "Please sign in again.");
    return NextResponse.json({ user: await withDetails(refreshed) });
  } catch (error) {
    return errorResponse(error);
  }
}
