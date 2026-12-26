import { expect, it } from "vitest";
import { measurePath } from "./map-path";

it("moves along the road by distance and clamps to the delivery interval", () => {
  const path = [{lat: 0, lng: 0}, {lat: 0, lng: 1}, {lat: 3, lng: 1}];
  const at = measurePath(path);
  expect(at(-1).position).toEqual(path[0]);
  expect(at(0.5).position.lat).toBeCloseTo(1);
  expect(at(0.5).position.lng).toBe(1);
  expect(at(2).remaining).toBe(0);
  expect(at(2).position).toEqual(path[2]);
});
