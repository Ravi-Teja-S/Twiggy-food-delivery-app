import { z } from "zod";

export const dietSchema = z.enum(["veg", "nonveg", "jain", "eggetarian"]);
export type Diet = z.infer<typeof dietSchema>;

export const profileSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string().trim().min(1).max(80)).default([]),
  city: z.string().trim().min(1).max(80),
  address: z.string().trim().max(500).optional(),
  budget: z.number().int().min(0).max(100_000).default(500),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
}).refine(
  (profile) =>
    (profile.latitude === undefined && profile.longitude === undefined) ||
    (profile.latitude !== undefined && profile.longitude !== undefined),
  { message: "Latitude and longitude must be provided together." },
);
export type UserProfile = z.infer<typeof profileSchema>;

export interface AuthenticatedUser extends UserProfile {
  id: string;
  email: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  latitude: number;
  longitude: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface CartItem extends Dish {
  quantity: number;
}

export interface Cart {
  id: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartItem[];
  totalAmount: number;
}

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const evalProfileSchema = profileSchema;

export const signupSchema = profileSchema.safeExtend({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  address: z.string().trim().min(1).max(500),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});
