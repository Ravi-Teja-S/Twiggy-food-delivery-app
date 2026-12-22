import type { Restaurant, UserProfile } from "@/lib/types";

export type TravelEstimate = {
  minutes: number;
  source: "openrouteservice" | "haversine";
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

  const cityCenter = cityCenters[profile.city];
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

function routeDurationSeconds(payload: unknown): number | undefined {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }

  let summary: unknown;
  if ("routes" in payload && Array.isArray(payload.routes)) {
    const firstRoute = payload.routes[0];
    if (typeof firstRoute === "object" && firstRoute !== null && "summary" in firstRoute) {
      summary = firstRoute.summary;
    }
  } else if ("features" in payload && Array.isArray(payload.features)) {
    const firstFeature = payload.features[0];
    if (typeof firstFeature === "object" && firstFeature !== null && "properties" in firstFeature) {
      const properties = firstFeature.properties;
      if (typeof properties === "object" && properties !== null && "summary" in properties) {
        summary = properties.summary;
      }
    }
  }

  if (
    typeof summary === "object" &&
    summary !== null &&
    "duration" in summary &&
    typeof summary.duration === "number" &&
    Number.isFinite(summary.duration)
  ) {
    return summary.duration;
  }
  return undefined;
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

export async function estimateTravelMinutes(
  restaurant: Pick<Restaurant, "latitude" | "longitude">,
  profile: Pick<UserProfile, "city" | "latitude" | "longitude">,
): Promise<TravelEstimate> {
  const [userLatitude, userLongitude] = getUserCoordinates(profile);
  const fallbackMinutes = haversineMinutes(
    [restaurant.latitude, restaurant.longitude],
    [userLatitude, userLongitude],
  );
  const apiKey = process.env.ORS_API_KEY;
  if (!apiKey) {
    return { minutes: fallbackMinutes, source: "haversine" };
  }
  if (Date.now() < routingUnavailableUntil) {
    return { minutes: fallbackMinutes, source: "haversine" };
  }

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
      const baseUrl = process.env.ORS_API_BASE_URL ?? "https://api.heigit.org/openrouteservice";
      const base = new URL(baseUrl.replace(/\/+$/, ""));
      if (base.hostname === "api.heigit.org" && (base.pathname === "" || base.pathname === "/")) {
        base.pathname = "/openrouteservice";
      }
      const endpoint = new URL(`${base.toString().replace(/\/+$/, "")}/v2/directions/driving-car`);
      endpoint.searchParams.set("api_key", apiKey);
      endpoint.searchParams.set("start", `${restaurant.longitude},${restaurant.latitude}`);
      endpoint.searchParams.set("end", `${userLongitude},${userLatitude}`);
      const response = await fetch(endpoint, {
        method: "GET",
        signal: AbortSignal.timeout(4_000),
      });

      if (!response.ok) {
        routingUnavailableUntil = Date.now() + failedRouteCacheMs;
        console.warn("OpenRouteService request failed; using Haversine fallback.", {
          status: response.status,
        });
        return { minutes: fallbackMinutes, source: "haversine" };
      }

      const payload: unknown = await response.json();
      const durationSeconds = routeDurationSeconds(payload);
      if (durationSeconds === undefined) {
        routingUnavailableUntil = Date.now() + failedRouteCacheMs;
        console.warn("OpenRouteService returned no usable duration; using Haversine fallback.");
        return { minutes: fallbackMinutes, source: "haversine" };
      }

      return {
        minutes: Math.ceil(durationSeconds / 60),
        source: "openrouteservice",
      };
    } catch (error) {
      routingUnavailableUntil = Date.now() + failedRouteCacheMs;
      console.warn("OpenRouteService request errored; using Haversine fallback.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return { minutes: fallbackMinutes, source: "haversine" };
    }
  })();
  inFlightRoutes.set(cacheKey, request);
  try {
    const estimate = await request;
    routeCache.set(cacheKey, {
      estimate,
      expiresAt: Date.now() +
        (estimate.source === "openrouteservice" ? successfulRouteCacheMs : failedRouteCacheMs),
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
