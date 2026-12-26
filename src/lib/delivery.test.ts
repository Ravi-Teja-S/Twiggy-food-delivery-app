import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getUserCoordinates, haversineMinutes } from "@/lib/delivery";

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
});

const reserve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ query: reserve }));

describe("Google Routes", () => {
  const restaurant = { latitude: 12.12345, longitude: 77.12345 };
  const profile = { city: "Bengaluru" };
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GOOGLE_ROUTES_API_KEY", "unit-test-key");
    vi.stubEnv("GOOGLE_ROUTES_FREE_REQUESTS", "100");
    reserve.mockReset().mockResolvedValue({ rowCount: 1 });
    vi.stubGlobal("fetch", fetchMock.mockReset());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("deduplicates concurrent traffic-aware requests and rounds up fractional seconds", async () => {
    const { estimateTravelMinutes: estimate } = await import("./delivery");
    fetchMock.mockResolvedValue(Response.json({ routes: [{ duration: "120.5s", polyline: { geoJsonLinestring: { coordinates: [[77, 12], [78, 13]] } } }] }));
    const run = () => estimate(restaurant, profile);
    const expected = { minutes: 3, source: "google_routes", path: [{ lat: 12, lng: 77 }, { lat: 13, lng: 78 }] };
    expect(await Promise.all([run(), run()])).toEqual([expected, expected]);
    expect(await run()).toEqual(expected);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledWith(expect.stringContaining("ON CONFLICT"), [80]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "X-Goog-Api-Key": "unit-test-key", "X-Goog-FieldMask": "routes.duration,routes.polyline.geoJsonLinestring" },
    });
    expect(JSON.parse(init.body)).toEqual({
      origin: { location: { latLng: restaurant } },
      destination: { location: { latLng: { latitude: 12.9716, longitude: 77.5946 } } },
      travelMode: "DRIVE",
      polylineEncoding: "GEO_JSON_LINESTRING",
      routingPreference: "TRAFFIC_AWARE",
    });
  });

  it.each(["no key", "unknown allowance", "exhausted", "database offline"])(
    "skips Google if %s", async (reason) => {
      const { estimateTravelMinutes: estimate } = await import("./delivery");
      if (reason === "no key") vi.stubEnv("GOOGLE_ROUTES_API_KEY", "");
      if (reason === "unknown allowance") vi.stubEnv("GOOGLE_ROUTES_FREE_REQUESTS", "");
      if (reason === "exhausted") reserve.mockResolvedValue({ rowCount: 0 });
      if (reason === "database offline") reserve.mockRejectedValue(new Error("offline"));
      expect((await estimate(restaurant, profile)).source).toBe("haversine");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([new Response("", { status: 429 }), Response.json({ routes: [{ duration: "-5s" }] })])(
    "falls back and cools down on unusable responses", async (response) => {
      const { estimateTravelMinutes: estimate } = await import("./delivery");
      fetchMock.mockResolvedValue(response);
      expect(await estimate(restaurant, profile)).toEqual({
        minutes: haversineMinutes([12.12345, 77.12345], [12.9716, 77.5946]),
        source: "haversine",
      });
      await estimate({ ...restaurant, latitude: 13 }, profile);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );
});
