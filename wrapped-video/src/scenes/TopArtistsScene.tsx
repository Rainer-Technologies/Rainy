import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { useBassEnergy } from "../components/AudioSpectrum";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * Full-bleed magazine hero spread for #1 Artist + clean typographic runners-up (ZERO SaaS boxes).
 */
export const TopArtistsScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
  activeAudioSrc,
  activeAudioFrame,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const lead = data.topArtists[0];
  const runners = data.topArtists.slice(1, 5);
  const bass = useBassEnergy(activeAudioSrc, activeAudioFrame);

  const heroP = revealSpring(frame, fps, 6, 14);
  const titleP = revealSpring(frame, fps, 16, 13);

  if (!lead) return null;

  const photoScale = 1.04 + bass * 0.045 + Math.sin(frame * 0.03) * 0.015;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: chapter.bg,
        display: "flex",
        flexDirection: isLandscape ? "row" : "column",
      }}
    >
      {/* Full-bleed Hero Artwork Panel */}
      <div
        style={{
          position: "relative",
          flex: isLandscape ? "1.08" : "0 0 54%",
          overflow: "hidden",
          backgroundColor: "#0e0e14",
        }}
      >
        {lead.coverUrl ? (
          <Img
            src={lead.coverUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${photoScale})`,
              opacity: heroP,
            }}
          />
        ) : (
          <AbsoluteFill
            style={{
              background: `linear-gradient(135deg, ${chapter.accent}, ${chapter.bg})`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span
              style={{
                fontFamily: theme.displayFont,
                fontSize: 240,
                fontWeight: theme.displayWeight,
                color: chapter.onAccent,
                opacity: 0.35,
              }}
            >
              {lead.name.slice(0, 2).toUpperCase()}
            </span>
          </AbsoluteFill>
        )}

        {/* Deep photographic scrim for razor-sharp contrast over any cover art or theme */}
        <AbsoluteFill
          style={{
            background: isLandscape
              ? "linear-gradient(180deg, rgba(8,8,14,0.18) 0%, rgba(8,8,14,0.04) 42%, rgba(8,8,14,0.68) 76%, rgba(8,8,14,0.94) 100%)"
              : "linear-gradient(180deg, rgba(8,8,14,0.28) 0%, rgba(8,8,14,0.0) 36%, rgba(8,8,14,0.58) 70%, rgba(8,8,14,0.92) 100%)",
          }}
        />

        {/* Hero Title overlapping the bottom of the full-bleed photograph */}
        <div
          style={{
            position: "absolute",
            left: isLandscape ? 88 : 68,
            right: isLandscape ? 64 : 68,
            bottom: isLandscape ? 120 : 44,
            opacity: titleP,
            transform: `translateY(${interpolate(titleP, [0, 1], [44, 0])}px)`,
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "8px 18px",
              borderRadius: 999,
              backgroundColor: chapter.accent,
              color: chapter.onAccent,
              fontFamily: theme.labelFont,
              fontSize: 20,
              fontWeight: 800,
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              marginBottom: 14,
            }}
          >
            {copy.artistsTopLabel}
          </div>
          <h2
            style={{
              margin: 0,
              fontFamily: theme.displayFont,
              fontWeight: theme.displayWeight,
              fontSize: isLandscape ? 104 : 112,
              lineHeight: 0.92,
              letterSpacing: theme.displayLetterSpacing,
              textTransform: theme.displayCase,
              color: "#FFFFFF",
              textShadow: "0 10px 34px rgba(0,0,0,0.55)",
            }}
          >
            {lead.name}
          </h2>
          <div
            style={{
              marginTop: 14,
              fontFamily: theme.bodyFont,
              fontSize: 28,
              fontWeight: 700,
              color: "rgba(255,255,255,0.94)",
              textShadow: "0 4px 16px rgba(0,0,0,0.65)",
            }}
          >
            {copy.playsShort(lead.playCount)} · {copy.songsShort(lead.songCount)}
          </div>
        </div>
      </div>

      {/* Editorial Runners-up List — crisp hairlines, NO boxes */}
      <div
        style={{
          flex: 1,
          padding: isLandscape ? "92px 92px 124px 48px" : "24px 68px 150px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            fontFamily: theme.labelFont,
            fontSize: 19,
            fontWeight: 800,
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            color: chapter.inkMuted,
            marginBottom: 20,
            opacity: revealSpring(frame, fps, 24, 16),
          }}
        >
          {copy.artistsRunnerUp}
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          {runners.map((a, idx) => {
            const p = revealSpring(frame, fps, 30 + idx * 9, 14);
            return (
              <div
                key={a.name}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 22,
                  padding: isLandscape ? "24px 0" : "22px 0",
                  borderTop: `1.5px solid ${chapter.hairline}`,
                  opacity: p,
                  transform: `translateX(${interpolate(p, [0, 1], [48, 0])}px)`,
                }}
              >
                <span
                  style={{
                    fontFamily: theme.displayFont,
                    fontWeight: theme.displayWeight,
                    fontSize: 40,
                    letterSpacing: "-0.04em",
                    color: chapter.accent,
                    width: 60,
                    flexShrink: 0,
                  }}
                >
                  0{idx + 2}
                </span>

                <div
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: "50%",
                    overflow: "hidden",
                    backgroundColor: chapter.hairline,
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {a.coverUrl ? (
                    <Img src={a.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    <span style={{ fontFamily: theme.displayFont, fontSize: 26, color: chapter.ink }}>
                      {a.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontFamily: theme.displayFont,
                      fontWeight: theme.displayWeight,
                      fontSize: 38,
                      lineHeight: 1.04,
                      letterSpacing: "-0.025em",
                      color: chapter.ink,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {a.name}
                  </div>
                  <div
                    style={{
                      fontFamily: theme.bodyFont,
                      fontSize: 20,
                      fontWeight: 500,
                      color: chapter.inkMuted,
                      marginTop: 2,
                    }}
                  >
                    {copy.songsShort(a.songCount)}
                  </div>
                </div>

                <span
                  style={{
                    fontFamily: theme.bodyFont,
                    fontSize: 24,
                    fontWeight: 700,
                    fontVariantNumeric: "tabular-nums",
                    color: chapter.ink,
                    flexShrink: 0,
                  }}
                >
                  {copy.playsShort(a.playCount)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
