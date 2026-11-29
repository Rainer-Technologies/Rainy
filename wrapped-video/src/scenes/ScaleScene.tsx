import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { formatDuration } from "../types";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { SceneCommonProps } from "./IntroScene";
import { countUp, revealSpring } from "../utils/motion";

/**
 * Monumental full-bleed typographic & album-fanned poster — ZERO dead vertical voids, ZERO SaaS boxes.
 */
export const ScaleScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
  sceneIndex,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { overview } = data;

  const headP = revealSpring(frame, fps, 4, 15);
  const fanP = revealSpring(frame, fps, 10, 14);
  const heroP = revealSpring(frame, fps, 16, 13);

  const totalMinutes = Math.max(1, Math.round(overview.totalSeconds / 60));
  const shownMinutes = countUp(frame, 14, 46, totalMinutes);
  const shownPlays = countUp(frame, 28, 40, overview.totalPlays);
  const shownSongs = countUp(frame, 36, 40, overview.uniqueSongs);
  const shownDays = countUp(frame, 44, 40, overview.activeDays);

  const uniqueCovers = Array.from(
    new Set(
      [
        ...data.topSongs.map((s) => s.coverUrl),
        ...data.topArtists.map((a) => a.coverUrl),
        ...data.topAlbums.map((al) => al.coverUrl),
      ].filter((u): u is string => Boolean(u)),
    ),
  );
  const fanCovers = uniqueCovers.slice(0, 3);

  const stats = [
    {
      label: copy.playsLabel,
      value: shownPlays.toLocaleString(data.language),
      ratio: Math.min(1, Math.max(0.28, overview.totalPlays / Math.max(1, overview.totalPlays))),
      delay: 26,
    },
    {
      label: copy.songsLabel,
      value: shownSongs.toLocaleString(data.language),
      ratio: Math.min(1, Math.max(0.26, overview.uniqueSongs / Math.max(1, overview.totalPlays) * 2.2)),
      delay: 34,
    },
    {
      label: copy.daysLabel,
      value: shownDays.toLocaleString(data.language),
      ratio: Math.min(1, Math.max(0.25, overview.activeDays / 31)),
      delay: 42,
    },
  ];

  const driftX = interpolate(frame, [0, 180], [0, -40]);

  return (
    <AbsoluteFill>
      <AmbientBackdrop
        theme={theme}
        chapter={chapter}
        palette={data.palette}
        seed={data.seed}
        coverUrl={fanCovers[0]}
        sceneIndex={sceneIndex}
      />

      {/* Oversized graphic watermark numeral drifting across the canvas */}
      <div
        style={{
          position: "absolute",
          right: isLandscape ? -40 : -60,
          top: isLandscape ? -60 : 420,
          fontFamily: theme.displayFont,
          fontWeight: theme.displayWeight,
          fontSize: isLandscape ? 540 : 620,
          lineHeight: 0.8,
          letterSpacing: "-0.06em",
          color: chapter.ink,
          opacity: 0.06,
          pointerEvents: "none",
          transform: `translateX(${driftX}px)`,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {totalMinutes}
      </div>

      <AbsoluteFill
        style={{
          padding: isLandscape ? "76px 104px 128px" : "128px 72px 170px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: isLandscape ? 24 : 36,
        }}
      >
        {/* Top editorial eyebrow + headline */}
        <div
          style={{
            opacity: headP,
            transform: `translateY(${interpolate(headP, [0, 1], [24, 0])}px)`,
          }}
        >
          <div
            style={{
              fontFamily: theme.labelFont,
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: "0.22em",
              textTransform: "uppercase",
              color: chapter.accent,
              marginBottom: 12,
            }}
          >
            {copy.scaleKicker}
          </div>
          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: theme.displayWeight,
              fontSize: isLandscape ? 64 : 74,
              lineHeight: 0.96,
              letterSpacing: theme.displayLetterSpacing,
              color: chapter.ink,
              maxWidth: isLandscape ? 1100 : 880,
            }}
          >
            {copy.scaleHeadline}
          </div>
        </div>

        {/* Center section: on vertical, fanned 3-cover album showcase + giant monumental hero number */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: isLandscape ? "row" : "column",
            alignItems: isLandscape ? "center" : "flex-start",
            justifyContent: isLandscape ? "space-between" : "space-evenly",
            gap: isLandscape ? 60 : 32,
          }}
        >
          {/* Fanned 3-cover album ribbon (top of center on vertical, right side on landscape) */}
          {fanCovers.length > 0 && (
            <div
              style={{
                order: isLandscape ? 2 : 1,
                display: "flex",
                alignItems: "center",
                justifyContent: isLandscape ? "flex-end" : "center",
                width: isLandscape ? 580 : "100%",
                height: isLandscape ? 360 : 350,
                position: "relative",
                flexShrink: 0,
              }}
            >
              {fanCovers.map((src, idx) => {
                const count = fanCovers.length;
                const centerIdx = (count - 1) / 2;
                const rel = idx - centerIdx;
                const itemP = revealSpring(frame, fps, 10 + idx * 6, 14);
                const size = idx === Math.floor(centerIdx)
                  ? (isLandscape ? 310 : 330)
                  : (isLandscape ? 250 : 270);
                const offsetX = rel * (isLandscape ? 145 : 230);
                const offsetY = Math.abs(rel) * 26 + Math.sin(frame * 0.045 + idx * 1.6) * 8;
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
                      zIndex: idx === Math.floor(centerIdx) ? 3 : 2 - Math.abs(rel),
                      opacity: itemP * fanP,
                      transform: `translate(${offsetX * itemP}px, ${offsetY}px) rotate(${rot}deg) scale(${interpolate(itemP, [0, 1], [0.78, 1])})`,
                      boxShadow: "0 28px 72px rgba(0,0,0,0.44)",
                      border: `3px solid ${idx === Math.floor(centerIdx) ? chapter.accent : "rgba(255,255,255,0.22)"}`,
                    }}
                  >
                    <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  </div>
                );
              })}
            </div>
          )}

          {/* Monumental hero number straight on the chromatic canvas */}
          <div
            style={{
              order: isLandscape ? 1 : 2,
              opacity: heroP,
              transform: `translateY(${interpolate(heroP, [0, 1], [48, 0])}px)`,
            }}
          >
            <div
              style={{
                fontFamily: theme.displayFont,
                fontWeight: theme.displayWeight,
                fontSize: isLandscape ? 240 : 276,
                lineHeight: 0.84,
                letterSpacing: "-0.055em",
                fontVariantNumeric: "tabular-nums",
                color: chapter.ink,
              }}
            >
              {shownMinutes.toLocaleString(data.language)}
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                flexWrap: "wrap",
                gap: "10px 26px",
                marginTop: 18,
              }}
            >
              <span
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isLandscape ? 54 : 58,
                  letterSpacing: "-0.03em",
                  color: chapter.accent,
                }}
              >
                {copy.minutesLabel}
              </span>
              <span
                style={{
                  fontFamily: theme.bodyFont,
                  fontSize: 30,
                  fontWeight: 600,
                  color: chapter.inkMuted,
                }}
              >
                {formatDuration(overview.totalSeconds)} · {copy.avgDayLabel(formatDuration(overview.avgPerActiveDaySec))}
              </span>
            </div>
          </div>
        </div>

        {/* Clean hairline-divided typographic bottom strip with accent meter rules */}
        <div
          style={{
            borderTop: `2px solid ${chapter.hairline}`,
            paddingTop: 30,
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: isLandscape ? 48 : 28,
          }}
        >
          {stats.map((s, idx) => {
            const p = revealSpring(frame, fps, s.delay, 15);
            return (
              <div
                key={idx}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  opacity: p,
                  transform: `translateY(${interpolate(p, [0, 1], [28, 0])}px)`,
                }}
              >
                <span
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: isLandscape ? 84 : 92,
                    lineHeight: 0.92,
                    letterSpacing: "-0.04em",
                    fontVariantNumeric: "tabular-nums",
                    color: chapter.ink,
                  }}
                >
                  {s.value}
                </span>
                <span
                  style={{
                    fontFamily: theme.bodyFont,
                    fontSize: isLandscape ? 24 : 25,
                    fontWeight: 600,
                    color: chapter.inkMuted,
                  }}
                >
                  {s.label}
                </span>
                <div
                  style={{
                    marginTop: 4,
                    width: "100%",
                    height: 6,
                    borderRadius: 999,
                    backgroundColor: chapter.hairline,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.round(s.ratio * 100 * p)}%`,
                      height: "100%",
                      borderRadius: 999,
                      backgroundColor: idx === 0 ? chapter.accent : chapter.ink,
                      opacity: idx === 0 ? 1 : 0.72,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
