import bengaluruBackground from "../../../images/Bangalore/background.webp";
import bengaluruBanner from "../../../images/Bangalore/banner.webp";
import bengaluruCulture from "../../../images/Bangalore/culture.webp";
import bengaluruDelivery from "../../../images/Bangalore/delivery.webp";
import bengaluruEmpty from "../../../images/Bangalore/empty.webp";
import bengaluruKitchen from "../../../images/Bangalore/kitchen-speciality.webp";
import bengaluruNotice from "../../../images/Bangalore/notice-board.webp";
import bengaluruSeparator from "../../../images/Bangalore/separator.webp";
import bengaluruSpecials from "../../../images/Bangalore/specials.webp";
import chennaiBackground from "../../../images/Chennai/background.webp";
import chennaiBanner from "../../../images/Chennai/banner.webp";
import chennaiCulture from "../../../images/Chennai/culture.webp";
import chennaiDelivery from "../../../images/Chennai/delivery.webp";
import chennaiEmpty from "../../../images/Chennai/empty.webp";
import chennaiKitchen from "../../../images/Chennai/kitchen-speciality.webp";
import chennaiNotice from "../../../images/Chennai/notice-board.webp";
import chennaiSeparator from "../../../images/Chennai/separator.webp";
import chennaiSpecials from "../../../images/Chennai/specials.webp";
import delhiBackground from "../../../images/Delhi/background.webp";
import delhiBanner from "../../../images/Delhi/banner.webp";
import delhiCulture from "../../../images/Delhi/culture.webp";
import delhiDelivery from "../../../images/Delhi/delivery.webp";
import delhiEmpty from "../../../images/Delhi/empty.webp";
import delhiKitchen from "../../../images/Delhi/kitchen-speciality.webp";
import delhiNotice from "../../../images/Delhi/notice-board.webp";
import delhiSeparator from "../../../images/Delhi/separator.webp";
import delhiSpecials from "../../../images/Delhi/specials.webp";
import hyderabadBackground from "../../../images/Hyderabad/background.webp";
import hyderabadBanner from "../../../images/Hyderabad/banner.webp";
import hyderabadCulture from "../../../images/Hyderabad/culture.webp";
import hyderabadDelivery from "../../../images/Hyderabad/delivery.webp";
import hyderabadEmpty from "../../../images/Hyderabad/empty.webp";
import hyderabadKitchen from "../../../images/Hyderabad/kitchen-speciality.webp";
import hyderabadNotice from "../../../images/Hyderabad/notice-board.webp";
import hyderabadSeparator from "../../../images/Hyderabad/separator.webp";
import hyderabadSpecials from "../../../images/Hyderabad/specials.webp";
import mumbaiBackground from "../../../images/Mumbai/background.webp";
import mumbaiBanner from "../../../images/Mumbai/banner.webp";
import mumbaiCulture from "../../../images/Mumbai/culture.webp";
import mumbaiDabbawala from "../../../images/Mumbai/dabbawala.webp";
import mumbaiEmpty from "../../../images/Mumbai/empty.webp";
import mumbaiKitchen from "../../../images/Mumbai/kitchen-speciality.webp";
import mumbaiNotice from "../../../images/Mumbai/notice-board.webp";
import mumbaiSeparator from "../../../images/Mumbai/separator.webp";
import mumbaiSpecials from "../../../images/Mumbai/specials.webp";
import puneBackground from "../../../images/Pune/background.webp";
import puneBanner from "../../../images/Pune/banner.webp";
import puneCulture from "../../../images/Pune/culture.webp";
import puneDelivery from "../../../images/Pune/delivery.webp";
import puneEmpty from "../../../images/Pune/empty.webp";
import puneKitchen from "../../../images/Pune/kitchen-speciality.webp";
import puneNotice from "../../../images/Pune/notice-board.webp";
import puneSeparator from "../../../images/Pune/separator.webp";
import puneSpecials from "../../../images/Pune/specials.webp";
import { cityArtworkFrames } from "./artwork-frames";
import type { CityArtwork, CityId, CityPack } from "./types";

