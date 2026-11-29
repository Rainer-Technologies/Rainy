import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * Full-bleed edge-to-edge listening clock & chronotype stage — expands cleanly to fill canvas with zero voids.
 */
export const RhythmScene: React.FC<SceneCommonProps> = ({
  data,
  theme,
  chapter,
  copy,
  sceneIndex,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { clock, overview } = data;

  const headP = revealSpring(frame, fps, 4, 15);
  const titleP = revealSpring(frame, fps, 12, 14);
  const peakP = revealSpring(frame, fps, 22, 14);
  const wdP = revealSpring(frame, fps, 40, 16);

  const hours = clock.hours.length === 24 ? clock.hours : new Array(24).fill(0);
  const maxHour = Math.max(1, ...hours);
  const peakStr = String(clock.peakHour).padStart(2, "0");
  const chrono = copy.chronotypes[clock.chronotypeKey] || copy.chronotypes.night_owl;

  const weekdays = clock.weekdays.length === 7 ? clock.weekdays : new Array(7).fill(0);
  const maxWd = Math.max(1, ...weekdays);

  return (
    <AbsoluteFill>
      <AmbientBackdrop
        theme={theme}
        chapter={chapter}
        palette={data.palette}
        seed={data.seed}
        coverUrl={data.topSongs[0]?.coverUrl}
        sceneIndex={sceneIndex}
      />

      <AbsoluteFill
        style={{
          padding: isLandscape ? "74px 100px 124px" : "126px 68px 170px",
          display: "flex",
          flexDirection: "column",
          gap: isLandscape ? 28 : 42,
        }}
      >
        {/* Top headline + chronotype */}
        <div
          style={{
            display: "flex",
            flexDirection: isLandscape ? "row" : "column",
            justifyContent: "space-between",
            alignItems: isLandscape ? "flex-end" : "flex-start",
            gap: isLandscape ? 36 : 20,
          }}
        >
          <div style={{ flex: 1 }}>
            <div
              style={{
                fontFamily: theme.labelFont,
                fontSize: 22,
                fontWeight: 800,
                letterSpacing: "0.22em",
                textTransform: "uppercase",
                color: chapter.accent,
                marginBottom: 12,
                opacity: headP,
              }}
            >
              {copy.rhythmKicker}
            </div>
            <h2
              style={{
                margin: 0,
                fontFamily: theme.displayFont,
                fontWeight: theme.displayWeight,
                fontSize: isLandscape ? 102 : 114,
                lineHeight: 0.92,
                letterSpacing: theme.displayLetterSpacing,
                textTransform: theme.displayCase,
                color: chapter.ink,
                opacity: titleP,
                transform: `translateY(${interpolate(titleP, [0, 1], [38, 0])}px)`,
              }}
            >
              {chrono.title}
            </h2>
            <p
              style={{
                margin: "16px 0 0",
                fontFamily: theme.bodyFont,
                fontSize: 32,
                fontWeight: 500,
                color: chapter.inkMuted,
                opacity: titleP,
              }}
            >
              {chrono.line}
            </p>
          </div>

          {/* Crisp peak time + streak stamp */}
          <div
            style={{
              display: "flex",
              flexDirection: isLandscape ? "column" : "row",
              alignItems: isLandscape ? "flex-end" : "center",
              gap: isLandscape ? 10 : 22,
              opacity: peakP,
              transform: `translateY(${interpolate(peakP, [0, 1], [20, 0])}px)`,
            }}
          >
            <span
              style={{
                fontFamily: theme.displayFont,
                fontWeight: theme.displayWeight,
                fontSize: isLandscape ? 116 : 108,
                lineHeight: 0.88,
                letterSpacing: "-0.05em",
                fontVariantNumeric: "tabular-nums",
                color: chapter.accent,
              }}
            >
              {peakStr}:00
            </span>
            {overview.longestStreakInPeriod >= 2 && (
              <span
                style={{
                  padding: "10px 22px",
                  borderRadius: 999,
                  backgroundColor: chapter.accent,
                  color: chapter.onAccent,
                  fontFamily: theme.labelFont,
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                {copy.streakBadge(overview.longestStreakInPeriod)}
              </span>
            )}
          </div>
        </div>

        {/* Commanding full-height 24-hour wave — fills the middle of the frame cleanly */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-end",
            minHeight: isLandscape ? 260 : 580,
            position: "relative",
          }}
        >
          {/* Subtle graphic reference lines */}
          <div
            style={{
              position: "absolute",
              inset: "0 0 44px 0",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              pointerEvents: "none",
            }}
          >
            {[0, 1, 2].map((lineIdx) => (
              <div
                key={lineIdx}
                style={{
                  width: "100%",
                  borderTop: `1px dashed ${chapter.hairline}`,
                  opacity: 0.55,
                }}
              />
            ))}
          </div>

          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "flex-end",
              gap: isLandscape ? 14 : 10,
              borderBottom: `2px solid ${chapter.hairline}`,
              paddingBottom: 14,
              paddingTop: 28,
              position: "relative",
            }}
          >
            {hours.map((v, i) => {
              const barP = revealSpring(frame, fps, 16 + i * 1.4, 13);
              const pct = v > 0 ? Math.max(8, (v / maxHour) * 100) : 3;
              const isPeak = i === clock.peakHour;
              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-end",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  {isPeak && (
                    <div
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 999,
                        backgroundColor: chapter.accent,
                        boxShadow: `0 0 24px ${chapter.accent}`,
                        opacity: barP,
                        flexShrink: 0,
                      }}
                    />
                  )}
                  <div
                    style={{
                      width: "100%",
                      height: `${(pct * barP).toFixed(1)}%`,
                      borderRadius: "12px 12px 3px 3px",
                      backgroundColor: isPeak
                        ? chapter.accent
                        : v > 0
                          ? chapter.ink
                          : chapter.hairline,
                      opacity: isPeak ? 1 : v > 0 ? 0.38 + (v / maxHour) * 0.54 : 0.32,
                      boxShadow: isPeak ? `0 -10px 36px ${chapter.accent}55` : undefined,
                    }}
                  />
                </div>
              );
            })}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginTop: 14,
              fontFamily: theme.bodyFont,
              fontSize: 22,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
              color: chapter.inkMuted,
            }}
          >
            {["00:00", "06:00", "12:00", "18:00", "23:00"].map((lbl) => (
              <span key={lbl}>{lbl}</span>
            ))}
          </div>
        </div>

        {/* Bold graphic 7-day weekday pulse strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            gap: isLandscape ? 18 : 14,
            opacity: wdP,
            transform: `translateY(${interpolate(wdP, [0, 1], [24, 0])}px)`,
          }}
        >
          {weekdays.map((v, i) => {
            const isPeakWd = i === clock.peakWeekdayIndex;
            const ratio = v > 0 ? Math.max(0.2, v / maxWd) : 0.08;
            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: isLandscape ? 32 : 64,
                    borderRadius: 12,
                    backgroundColor: chapter.hairline,
                    display: "flex",
                    alignItems: "flex-end",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: "100%",
                      height: `${Math.round(ratio * 100 * wdP)}%`,
                      borderRadius: "8px 8px 0 0",
                      backgroundColor: isPeakWd ? chapter.accent : chapter.ink,
                      opacity: isPeakWd ? 1 : 0.62,
                    }}
                  />
                </div>
                <span
                  style={{
                    fontFamily: theme.labelFont,
                    fontSize: 22,
                    fontWeight: isPeakWd ? 800 : 600,
                    letterSpacing: "0.04em",
                    color: isPeakWd ? chapter.accent : chapter.inkMuted,
                  }}
                >
                  {copy.weekdays[i]}
                </span>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
