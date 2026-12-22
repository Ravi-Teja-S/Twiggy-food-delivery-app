import { describe, expect, it, vi } from "vitest";
import { estimateTravelMinutes, getUserCoordinates, haversineMinutes } from "@/lib/delivery";

describe("delivery ETA location math", () => {
  it("returns zero straight-line travel time for identical coordinates", () => {
    expect(haversineMinutes([12.97, 77.59], [12.97, 77.59])).toBe(0);
  });

  it("uses the documented 20 km/h speed and rounds up to whole minutes", () => {
    expect(haversineMinutes([0, 0], [0, 1])).toBe(334);
  });

  it("uses the configured city centre when the eval profile has no coordinates", () => {
    expect(getUserCoordinates({ city: "Bengaluru" })).toEqual([12.9716, 77.5946]);
    expect(getUserCoordinates({ city: "Pune", latitude: 18.5, longitude: 73.8 })).toEqual([18.5, 73.8]);
    expect(() => getUserCoordinates({ city: "Unknown" })).toThrow(/No delivery location/);
  });

  it("deduplicates concurrent routed ETA requests and caches successful results", async () => {
    vi.stubEnv("ORS_API_KEY", "unit-test-key");
    vi.stubEnv("ORS_API_BASE_URL", "https://api.heigit.org");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ features: [{ properties: { summary: { duration: 125 } } }] }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const restaurant = { latitude: 12.12345, longitude: 77.12345 };
      const profile = { city: "Bengaluru" };
      const estimates = await Promise.all([
        estimateTravelMinutes(restaurant, profile),
        estimateTravelMinutes(restaurant, profile),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(estimates).toEqual([
        { minutes: 3, source: "openrouteservice" },
        { minutes: 3, source: "openrouteservice" },
      ]);
      const requestUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
      expect(requestUrl.origin).toBe("https://api.heigit.org");
      expect(requestUrl.pathname).toBe("/openrouteservice/v2/directions/driving-car");
      expect(requestUrl.searchParams.get("api_key")).toBe("unit-test-key");
      expect(requestUrl.searchParams.get("start")).toBe("77.12345,12.12345");
      expect(requestUrl.searchParams.get("end")).toBe("77.5946,12.9716");
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "GET" });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("caches a Haversine fallback and cools down after a routing error", async () => {
    vi.stubEnv("ORS_API_KEY", "unit-test-key");
    vi.stubEnv("ORS_API_BASE_URL", "https://api.heigit.org/openrouteservice");
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const restaurant = { latitude: 13.12345, longitude: 77.12345 };
      const profile = { city: "Bengaluru" };
      const expectedMinutes = haversineMinutes(
        [restaurant.latitude, restaurant.longitude],
        [12.9716, 77.5946],
      );

      await expect(estimateTravelMinutes(restaurant, profile)).resolves.toEqual({
        minutes: expectedMinutes,
        source: "haversine",
      });
      await expect(estimateTravelMinutes(restaurant, profile)).resolves.toEqual({
        minutes: expectedMinutes,
        source: "haversine",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
