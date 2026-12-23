import { describe, expect, it } from "vitest";
import { getDishImage } from "@/lib/dish-images";

describe("dish image mapping", () => {
  it("uses the supplied photo for base names and menu variants", () => {
    expect(getDishImage("Aloo Paratha (Combo)")).toMatchObject({
      baseName: "Aloo Paratha",
      source: "RecipeTin Eats",
    });
  });

  it("does not invent a photo when the source list has no image", () => {
    expect(getDishImage("Quinoa Salad (Regular)")).toBeUndefined();
    expect(getDishImage("Aloo Paratha Special")).toBeUndefined();
  });
});
