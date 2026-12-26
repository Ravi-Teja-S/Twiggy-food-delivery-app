import { z } from "zod";

export const catalogCuisineTypes = ["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"] as const;

export const filters = {
  city: z.string().trim().min(1).max(80).optional().describe("Browse city. Omit for active city. Browsing does not change delivery city."),
  vegetarian: z.boolean().optional().describe("True for veg only. False or omitted allows all types, including egg."),
  maxPrice: z.number().int().min(0).optional().describe("Inclusive unit price ceiling in INR, independent of quantity."),
  minRating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating out of five."),
  maxEtaMinutes: z.number().int().min(1).optional().describe("Maximum estimated preparation plus travel minutes."),
  spicy: z.boolean().optional().describe("True for spice level >=3, false for <=2. Omit for either."),
};
const dishFilters = {
  ...filters,
  cuisines: z.array(z.enum(catalogCuisineTypes)).min(1).max(8).optional().describe("Optional restaurant cuisine filter. Omit to search all categories."),
  equivalentNames: z.array(z.string().trim().min(1).max(80)).max(4).optional().describe("Requires query. Other spellings or regional names for the SAME dish only. Keep all requested variants and ingredients."),
  similarDishes: z.array(z.string().trim().min(1).max(80)).max(4).optional().describe("Requires query. Closest distinct dish names in preference order. Only used when no name or equivalent matches. Prefer specific menu names. Never list a cuisine or generic ingredient."),
  query: z.string().trim().min(1).max(100).optional().describe("Dish name only, in common Romanised menu spelling. Omit for broad browsing."),
};

export const searchContextSchema = z.object({
  ...dishFilters,
  city: filters.city.unwrap(),
  cuisines: dishFilters.cuisines.unwrap(),
});

export const dishSearchSchema = z.strictObject({
  ...dishFilters,
  cursor: z.string().regex(/^[1-9]\d{0,14}\.[a-f0-9]{16}$/).optional()
    .describe("Copy nextCursor here and repeat the same filters. Omit for a new or changed search."),
}).superRefine((input, ctx) => {
  for (const field of ["equivalentNames", "similarDishes"] as const) {
    if (input[field]?.length && !input.query) {
      ctx.addIssue({ code: "custom", path: [field], message: field + " requires a dish query." });
    }
  }
});

export type DishDiscoveryInput = z.infer<typeof dishSearchSchema>;
