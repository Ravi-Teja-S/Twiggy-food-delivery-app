import { query } from "@/lib/db";
import type { Restaurant, UserProfile } from "@/lib/types";
import { canonicalCity } from "@/lib/cities";

export type TravelEstimate = {
  minutes: number;
  path?: { lat: number; lng: number }[];
  source: "google_routes" | "haversine";
};

const successfulRouteCacheMs = 5 * 60_000;
const failedRouteCacheMs = 60_000;
const routeCache = new Map<string, { estimate: TravelEstimate; expiresAt: number }>();
const inFlightRoutes = new Map<string, Promise<TravelEstimate>>();
let routingUnavailableUntil = 0;

const cityCenters: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};

export function getUserCoordinates(
  profile: Pick<UserProfile, "city" | "latitude" | "longitude">,
): [number, number] {
  if (profile.latitude !== undefined && profile.longitude !== undefined) {
    return [profile.latitude, profile.longitude];
  }

  const city = canonicalCity(profile.city);
  const cityCenter = city ? cityCenters[city] : undefined;
  if (!cityCenter) {
    throw new Error(`No delivery location is configured for city "${profile.city}".`);
  }
  return cityCenter;
}

export function haversineMinutes(
  from: [number, number],
  to: [number, number],
): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const [fromLat, fromLng] = from;
  const [toLat, toLng] = to;
  const latitudeDelta = toRadians(toLat - fromLat);
  const longitudeDelta = toRadians(toLng - fromLng);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(fromLat)) *
      Math.cos(toRadians(toLat)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.ceil((distanceKm / 20) * 60);
}

export async function reserveMapRequest(): Promise<boolean> {
  const allowance = Number(process.env.GOOGLE_ROUTES_FREE_REQUESTS);
  if (!Number.isSafeInteger(allowance) || allowance < 2) return false;
  const limit = Math.floor(allowance * 0.8);
  // Reserve before sending, including failed calls. Concurrent instances share the cap.
  const result = await query(
    `INSERT INTO google_routes_usage (billing_month, requests)
     VALUES (date_trunc('month', now() AT TIME ZONE 'America/Los_Angeles')::date, 1)
     ON CONFLICT (billing_month) DO UPDATE
       SET requests = google_routes_usage.requests + 1
       WHERE google_routes_usage.requests < $1
     RETURNING requests`,
    [limit],
  );
  return result.rowCount === 1;
}

function routeDurationSeconds(payload: unknown): number | undefined {
  if (!payload || typeof payload !== "object" || !("routes" in payload) ||
      !Array.isArray(payload.routes)) return undefined;
  const duration: unknown = payload.routes[0]?.duration;
  if (typeof duration !== "string" || !/^\d+(?:\.\d{1,9})?s$/.test(duration)) return undefined;
  const seconds = Number(duration.slice(0, -1));
  return Number.isFinite(seconds) ? seconds : undefined;
}

function routeCacheKey(
  restaurant: Pick<Restaurant, "latitude" | "longitude">,
  userCoordinates: [number, number],
): string {
  return [
    restaurant.latitude,
    restaurant.longitude,
    userCoordinates[0],
    userCoordinates[1],
  ].map((coordinate) => coordinate.toFixed(5)).join(":");
}

export function localTravelEstimate(
  restaurant: Pick<Restaurant, "latitude" | "longitude">,
  profile: Pick<UserProfile, "city" | "latitude" | "longitude">,
): TravelEstimate {
  const [userLatitude, userLongitude] = getUserCoordinates(profile);
  const fallbackMinutes = haversineMinutes(
    [restaurant.latitude, restaurant.longitude],
    [userLatitude, userLongitude],
  );
  return { minutes: fallbackMinutes, source: "haversine" };
}

export async function estimateTravelMinutes(
  restaurant: Pick<Restaurant, "latitude" | "longitude">,
  profile: Pick<UserProfile, "city" | "latitude" | "longitude">,
): Promise<TravelEstimate> {
  const fallback = localTravelEstimate(restaurant, profile);
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY?.trim();
  const allowance = Number(process.env.GOOGLE_ROUTES_FREE_REQUESTS);
  const limit = Math.floor(allowance * 0.8);
  if (!apiKey || !Number.isSafeInteger(allowance) || limit < 1 ||
      Date.now() < routingUnavailableUntil) return fallback;

  const [userLatitude, userLongitude] = getUserCoordinates(profile);
  const cacheKey = routeCacheKey(restaurant, [userLatitude, userLongitude]);
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.estimate;
  }
  const existingRequest = inFlightRoutes.get(cacheKey);
  if (existingRequest) {
    return existingRequest;
  }

  const request = (async (): Promise<TravelEstimate> => {
    try {
      if (!(await reserveMapRequest())) {
        routingUnavailableUntil = Date.now() + failedRouteCacheMs;
        return fallback;
      }
      const { latitude, longitude } = restaurant;
      const started = performance.now();
      const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "routes.duration,routes.polyline.geoJsonLinestring",
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude, longitude } } },
          destination: { location: { latLng: { latitude: userLatitude, longitude: userLongitude } } },
          travelMode: "DRIVE",
          polylineEncoding: "GEO_JSON_LINESTRING",
          routingPreference: "TRAFFIC_AWARE",
        }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(4_000),
      }).finally(() => {
        console.info("twiggy.routes.fetch", { ms: Math.round(performance.now() - started) });
      });

      if (!response.ok) {
        routingUnavailableUntil = Date.now() + failedRouteCacheMs;
        console.warn("Google Routes request failed; using Haversine fallback.", {
          status: response.status,
        });
        return fallback;
      }

      const payload: unknown = await response.json();
      const durationSeconds = routeDurationSeconds(payload);
      if (durationSeconds === undefined) {
        routingUnavailableUntil = Date.now() + failedRouteCacheMs;
        console.warn("Google Routes returned no usable duration; using Haversine fallback.");
        return fallback;
      }

      const coordinates: unknown = (payload as {
        routes?: { polyline?: { geoJsonLinestring?: { coordinates?: unknown } } }[];
      }).routes?.[0]?.polyline?.geoJsonLinestring?.coordinates;
      const path = Array.isArray(coordinates) && coordinates.length >= 2 &&
        coordinates.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
          && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)
        ? coordinates.map(([lng, lat]) => ({ lat, lng })) : undefined;
      return {
        ...(path ? { path } : {}),
        minutes: Math.ceil(durationSeconds / 60),
        source: "google_routes",
      };
    } catch (error) {
      routingUnavailableUntil = Date.now() + failedRouteCacheMs;
      console.warn("Google Routes request errored; using Haversine fallback.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return fallback;
    }
  })();
  inFlightRoutes.set(cacheKey, request);
  try {
    const estimate = await request;
    routeCache.set(cacheKey, {
      estimate,
      expiresAt: Date.now() +
        (estimate.source === "google_routes" ? successfulRouteCacheMs : failedRouteCacheMs),
    });
    if (routeCache.size > 1_000) {
      const oldestKey = routeCache.keys().next().value;
      if (oldestKey) routeCache.delete(oldestKey);
    }
    return estimate;
  } finally {
    inFlightRoutes.delete(cacheKey);
  }
}
