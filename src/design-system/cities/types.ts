import type { StaticImageData } from "next/image";

export type CityId = "bengaluru" | "mumbai" | "delhi" | "pune" | "hyderabad" | "chennai";

export type CityArtwork = {
  background: StaticImageData;
  banner: StaticImageData;
  culture: StaticImageData;
  delivery: StaticImageData;
  empty: StaticImageData;
  kitchenSpeciality: StaticImageData;
  noticeBoard: StaticImageData;
  separator: StaticImageData;
  specials: StaticImageData;
};

export type CityArtworkAnimationKey = Exclude<
  keyof CityArtwork,
  "background" | "banner" | "separator" | "specials"
>;

export type CityArtworkFrames = Partial<
  Record<CityArtworkAnimationKey, readonly StaticImageData[]>
>;

export type CityLanguage = "kn" | "mr" | "hi" | "te" | "ta";

export interface CityPack {
  id: CityId;
  cityName: string;
  nativeName: string;
  heroGreeting: string;
  language: CityLanguage;
  artwork: Partial<CityArtwork>;
  artworkFrames?: CityArtworkFrames;
}