export const cityPacks: Record<CityId, CityPack & { artwork: CityArtwork }> = {
  bengaluru: {
    id: "bengaluru",
    cityName: "Bengaluru",
    nativeName: "ಬೆಂಗಳೂರು",
    heroGreeting: "ನಮ್ಮ ಬೆಂಗಳೂರು",
    language: "kn",
    artworkFrames: cityArtworkFrames.bengaluru,
    artwork: {
      background: bengaluruBackground,
      banner: bengaluruBanner,
      culture: bengaluruCulture,
      delivery: bengaluruDelivery,
      empty: bengaluruEmpty,
      kitchenSpeciality: bengaluruKitchen,
      noticeBoard: bengaluruNotice,
      separator: bengaluruSeparator,
      specials: bengaluruSpecials,
    },
  },
  mumbai: {
    id: "mumbai",
    cityName: "Mumbai",
    nativeName: "मुंबई",
    heroGreeting: "आमची मुंबई",
    language: "mr",
    artworkFrames: cityArtworkFrames.mumbai,
    artwork: {
      background: mumbaiBackground,
      banner: mumbaiBanner,
      culture: mumbaiCulture,
      delivery: mumbaiDabbawala,
      empty: mumbaiEmpty,
      kitchenSpeciality: mumbaiKitchen,
      noticeBoard: mumbaiNotice,
      separator: mumbaiSeparator,
      specials: mumbaiSpecials,
    },
  },
  delhi: {
    id: "delhi",
    cityName: "Delhi",
    nativeName: "दिल्ली",
    heroGreeting: "अपनी दिल्ली",
    language: "hi",
    artworkFrames: cityArtworkFrames.delhi,
    artwork: {
      background: delhiBackground,
      banner: delhiBanner,
      culture: delhiCulture,
      delivery: delhiDelivery,
      empty: delhiEmpty,
      kitchenSpeciality: delhiKitchen,
      noticeBoard: delhiNotice,
      separator: delhiSeparator,
      specials: delhiSpecials,
    },
  },
  pune: {
    id: "pune",
    cityName: "Pune",
    nativeName: "पुणे",
    heroGreeting: "आपलं पुणे",
    language: "mr",
    artworkFrames: cityArtworkFrames.pune,
    artwork: {
      background: puneBackground,
      banner: puneBanner,
      culture: puneCulture,
      delivery: puneDelivery,
      empty: puneEmpty,
      kitchenSpeciality: puneKitchen,
      noticeBoard: puneNotice,
      separator: puneSeparator,
      specials: puneSpecials,
    },
  },
  hyderabad: {
    id: "hyderabad",
    cityName: "Hyderabad",
    nativeName: "హైదరాబాద్",
    heroGreeting: "మన హైదరాబాద్",
    language: "te",
    artworkFrames: cityArtworkFrames.hyderabad,
    artwork: {
      background: hyderabadBackground,
      banner: hyderabadBanner,
      culture: hyderabadCulture,
      delivery: hyderabadDelivery,
      empty: hyderabadEmpty,
      kitchenSpeciality: hyderabadKitchen,
      noticeBoard: hyderabadNotice,
      separator: hyderabadSeparator,
      specials: hyderabadSpecials,
    },
  },
  chennai: {
    id: "chennai",
    cityName: "Chennai",
    nativeName: "சென்னை",
    heroGreeting: "நம்ம சென்னை",
    language: "ta",
    artworkFrames: cityArtworkFrames.chennai,
    artwork: {
      background: chennaiBackground,
      banner: chennaiBanner,
      culture: chennaiCulture,
      delivery: chennaiDelivery,
      empty: chennaiEmpty,
      kitchenSpeciality: chennaiKitchen,
      noticeBoard: chennaiNotice,
      separator: chennaiSeparator,
      specials: chennaiSpecials,
    },
  },
};

const cityIdByName: Record<string, CityId> = {
  bengaluru: "bengaluru",
  mumbai: "mumbai",
  delhi: "delhi",
  pune: "pune",
  hyderabad: "hyderabad",
  chennai: "chennai",
};

export function getCityPack(cityName: string | null | undefined): CityPack | null {
  const cityId = cityName?.trim().toLowerCase();
  const matchedCityId = cityId ? cityIdByName[cityId] : undefined;
  return matchedCityId ? cityPacks[matchedCityId] : null;
}
