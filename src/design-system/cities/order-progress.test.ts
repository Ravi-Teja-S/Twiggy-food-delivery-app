import { describe, expect, it } from "vitest";
import {
  getOrderProgressPresentation,
  isInProgressOrderStatus,
  orderProgressPhrases,
  splitOrdersForDisplay,
} from "./order-progress";

describe("order progress presentation", () => {
  it.each([
    ["PLACED", "culture", "received"],
    ["ACCEPTED", "culture", "received"],
    ["PREPARING", "kitchenSpeciality", "preparing"],
    ["OUT_FOR_DELIVERY", "delivery", "onTheWay"],
    ["DELIVERED", "delivery", "delivered"],
  ] as const)("uses the %s stage artwork and copy", (status, artworkKey, stage) => {
    const presentation = getOrderProgressPresentation(status, "order-123");

    expect(presentation.artworkKey).toBe(artworkKey);
    expect(orderProgressPhrases[stage]).toContain(presentation.message);
  });

  it("provides 50 stage messages", () => {
    expect(Object.values(orderProgressPhrases).flat()).toHaveLength(50);
  });

  it("chooses stable copy for the same order and stage", () => {
    expect(getOrderProgressPresentation("PREPARING", "order-123")).toEqual(
      getOrderProgressPresentation("PREPARING", "order-123"),
    );
  });

  it("marks delivered orders as complete, not in progress", () => {
    expect(isInProgressOrderStatus("DELIVERED")).toBe(false);
  });

  it("marks cancelled orders as past", () => {
    expect(isInProgressOrderStatus("CANCELLED")).toBe(false);
  });

  it("keeps the newest delivered order current while older orders stay in past", () => {
    const { currentOrders, pastOrders } = splitOrdersForDisplay([
      { id: "latest", status: "DELIVERED", createdAt: "2026-12-23T10:00:00Z" },
      { id: "active", status: "PREPARING", createdAt: "2026-12-23T09:30:00Z" },
      { id: "older", status: "DELIVERED", createdAt: "2026-12-22T10:00:00Z" },
    ]);

    expect(currentOrders.map((order) => order.id)).toEqual(["latest", "active"]);
    expect(pastOrders.map((order) => order.id)).toEqual(["older"]);
  });

  it("moves a delivered order to past when a newer order is placed", () => {
    const { currentOrders, pastOrders } = splitOrdersForDisplay([
      { id: "newer", status: "PLACED", createdAt: "2026-12-23T11:00:00Z" },
      { id: "delivered", status: "DELIVERED", createdAt: "2026-12-23T10:00:00Z" },
    ]);

    expect(currentOrders.map((order) => order.id)).toEqual(["newer"]);
    expect(pastOrders.map((order) => order.id)).toEqual(["delivered"]);
  });

  it("keeps cancelled orders in past and does not restore a superseded delivery", () => {
    const { currentOrders, pastOrders } = splitOrdersForDisplay([
      { id: "cancelled", status: "CANCELLED", createdAt: "2026-12-23T11:00:00Z" },
      { id: "delivered", status: "DELIVERED", createdAt: "2026-12-23T10:00:00Z" },
    ]);

    expect(currentOrders).toEqual([]);
    expect(pastOrders.map((order) => order.id)).toEqual(["cancelled", "delivered"]);
  });

  it.each(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] as const)(
    "marks %s as in progress",
    (status) => {
      expect(isInProgressOrderStatus(status)).toBe(true);
    },
  );
});
