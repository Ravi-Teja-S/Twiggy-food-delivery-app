import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { withUser } from "@/lib/api-handler";
import { HttpError } from "@/lib/http";

export const runtime = "nodejs";

const querySchema = z.object({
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
  return Response.json({
    restaurants: await searchRestaurants(user, {
      ...parsed.data,
      query: parsed.data.q,
    }),
  });
});
