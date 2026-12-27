import { expect, it } from "vitest";
import { restaurantHours } from "./restaurant-hours";

const at = (time: string) => Date.parse("2026-12-27T" + time + ":00+05:30");
it("keeps Sunday browsing available with a timed reopening", () => {
  const day = { isOpen: true, openHours: "10:00-23:00" };
  expect(restaurantHours(day, at("09:59"))).toEqual({
    isOpen: false, closedLabel: "Opens at 10 AM", nextChangeAt: at("10:00"),
  });
  expect(restaurantHours(day, at("10:00")).isOpen).toBe(true);
  expect(restaurantHours(day, at("23:00")).isOpen).toBe(false);
});

it("handles overnight schedules, half hours and manual closures", () => {
  const night = { isOpen: true, openHours: "18:30-02:00" };
  expect(restaurantHours(night, at("01:59")).isOpen).toBe(true);
  expect(restaurantHours(night, at("02:00")).closedLabel).toBe("Opens at 6:30 PM");
  expect(restaurantHours(night, at("23:59")).nextChangeAt).toBe(at("02:00") + 86400000);
  for (const item of [{ ...night, isOpen: false }, { ...night, openHours: "bad" }]) {
    expect(restaurantHours(item, at("19:00"))).toEqual({ isOpen: false, closedLabel: "Closed", nextChangeAt: null });
  }
});
