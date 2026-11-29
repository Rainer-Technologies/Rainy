import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { formatDuration } from "../types";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { ArtworkStage } from "../components/ArtworkStage";
import { useBassEnergy } from "../components/AudioSpectrum";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * Bold full-bleed spotlight for Top Album, Biggest Listening Day, or Unstoppable Streak.
 * Tightly balanced visual density with zero awkward empty voids.
 */
export const WildcardScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
  sceneIndex,
  activeAudioSrc,
  activeAudioFrame,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { wildcard } = data;

  const bass = useBassEnergy(activeAudioSrc, activeAudioFrame);
  const headP = revealSpring(frame, fps, 6, 15);
  const mainP = revealSpring(frame, fps, 14, 13);
  const detailP = revealSpring(frame, fps, 24, 15);

  if (!wildcard) return null;

  const uniqueCovers = Array.from(
    new Set(
      [
        wildcard.kind === "top_album" ? wildcard.album.coverUrl : undefined,
        wildcard.kind === "peak_day" ? wildcard.coverUrl : undefined,
        ...data.topSongs.map((s) => s.coverUrl),
        ...data.topArtists.map((a) => a.coverUrl),
      ].filter((u): u is string => Boolean(u)),
    ),
  );
  const coverUrl = uniqueCovers[0];
  const showcaseCovers = uniqueCovers.slice(0, 3);

  const renderFannedCovers = () => {
    if (showcaseCovers.length === 0) return null;
    return (
      <div
        style={{
          position: "relative",
          width: isLandscape ? 540 : "100%",
          height: isLandscape ? 380 : 420,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {showcaseCovers.map((src, idx) => {
          const count = showcaseCovers.length;
          const centerIdx = (count - 1) / 2;
          const rel = idx - centerIdx;
          const itemP = revealSpring(frame, fps, 14 + idx * 6, 14);
          const isCenter = idx === Math.floor(centerIdx);
          const size = isCenter ? (isLandscape ? 330 : 380) : isLandscape ? 250 : 290;
          const offsetX = rel * (isLandscape ? 140 : 245);
          const offsetY = Math.abs(rel) * 28 + Math.sin(frame * 0.045 + idx * 1.4) * 8;
          const rot = rel * 8;
          return (
            <div
              key={idx}
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                width: size,
                height: size,
                marginLeft: -size / 2,
                marginTop: -size / 2,
                borderRadius: theme.radius,
                overflow: "hidden",
                zIndex: isCenter ? 3 : 2 - Math.abs(rel),
                opacity: itemP * detailP,
                transform: `translate(${offsetX * itemP}px, ${offsetY}px) rotate(${rot}deg) scale(${(1 + (isCenter ? bass * 0.04 : 0)) * interpolate(itemP, [0, 1], [0.8, 1])})`,
                boxShadow: "0 30px 80px rgba(0,0,0,0.48)",
                border: `3px solid ${isCenter ? chapter.accent : "rgba(255,255,255,0.22)"}`,
              }}
            >
              <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          );
        })}
      </div>
    );
  };

  const renderPulseBlocks = (count: number) => {
    const bars = Math.min(24, Math.max(8, count));
    return (
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
          height: isLandscape ? 46 : 64,
          marginTop: 8,
          opacity: detailP,
        }}
      >
        {Array.from({ length: bars }).map((_, idx) => {
          const p = revealSpring(frame, fps, 18 + idx * 1.3, 14);
          const wave = 0.35 + 0.65 * Math.abs(Math.sin(idx * 0.65 + frame * 0.05));
          return (
            <div
              key={idx}
              style={{
                flex: 1,
                height: `${Math.round(wave * 100 * p)}%`,
                borderRadius: 6,
                backgroundColor: idx % 4 === 0 ? chapter.accent : chapter.ink,
                opacity: idx % 4 === 0 ? 0.95 : 0.35,
              }}
            />
          );
        })}
      </div>
    );
  };

  return (
    <AbsoluteFill>
      <AmbientBackdrop
        theme={theme}
        chapter={chapter}
        palette={data.palette}
        seed={data.seed}
        coverUrl={coverUrl}
        coverOpacity={wildcard.kind === "top_album" ? 0.48 : 0.24}
        coverBlur={wildcard.kind === "top_album" ? 36 : 46}
        sceneIndex={sceneIndex}
      />

      {/* Oversized background watermark for Peak Day / Streak */}
      {wildcard.kind !== "top_album" && (
        <div
          style={{
            position: "absolute",
            right: -30,
            top: isLandscape ? -40 : 120,
            fontFamily: theme.displayFont,
            fontWeight: theme.displayWeight,
            fontSize: isLandscape ? 420 : 540,
            lineHeight: 0.85,
            letterSpacing: "-0.06em",
            color: chapter.ink,
            opacity: 0.06,
            pointerEvents: "none",
          }}
        >
          {wildcard.kind === "streak" ? wildcard.longestInPeriod : wildcard.plays}
        </div>
      )}

      <AbsoluteFill
        style={{
          padding: isLandscape ? "76px 104px 128px" : "126px 72px 172px",
          display: "flex",
          flexDirection: isLandscape ? "row" : "column",
          alignItems: isLandscape ? "center" : "stretch",
          justifyContent: isLandscape ? "space-between" : "space-evenly",
          gap: isLandscape ? 64 : 36,
        }}
      >
        {wildcard.kind === "top_album" && (
          <>
            <div
              style={{
                flexShrink: 0,
                alignSelf: "center",
                opacity: mainP,
                transform: `scale(${interpolate(mainP, [0, 1], [0.84, 1])})`,
              }}
            >
              <ArtworkStage
                src={wildcard.album.coverUrl}
                fallbackText={wildcard.album.name}
                size={isLandscape ? 500 : 660}
                chapter={chapter}
                theme={theme}
                bassBoost={bass}
                tiltDeg={-2.5}
              />
            </div>

            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                gap: 20,
                maxWidth: isLandscape ? 880 : "100%",
              }}
            >
              <span
                style={{
                  fontFamily: theme.labelFont,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: "0.22em",
                  textTransform: "uppercase",
                  color: chapter.accent,
                  opacity: headP,
                }}
              >
                {copy.wildcardAlbumKicker}
              </span>
              <h2
                style={{
                  margin: 0,
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isLandscape ? 94 : 104,
                  lineHeight: 0.92,
                  letterSpacing: theme.displayLetterSpacing,
                  textTransform: theme.displayCase,
                  color: chapter.ink,
                  opacity: mainP,
                  transform: `translateY(${interpolate(mainP, [0, 1], [36, 0])}px)`,
                }}
              >
                {wildcard.album.name}
              </h2>
              <div
                style={{
                  fontFamily: theme.bodyFont,
                  fontSize: 36,
                  fontWeight: 600,
                  color: chapter.inkMuted,
                  opacity: detailP,
                }}
              >
                {wildcard.album.artist}
              </div>
              <div
                style={{
                  marginTop: 12,
                  borderTop: `2px solid ${chapter.hairline}`,
                  paddingTop: 22,
                  display: "flex",
                  alignItems: "baseline",
                  gap: 28,
                  opacity: detailP,
                }}
              >
                <span
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: 56,
                    color: chapter.accent,
                  }}
                >
                  {copy.playsShort(wildcard.album.playCount)}
                </span>
                <span
                  style={{
                    fontFamily: theme.bodyFont,
                    fontSize: 28,
                    fontWeight: 600,
                    color: chapter.inkMuted,
                  }}
                >
                  {data.periodLabel}
                </span>
              </div>
            </div>
          </>
        )}

        {wildcard.kind === "peak_day" && (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 22, flex: isLandscape ? 1 : undefined }}>
              <span
                style={{
                  fontFamily: theme.labelFont,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: "0.22em",
                  textTransform: "uppercase",
                  color: chapter.accent,
                  opacity: headP,
                }}
              >
                {copy.wildcardPeakDayKicker}
              </span>
              <h2
                style={{
                  margin: 0,
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isLandscape ? 132 : 148,
                  lineHeight: 0.9,
                  letterSpacing: theme.displayLetterSpacing,
                  textTransform: theme.displayCase,
                  color: chapter.ink,
                  opacity: mainP,
                  transform: `translateY(${interpolate(mainP, [0, 1], [46, 0])}px)`,
                }}
              >
                {wildcard.dateLabel}
              </h2>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  flexWrap: "wrap",
                  gap: "12px 28px",
                  opacity: detailP,
                }}
              >
                <span
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: isLandscape ? 124 : 156,
                    lineHeight: 0.88,
                    letterSpacing: "-0.05em",
                    color: chapter.accent,
                  }}
                >
                  {formatDuration(wildcard.seconds)}
                </span>
                <span
                  style={{
                    fontFamily: theme.bodyFont,
                    fontSize: 34,
                    fontWeight: 600,
                    color: chapter.inkMuted,
                  }}
                >
                  {copy.wildcardPeakDaySub(wildcard.plays)}
                </span>
              </div>
              {renderPulseBlocks(wildcard.plays)}
            </div>

            {renderFannedCovers()}
          </>
        )}

        {wildcard.kind === "streak" && (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 18, flex: isLandscape ? 1 : undefined }}>
              <span
                style={{
                  fontFamily: theme.labelFont,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: "0.22em",
                  textTransform: "uppercase",
                  color: chapter.accent,
                  opacity: headP,
                }}
              >
                {copy.wildcardStreakKicker}
              </span>
              <div
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isLandscape ? 280 : 340,
                  lineHeight: 0.82,
                  letterSpacing: "-0.06em",
                  color: chapter.accent,
                  opacity: mainP,
                  transform: `scale(${interpolate(mainP, [0, 1], [0.72, 1])})`,
                  transformOrigin: "left center",
                }}
              >
                {wildcard.longestInPeriod}
              </div>
              <h2
                style={{
                  margin: 0,
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isLandscape ? 86 : 94,
                  lineHeight: 0.94,
                  letterSpacing: theme.displayLetterSpacing,
                  textTransform: theme.displayCase,
                  color: chapter.ink,
                  opacity: detailP,
                }}
              >
                {copy.wildcardStreakHeadline(wildcard.longestInPeriod)}
              </h2>
              {renderPulseBlocks(wildcard.longestInPeriod)}
            </div>

            {renderFannedCovers()}
          </>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
