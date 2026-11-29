import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { formatDuration } from "../types";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * High-fashion poster tracklist filling the entire canvas cleanly — ZERO dead voids, ZERO gray SaaS cards.
 */
export const TopSongsListScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
  sceneIndex,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const songs = data.topSongs.slice(0, 5);
  const maxPlays = Math.max(1, ...songs.map((s) => s.playCount));
  const headP = revealSpring(frame, fps, 4, 15);

  return (
    <AbsoluteFill>
      <AmbientBackdrop
        theme={theme}
        chapter={chapter}
        palette={data.palette}
        seed={data.seed}
        coverUrl={songs[0]?.coverUrl}
        sceneIndex={sceneIndex}
      />

      {/* Oversized subtle TOP 5 editorial backdrop watermark */}
      <div
        style={{
          position: "absolute",
          right: isLandscape ? -20 : -36,
          top: isLandscape ? -30 : 120,
          fontFamily: theme.displayFont,
          fontWeight: theme.displayWeight,
          fontSize: isLandscape ? 320 : 380,
          lineHeight: 0.85,
          letterSpacing: "-0.06em",
          color: chapter.ink,
          opacity: 0.055,
          pointerEvents: "none",
        }}
      >
        TOP 5
      </div>

      <AbsoluteFill
        style={{
          padding: isLandscape ? "66px 104px 120px" : "120px 68px 164px",
          display: "flex",
          flexDirection: "column",
          gap: isLandscape ? 24 : 38,
        }}
      >
        {/* Header */}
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
              marginBottom: 10,
            }}
          >
            {copy.topSongsKicker}
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: theme.displayFont,
              fontWeight: theme.displayWeight,
              fontSize: isLandscape ? 76 : 86,
              lineHeight: 0.94,
              letterSpacing: theme.displayLetterSpacing,
              textTransform: theme.displayCase,
              color: chapter.ink,
            }}
          >
            {copy.topSongsHeadline}
          </h2>
        </div>

        {/* Full-height editorial track rows expanding evenly across the entire stage */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          {songs.map((song, idx) => {
            const p = revealSpring(frame, fps, 12 + idx * 9, 14);
            const isFirst = idx === 0;
            const share = Math.max(0.18, song.playCount / maxPlays);
            const artSize = isLandscape ? (isFirst ? 104 : 90) : isFirst ? 156 : 138;
            return (
              <div
                key={`${song.id}-${idx}`}
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  gap: isLandscape ? 28 : 26,
                  borderTop: `1.5px solid ${chapter.hairline}`,
                  borderBottom: idx === songs.length - 1 ? `1.5px solid ${chapter.hairline}` : undefined,
                  padding: isLandscape ? "14px 0" : "18px 0",
                  opacity: p,
                  transform: `translateX(${interpolate(p, [0, 1], [-56, 0])}px)`,
                }}
              >
                <span
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: isLandscape ? 58 : isFirst ? 76 : 64,
                    lineHeight: 0.9,
                    letterSpacing: "-0.05em",
                    fontVariantNumeric: "tabular-nums",
                    color: isFirst ? chapter.accent : chapter.inkMuted,
                    width: isLandscape ? 82 : 98,
                    flexShrink: 0,
                  }}
                >
                  0{idx + 1}
                </span>

                <div
                  style={{
                    width: artSize,
                    height: artSize,
                    borderRadius: Math.min(theme.radius, 18),
                    overflow: "hidden",
                    backgroundColor: chapter.hairline,
                    boxShadow: isFirst
                      ? `0 18px 46px rgba(0,0,0,0.44), 0 0 0 3px ${chapter.accent}`
                      : "0 14px 36px rgba(0,0,0,0.34)",
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {song.coverUrl ? (
                    <Img src={song.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    <span style={{ fontSize: 42, color: chapter.accent }}>♪</span>
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div
                    style={{
                      fontFamily: theme.displayFont,
                      fontWeight: theme.displayWeight,
                      fontSize: isFirst ? (isLandscape ? 48 : 54) : isLandscape ? 38 : 44,
                      lineHeight: 1.0,
                      letterSpacing: "-0.03em",
                      color: chapter.ink,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {song.title}
                  </div>
                  <div
                    style={{
                      fontFamily: theme.bodyFont,
                      fontSize: isLandscape ? 23 : 26,
                      fontWeight: 500,
                      color: chapter.inkMuted,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {song.artist}
                  </div>
                  {/* Sleek relative play-count energy bar */}
                  <div
                    style={{
                      marginTop: 6,
                      width: "100%",
                      maxWidth: isLandscape ? 520 : 420,
                      height: isFirst ? 8 : 6,
                      borderRadius: 999,
                      backgroundColor: chapter.hairline,
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.round(share * 100 * p)}%`,
                        height: "100%",
                        borderRadius: 999,
                        backgroundColor: isFirst ? chapter.accent : chapter.ink,
                        opacity: isFirst ? 1 : 0.65,
                      }}
                    />
                  </div>
                </div>

                <div
                  style={{
                    textAlign: "right",
                    flexShrink: 0,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: 4,
                  }}
                >
                  <span
                    style={{
                      fontFamily: theme.bodyFont,
                      fontSize: isFirst ? 30 : 26,
                      fontWeight: 800,
                      fontVariantNumeric: "tabular-nums",
                      color: isFirst ? chapter.accent : chapter.ink,
                    }}
                  >
                    {copy.playsShort(song.playCount)}
                  </span>
                  <span
                    style={{
                      fontFamily: theme.bodyFont,
                      fontSize: 20,
                      fontWeight: 600,
                      fontVariantNumeric: "tabular-nums",
                      color: chapter.inkMuted,
                    }}
                  >
                    {formatDuration(song.seconds)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
