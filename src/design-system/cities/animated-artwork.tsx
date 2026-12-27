"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import type { StaticImageData } from "next/image";

type AnimatedCityArtworkProps = {
  fallback: StaticImageData;
  frames?: readonly StaticImageData[] | undefined;
  alt?: string;
  className?: string;
  sizes: string;
  fill?: boolean;
  animate?: boolean;
};

const FRAME_DURATION_MS = 700;

export function AnimatedCityArtwork({
  fallback,
  frames,
  alt = "",
  className,
  sizes,
  fill = false,
  animate = true,
}: AnimatedCityArtworkProps) {
  const [frameIndex, setFrameIndex] = useState(-1);

  const canAnimate = animate && frames && frames.length >= 2;

  useEffect(() => {
    if (!canAnimate) return;

    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;

    const startOrStop = () => {
      if (timer !== undefined) window.clearInterval(timer);

      if (motionPreference.matches) {
        setFrameIndex(-1);
        return;
      }

      setFrameIndex(0);
      timer = window.setInterval(() => {
        setFrameIndex((current) => (current < 0 || current >= frames.length - 1 ? 0 : current + 1));
      }, FRAME_DURATION_MS);
    };

    startOrStop();
    motionPreference.addEventListener("change", startOrStop);

    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      motionPreference.removeEventListener("change", startOrStop);
    };
  }, [canAnimate, frames]);

  const source = canAnimate ? frames[frameIndex] ?? fallback : fallback;

  return (
    <Image
      src={source}
      alt={alt}
      className={className}
      sizes={sizes}
      fill={fill}
    />
  );
}
