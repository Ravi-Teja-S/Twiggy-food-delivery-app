import { z } from "zod";
import { getFeaturedMenus, searchRestaurants } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";
import { HttpError } from "@/lib/http";

export const runtime = "nodejs";

const querySchema = z.object({
  includeMenus: z.literal("featured").optional(),
  includeClosed: z.enum(["true", "false"]).transform(value => value === "true").optional(),
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  vegetarian: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  maxEtaMinutes: z.coerce.number().int().min(1).optional(),
  spicy: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
});

export const GET = withUser(async (request, user) => {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    throw new HttpError(400, "Invalid restaurant search filters.");
  }
  const { includeMenus, ...filters } = parsed.data;
  const restaurants = await searchRestaurants(user, { ...filters, query: filters.q });
  if (!includeMenus) return Response.json({ restaurants });
  const menus = await getFeaturedMenus(restaurants, user);
  return Response.json({ restaurants, menus }, { headers: { "Cache-Control": "private, no-store" } });
});
