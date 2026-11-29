import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * Full-bleed proportional chromatic color bands — pure Spotify Wrapped energy, zero gray cards.
 */
export const GenresScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const items = data.topGenres.slice(0, 5);
  const headP = revealSpring(frame, fps, 4, 15);

  const totalPct = items.reduce((s, g) => s + Math.max(12, g.sharePct), 0) || 100;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: chapter.bg,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Clean editorial header band */}
      <div
        style={{
          padding: isLandscape ? "66px 96px 36px" : "104px 68px 46px",
          opacity: headP,
          transform: `translateY(${interpolate(headP, [0, 1], [24, 0])}px)`,
        }}
      >
        <div
          style={{
            fontFamily: theme.labelFont,
            fontSize: 20,
            fontWeight: 800,
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            color: chapter.accent,
            marginBottom: 10,
          }}
        >
          {copy.genresKicker}
        </div>
        <h2
          style={{
            margin: 0,
            fontFamily: theme.displayFont,
            fontWeight: theme.displayWeight,
            fontSize: isLandscape ? 64 : 68,
            lineHeight: 0.96,
            letterSpacing: theme.displayLetterSpacing,
            textTransform: theme.displayCase,
            color: chapter.ink,
          }}
        >
          {copy.genresHeadline}
        </h2>
      </div>

      {/* Full-bleed stacked chromatic genre ribbons */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: isLandscape ? "row" : "column",
          width: "100%",
        }}
      >
        {items.map((g, idx) => {
          const band = theme.genreBands[idx % theme.genreBands.length];
          const p = revealSpring(frame, fps, 14 + idx * 9, 14);
          const weight = Math.max(14, g.sharePct) / totalPct;
          const isTop = idx === 0;

          return (
            <div
              key={g.name}
              style={{
                flex: weight,
                backgroundColor: band.bg,
                color: band.ink,
                padding: isLandscape
                  ? "44px 36px 110px"
                  : idx === items.length - 1
                    ? "28px 68px 130px"
                    : "28px 68px",
                display: "flex",
                flexDirection: isLandscape ? "column" : "row",
                alignItems: isLandscape ? "flex-start" : "center",
                justifyContent: "space-between",
                overflow: "hidden",
                transform: isLandscape
                  ? `translateY(${interpolate(p, [0, 1], [120, 0])}px)`
                  : `translateX(${interpolate(p, [0, 1], [idx % 2 === 0 ? -180 : 180, 0])}px)`,
                opacity: p,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontFamily: theme.bodyFont,
                    fontSize: 20,
                    fontWeight: 700,
                    opacity: 0.72,
                    marginBottom: 4,
                  }}
                >
                  0{idx + 1} · {copy.playsShort(g.playCount)}
                </div>
                <div
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: isTop
                      ? isLandscape
                        ? 86
                        : 108
                      : isLandscape
                        ? 54
                        : 64,
                    lineHeight: 0.94,
                    letterSpacing: theme.displayLetterSpacing,
                    textTransform: theme.displayCase,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {g.name}
                </div>
              </div>

              <div
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: theme.displayWeight,
                  fontSize: isTop
                    ? isLandscape
                      ? 110
                      : 118
                    : isLandscape
                      ? 66
                      : 66,
                  lineHeight: 0.9,
                  letterSpacing: "-0.05em",
                  fontVariantNumeric: "tabular-nums",
                  flexShrink: 0,
                }}
              >
                {g.sharePct}%
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
