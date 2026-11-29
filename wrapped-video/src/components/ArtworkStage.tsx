import React from "react";
import { Img, useCurrentFrame } from "remotion";
import { ChapterColors, ThemeSpec } from "../themes";

interface ArtworkStageProps {
  src?: string | null;
  fallbackText: string;
  size: number;
  chapter: ChapterColors;
  theme: ThemeSpec;
  circular?: boolean;
  bassBoost?: number;
  tiltDeg?: number;
}

export const ArtworkStage: React.FC<ArtworkStageProps> = ({
  src,
  fallbackText,
  size,
  chapter,
  theme,
  circular = false,
  bassBoost = 0,
  tiltDeg = 0,
}) => {
  const frame = useCurrentFrame();
  const scale = 1 + bassBoost * 0.055;
  const subtleFloat = Math.sin(frame * 0.06) * 5;
  const radius = circular ? size / 2 : theme.radius;

  const initials =
    fallbackText
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] || "")
      .join("")
      .toUpperCase() || "♪";

  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `translateY(${subtleFloat}px) rotate(${tiltDeg}deg) scale(${scale})`,
      }}
    >
      {/* Luminous accent aura reacting to bass */}
      <div
        style={{
          position: "absolute",
          inset: -16,
          borderRadius: circular ? "50%" : radius + 12,
          backgroundColor: chapter.accent,
          opacity: 0.25 + bassBoost * 0.3,
          filter: "blur(40px)",
        }}
      />

      {/* Crisp full-bleed cover image */}
      <div
        style={{
          position: "relative",
          width: size,
          height: size,
          borderRadius: radius,
          overflow: "hidden",
          backgroundColor: chapter.bg,
          boxShadow: "0 36px 90px rgba(0, 0, 0, 0.52)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {src ? (
          <Img
            src={src}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        ) : (
          <span
            style={{
              fontFamily: theme.displayFont,
              fontSize: size * 0.34,
              fontWeight: theme.displayWeight,
              color: chapter.accent,
            }}
          >
            {initials}
          </span>
        )}
      </div>
    </div>
  );
};
