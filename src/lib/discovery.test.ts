import { describe, expect, it } from "vitest";
import { getDishCategories, rankDishRecommendations } from "@/lib/discovery";

describe("discovery recommendations", () => {
  it("only assigns clear dish-name category matches", () => {
    expect(getDishCategories("Mysore Masala Dosa")).toEqual(["tiffins"]);
    expect(getDishCategories("Paneer Butter Masala")).toEqual([]);
    expect(getDishCategories("Chicken Biryani")).toEqual(["rice-specials"]);
  });

  it("prioritizes within-budget dishes, then rating, ETA, and name", () => {
    const dishes = [
      { name: "Quick Pick", price: 180, rating: 4.1, etaMinutes: 20 },
      { name: "Great Pick", price: 450, rating: 4.8, etaMinutes: 35 },
      { name: "Over Budget", price: 650, rating: 5, etaMinutes: 10 },
      { name: "Same Rating, Slower", price: 300, rating: 4.8, etaMinutes: 40 },
    ];

    expect(rankDishRecommendations(dishes, 500).map((dish) => dish.name)).toEqual([
      "Great Pick",
      "Same Rating, Slower",
      "Quick Pick",
      "Over Budget",
    ]);
  });
});
