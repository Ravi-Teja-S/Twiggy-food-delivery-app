export const discoveryCategories = [
  {
    id: "rice-specials",
    title: "Rice Specials",
    pattern: /\b(rice|biryani|biriyani|pulao|pulav|khichdi|khichri)\b/i,
  },
  {
    id: "tiffins",
    title: "Tiffins",
    pattern: /\b(idli|dosa|upma|poha|vada|uttapam|appam|pongal)\b/i,
  },
  {
    id: "meals",
    title: "Meals",
    pattern: /\b(meal|thali|sadhya|bhojan|feast)\b/i,
  },
  {
    id: "rotis",
    title: "Rotis",
    pattern: /\b(roti|chapati|phulka|naan|paratha|kulcha|parotta)\b/i,
  },
] as const;

export type DiscoveryCategoryId = (typeof discoveryCategories)[number]["id"];

export function getDishCategories(name: string): DiscoveryCategoryId[] {
  return discoveryCategories
    .filter((category) => category.pattern.test(name))
    .map((category) => category.id);
}

export function rankDishRecommendations<T extends {
  name: string;
  price: number;
  rating: number;
  etaMinutes: number;
}>(dishes: T[], budget: number): T[] {
  return [...dishes].sort(
    (left, right) =>
      Number(left.price > budget) - Number(right.price > budget) ||
      right.rating - left.rating ||
      left.etaMinutes - right.etaMinutes ||
      left.name.localeCompare(right.name),
  );
}
