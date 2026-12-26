import { withUser } from "@/lib/api-handler";
import { getUserCoordinates, estimateTravelMinutes, reserveMapRequest } from "@/lib/delivery";
import { query } from "@/lib/db";
import { HttpError, readJson } from "@/lib/http";
import { canonicalCity, sameCity } from "@/lib/cities";
import { z } from "zod";

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("load"), city: z.string().refine(canonicalCity, "Unsupported city").optional() }),
  z.object({ action: z.literal("places") }),
  z.object({ action: z.literal("track"), id: z.string().uuid() }),
  z.object({ action: z.literal("reverse"), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
]);

export const POST = withUser(async (request, user) => {
  const data = await readJson(request, input);
  if (data.action === "track") {
    const { rows } = await query(
      `SELECT r.name, r.latitude, r.longitude, r.city,
        (to_jsonb(o)->>'delivery_latitude')::float8 AS lat,
        (to_jsonb(o)->>'delivery_longitude')::float8 AS lng, o.delivery_address,
        (SELECT CASE WHEN count(*) = 1 THEN min(c.cart_fingerprint) END
           FROM order_confirmations c JOIN carts cart ON cart.id = c.cart_id
          WHERE c.user_id = o.user_id AND cart.restaurant_id = o.restaurant_id
            AND c.total_amount = o.total_amount AND c.used_at = o.created_at) AS snapshot
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = $1 AND o.user_id = $2 AND o.status <> 'CANCELLED'`,
      [data.id, user.id],
    );
    const row = rows[0];
    if (!row) throw new HttpError(404, "Order not found.");
    // PostgreSQL now() is transaction-stable. Legacy checkout consumed the
    // confirmation and created the order in that same transaction.
    let destination = row.lat != null && row.lng != null ? { lat: row.lat, lng: row.lng } : null;
    if (!destination && row.snapshot) {
      try {
        const [, city, address, lat, lng] = JSON.parse(row.snapshot);
        if (typeof city === "string" && sameCity(city, row.city) && address === row.delivery_address &&
            Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          destination = { lat, lng };
        }
      } catch { /* Older cart-only fingerprints have no destination. */ }
    }
    let approximate = false;
    if (!destination && row.delivery_address && row.delivery_address === user.address &&
        sameCity(row.city, user.city) && user.latitude != null && user.longitude != null) {
      destination = { lat: user.latitude, lng: user.longitude };
      approximate = true;
    }
    if (!destination) throw new HttpError(409, "No delivery pin could be recovered for this older order. Follow the status timeline.");
    const estimate = await estimateTravelMinutes({ latitude: row.latitude, longitude: row.longitude },
      { city: row.city, latitude: destination.lat, longitude: destination.lng });
    return Response.json({
      pickup: { lat: row.latitude, lng: row.longitude }, name: row.name,
      destination, approximate, path: estimate.path ?? [],
    }, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (!(await reserveMapRequest())) throw new HttpError(429, "Map allowance unavailable.");
  if (data.action === "reverse") {
    const key = process.env.GOOGLE_ROUTES_API_KEY;
    if (!key) throw new HttpError(503, "Enter the address manually.");
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("latlng", [data.lat, data.lng].join(","));
    url.searchParams.set("key", key);
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4500), redirect: "error" });
    const address = response.ok && (await response.json()).results?.[0]?.formatted_address;
    if (typeof address !== "string") throw new HttpError(503, "Enter the address manually.");
    return Response.json({ address });
  }
  const [lat, lng] = getUserCoordinates(data.action === "load" && data.city ? { city: data.city } : user);
  return Response.json({ lat, lng });
});
