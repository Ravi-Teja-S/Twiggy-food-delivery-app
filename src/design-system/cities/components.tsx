import Image from "next/image";
import type { ReactNode } from "react";
import { getOrderProgressPresentation, type TrackableOrderStatus } from "./order-progress";
import { AnimatedCityArtwork } from "./animated-artwork";
import type { CityPack } from "./types";

const deliverySteps = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Preparing" },
  { status: "OUT_FOR_DELIVERY", label: "On the way" },
  { status: "DELIVERED", label: "Delivered" },
] as const;

export function CityIdentityRibbon({
  cityName,
  pack,
}: {
  cityName: string;
  pack: CityPack | null;
}) {
  const cultureArt = pack?.artwork.culture;
  return (
    <div className="city-identity-ribbon">
      {cultureArt && (
        <span className="city-identity-art" aria-hidden="true">
          <AnimatedCityArtwork fallback={cultureArt} frames={pack?.artworkFrames?.culture} fill alt="" sizes="48px" />
        </span>
      )}
      <span className="city-identity-copy">
        <span>{pack?.cityName ?? cityName}</span>
        {pack && <span lang={pack.language}>{pack.nativeName}</span>}
      </span>
    </div>
  );
}

export function CityNameTablet({
  cityName,
  pack,
}: {
  cityName: string;
  pack: CityPack | null;
}) {
  return (
    <div className="city-name-tablet">
      <span>{pack?.cityName ?? cityName}</span>
      {pack && <span lang={pack.language}>{pack.nativeName}</span>}
    </div>
  );
}

export function CityDivider({ pack }: { pack: CityPack | null }) {
  const separatorArt = pack?.artwork.separator;
  if (!separatorArt) return null;
  return (
    <div className="city-divider" aria-hidden="true">
      <Image
        src={separatorArt}
        alt=""
        sizes="(max-width: 1288px) calc(100vw - 48px), 1240px"
      />
    </div>
  );
}

export function CitySectionFrame({
  pack,
  children,
}: {
  pack: CityPack | null;
  children: ReactNode;
}) {
  const specialsArt = pack?.artwork.specials;
  if (!specialsArt) return children;
  return (
    <div className="city-specials-frame">
      <div className="city-specials-frame-content">{children}</div>
      <Image
        src={specialsArt}
        alt=""
        fill
        sizes="(max-width: 740px) 100vw, 1240px"
        className="city-specials-frame-art"
        aria-hidden="true"
      />
    </div>
  );
}

export function CityEmptyState({
  pack,
  title,
  description,
}: {
  pack: CityPack | null;
  title: string;
  description: string;
}) {
  const emptyArt = pack?.artwork.empty;
  return (
    <div className="city-empty-state">
      {emptyArt && (
        <AnimatedCityArtwork
          fallback={emptyArt}
          frames={pack?.artworkFrames?.empty}
          alt=""
          sizes="144px"
          className="city-empty-art"
        />
      )}
      <p>{title}</p>
      <span>{description}</span>
    </div>
  );
}

export function CityNotice({
  pack,
  children,
}: {
  pack: CityPack | null;
  children: ReactNode;
}) {
  const noticeArt = pack?.artwork.noticeBoard;
  return (
    <div className="city-notice" role="note">
      {noticeArt && (
        <span className="city-notice-art" aria-hidden="true">
          <AnimatedCityArtwork fallback={noticeArt} frames={pack?.artworkFrames?.noticeBoard} fill alt="" sizes="48px" />
        </span>
      )}
      <div>{children}</div>
    </div>
  );
}

export function CityOrderTracker({
  pack,
  status,
  orderId,
}: {
  pack: CityPack | null;
  status: TrackableOrderStatus;
  orderId: string;
}) {
  const progress = getOrderProgressPresentation(status, orderId);
  const currentStep = deliverySteps.findIndex((step) => step.status === status);
  const stageArt = pack?.artwork[progress.artworkKey];

  return (
    <div className="city-order-progress">
      <div className="city-order-story" aria-live="polite">
        {stageArt && (
          <span className="city-order-stage-art" aria-hidden="true">
            <AnimatedCityArtwork
              fallback={stageArt}
              frames={pack?.artworkFrames?.[progress.artworkKey]}
              animate={status !== "DELIVERED"}
              alt=""
              fill
              sizes="(max-width: 740px) 80vw, 360px"
            />
          </span>
        )}
        <p>{progress.message}</p>
      </div>
      <div className="city-order-tracker">
        <ol aria-label="Delivery progress">
          {deliverySteps.map((step, index) => (
            <li
              className={index < currentStep ? "complete" : index === currentStep ? "current" : ""}
              aria-current={index === currentStep ? "step" : undefined}
              key={step.status}
            >
              <span>{index < currentStep ? "✓" : index + 1}</span>
              <small>{step.label}</small>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
