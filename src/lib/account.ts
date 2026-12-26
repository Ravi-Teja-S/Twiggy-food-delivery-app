import { z } from "zod";
import { canonicalCity } from "./cities";

export const savedAddress = z.object({
  label: z.string().trim().min(1).max(40),
  address: z.string().trim().min(1).max(500),
  city: z.string().transform(value => canonicalCity(value)).pipe(z.string()),
  pin: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }).optional(),
});

export const accountChanges = z.object({
  name: z.string().trim().max(100).optional(),
  age: z.number().int().min(1).max(120).nullable().optional(),
  theme: z.enum(["light", "dark", "system"]).optional(),
  label: savedAddress.shape.label.optional(),
  others: z.array(savedAddress).max(19).optional(),
}).strict();

export type AccountDetails = z.infer<typeof accountChanges>;
export type AddressEntry = z.infer<typeof savedAddress>;
