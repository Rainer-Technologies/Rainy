import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, useVideoConfig } from "remotion";
import { Palette } from "../types";
import { ChapterColors, ThemeSpec } from "../themes";

interface AmbientBackdropProps {
  theme: ThemeSpec;
  chapter: ChapterColors;
  palette: Palette;
  seed: number;
  coverUrl?: string | null;
  coverOpacity?: number;
  coverBlur?: number;
  sceneIndex?: number;
}

/**
 * Full-bleed color-drenched & imagery-first stage backdrop.
 * Zero dark-gray SaaS feel: bold chromatic canvases, sweeping organic shapes,
 * and rich full-bleed album photography washes.
 */
export const AmbientBackdrop: React.FC<AmbientBackdropProps> = ({
  theme,
  chapter,
  palette,
  seed,
  coverUrl,
  coverOpacity,
  coverBlur = 42,
  sceneIndex = 0,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();

  const t = frame / fps;
  const driftX = Math.sin(t * 0.65 + seed + sceneIndex) * 55;
  const driftY = Math.cos(t * 0.52 + seed * 1.3 + sceneIndex) * 45;
  const zoom = 1.12 + Math.sin(t * 0.35 + sceneIndex) * 0.04;

  const isLightBg = chapter.ink.startsWith("#1") || chapter.ink.startsWith("#0");
  const effectiveCoverOpacity =
    coverOpacity !== undefined
      ? coverOpacity
      : theme.useCoverWash
        ? isLightBg
          ? 0.14
          : 0.42
        : 0;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: chapter.bg,
        overflow: "hidden",
      }}
    >
      {/* Rich full-bleed album artwork wash */}
      {coverUrl && effectiveCoverOpacity > 0 && (
        <AbsoluteFill style={{ opacity: effectiveCoverOpacity }}>
          <Img
            src={coverUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${zoom}) translate(${driftX * 0.25}px, ${driftY * 0.25}px)`,
              filter: coverBlur > 0 ? `blur(${coverBlur}px) saturate(1.45)` : "saturate(1.18)",
            }}
          />
        </AbsoluteFill>
      )}

      {/* Bold sweeping chromatic color shapes (Spotify Wrapped energy) */}
      <div
        style={{
          position: "absolute",
          width: width * 1.15,
          height: width * 1.15,
          borderRadius: "50%",
          top: -width * 0.48 + driftY,
          right: -width * 0.38 + driftX,
          background: `radial-gradient(circle, ${chapter.accent}52 0%, transparent 66%)`,
          filter: "blur(30px)",
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: width * 0.95,
          height: width * 0.95,
          borderRadius: "50%",
          bottom: -width * 0.42 - driftY * 0.7,
          left: -width * 0.32 - driftX * 0.8,
          background: `radial-gradient(circle, ${palette.secondary}44 0%, transparent 68%)`,
          filter: "blur(40px)",
          pointerEvents: "none",
        }}
      />

      {/* Crisp geometric graphic ribbon accent for bold poster composition */}
      {!isLightBg && (
        <div
          style={{
            position: "absolute",
            width: width * 1.6,
            height: height * 0.26,
            left: -width * 0.3,
            bottom: -height * 0.08 + driftY * 0.3,
            borderTop: `2px solid ${chapter.accent}44`,
            backgroundColor: `${chapter.accent}0e`,
            transform: `rotate(${sceneIndex % 2 === 0 ? -9 : 9}deg)`,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Contrast-safe editorial scrim when full-bleed photography is behind text */}
      {coverUrl && effectiveCoverOpacity >= 0.3 && (
        <AbsoluteFill
          style={{
            background: isLightBg
              ? `linear-gradient(180deg, ${chapter.bg}99 0%, ${chapter.bg}dd 100%)`
              : `linear-gradient(180deg, ${chapter.bg}75 0%, ${chapter.bg}bb 62%, ${chapter.bg}e8 100%)`,
            pointerEvents: "none",
          }}
        />
      )}
    </AbsoluteFill>
  );
};
