import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), query: vi.fn(), reserve: vi.fn(), travel: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/db", () => ({ query: mocks.query }));
vi.mock("@/lib/delivery", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/delivery")>(),
  reserveMapRequest: mocks.reserve, estimateTravelMinutes: mocks.travel,
}));

const id = "ea7407ba-558a-4ff0-b866-bc431968262b";
function send(action: string, city?: string) {
  return POST(new Request("http://localhost/api/maps", {
    method: "POST", body: JSON.stringify(action === "track" ? {action, id} : {action, city}),
    headers: {"Content-Type": "application/json"},
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({id: "owner", latitude: 1, longitude: 2});
});

it("centers the address picker on the draft city and keeps other maps on the saved pin", async () => {
  mocks.auth.mockResolvedValue({id: "owner", city: "Mumbai", latitude: 19.1, longitude: 72.9});
  mocks.reserve.mockResolvedValue(true);
  expect(await (await send("load", "Hyderabad")).json()).toEqual({lat: 17.385, lng: 78.4867});
  expect(await (await send("load")).json()).toEqual({lat: 19.1, lng: 72.9});
});

it("requires authentication before consuming map allowance", async () => {
  mocks.auth.mockResolvedValue(null);
  expect((await send("load")).status).toBe(401);
  expect(mocks.reserve).not.toHaveBeenCalled();
});

it("blocks map loads when the allowance is exhausted", async () => {
  mocks.reserve.mockResolvedValue(false);
  expect((await send("load")).status).toBe(429);
});

it("checks ownership before returning coordinates", async () => {
  mocks.query.mockResolvedValue({rows: []});
  expect((await send("track")).status).toBe(404);
  expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("o.user_id = $2"), [id,"owner"]);
  expect(mocks.travel).not.toHaveBeenCalled();
});

it("tracks to the original delivery pin even after a profile edit", async () => {
  mocks.query.mockResolvedValue({rows: [{city:"Pune",lat:18.5,lng:73.8,latitude:18.4,longitude:73.9}]});
  mocks.travel.mockResolvedValue({source:"haversine"});
  const result = await send("track");
  expect(await result.json()).toMatchObject({destination:{lat:18.5,lng:73.8},path:[]});
});

it("recovers the approved coordinates when migration 007 was missing at checkout", async () => {
  mocks.query.mockResolvedValue({rows: [{
    city: "Pune", latitude: 18.4, longitude: 73.9, delivery_address: "Old flat",
    snapshot: JSON.stringify(["D1:1:250", "Pune", "Old flat", 18.5, 73.8]),
  }]});
  mocks.travel.mockResolvedValue({source:"haversine"});
  expect(await (await send("track")).json()).toMatchObject({
    destination: { lat: 18.5, lng: 73.8 }, approximate: false,
  });
});

it("never substitutes a different saved address for a legacy order", async () => {
  mocks.auth.mockResolvedValue({id:"owner", city:"Pune", address:"New flat", latitude:18.6, longitude:73.9});
  mocks.query.mockResolvedValue({rows: [{city:"Pune", delivery_address:"Old flat", snapshot:"D1:1:250"}]});
  expect((await send("track")).status).toBe(409);
  expect(mocks.travel).not.toHaveBeenCalled();
});

it("labels a same-address fallback as approximate", async () => {
  mocks.auth.mockResolvedValue({id:"owner", city:"Pune", address:"Same flat", latitude:18.6, longitude:73.9});
  mocks.query.mockResolvedValue({rows: [{city:"Pune", delivery_address:"Same flat", snapshot:"D1:1:250"}]});
  mocks.travel.mockResolvedValue({source:"haversine"});
  expect(await (await send("track")).json()).toMatchObject({
    approximate:true, destination:{lat:18.6,lng:73.9},
  });
});
