import { describe, expect, it } from "vitest";
import {
  formatDishRecommendations,
  parseExplicitBudget,
  shouldAskClarifyingQuestion,
} from "@/lib/agent";

describe("Genie request parsing", () => {
  it("extracts explicit rupee and natural-language budgets", () => {
    expect(parseExplicitBudget("something spicy under ₹300, arrives in 30 minutes")).toBe(300);
    expect(parseExplicitBudget("dessert under 1,500")).toBe(1500);
    expect(parseExplicitBudget("keep the total within Rs. 450")).toBe(450);
  });

  it("does not mistake an ETA limit for a food budget", () => {
    expect(parseExplicitBudget("arrive in under 30 minutes")).toBeUndefined();
  });

  it("asks one clarifying question for vague or context-free follow-ups", () => {
    expect(shouldAskClarifyingQuestion("something nice", true)).toBe(true);
    expect(shouldAskClarifyingQuestion("make it two", true)).toBe(true);
    expect(shouldAskClarifyingQuestion("make it two", false)).toBe(false);
    expect(shouldAskClarifyingQuestion("spicy dosa under 300", true)).toBe(false);
  });

  it("returns safe dish options within an explicit budget when the model gives no final reply", () => {
    const options = formatDishRecommendations(
      [
        { id: "1", name: "Paneer Bowl", restaurantName: "Healthy House", price: 250, rating: 4.2, spiceLevel: 1, etaMinutes: 25 },
        { id: "2", name: "Veg Thali", restaurantName: "Meal House", price: 320, rating: 4.8, spiceLevel: 2, etaMinutes: 20 },
      ],
      500,
      300,
    );

    expect(options).toContain("Paneer Bowl");
    expect(options).not.toContain("Veg Thali");
  });

  it("returns no recommendation when no safe menu result fits the requested budget", () => {
    expect(formatDishRecommendations(
      [{ id: "1", name: "Veg Thali", restaurantName: "Meal House", price: 320, rating: 4.8, spiceLevel: 2, etaMinutes: 20 }],
      500,
      300,
    )).toBeUndefined();
  });
});
