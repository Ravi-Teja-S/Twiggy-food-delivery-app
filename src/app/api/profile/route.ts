import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { errorResponse, HttpError, readJson } from "@/lib/http";
import { profileSchema } from "@/lib/types";
import { z } from "zod";

export const runtime = "nodejs";

const profileUpdateSchema = z.object(profileSchema.shape).partial().refine(
  (profile) =>
    (profile.latitude === undefined && profile.longitude === undefined) ||
    (profile.latitude !== undefined && profile.longitude !== undefined),
  { message: "Latitude and longitude must be updated together." },
);

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      throw new HttpError(401, "A valid bearer token is required.");
    }
    return NextResponse.json({ user });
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
    const values: unknown[] = [];
    const assignments: string[] = [];
    const fields = {
      diet: input.diet,
      allergens: input.allergens?.map((allergen) => allergen.trim().toLowerCase()),
      city: input.city,
      address: input.address,
      default_budget: input.budget,
      latitude: input.latitude,
      longitude: input.longitude,
    } as const;
    for (const [field, value] of Object.entries(fields)) {
      if (value !== undefined) {
        values.push(value);
        assignments.push(`${field} = $${values.length}`);
      }
    }
    if (assignments.length === 0) {
      return NextResponse.json({ user });
    }
    values.push(user.id);
    const updated = await query(
      `UPDATE users SET ${assignments.join(", ")} WHERE id = $${values.length}`,
      values,
    );
    if (updated.rowCount !== 1) {
      throw new Error("Profile update did not affect exactly one user.");
    }
    const refreshed = await getAuthenticatedUser(request);
    return NextResponse.json({ user: refreshed });
  } catch (error) {
    return errorResponse(error);
  }
}
