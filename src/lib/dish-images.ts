import dishImages from "./dish-images.json";

type DishImage = (typeof dishImages)[number];

const imageByBaseName = new Map<string, DishImage>(
  dishImages.map((image) => [image.baseName.toLowerCase(), image] as const),
);

export function getDishImage(dishName: string): DishImage | undefined {
  const baseName = dishName
    .trim()
    .replace(/\s+\([^()]*\)\s*$/, "")
    .toLowerCase();
  return imageByBaseName.get(baseName);
}
