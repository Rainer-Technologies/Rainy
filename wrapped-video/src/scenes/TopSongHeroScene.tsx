import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { formatDuration } from "../types";
import { ArtworkStage } from "../components/ArtworkStage";
import { AudioSpectrum, useBassEnergy } from "../components/AudioSpectrum";
import { SceneCommonProps } from "./IntroScene";
import { revealSpring } from "../utils/motion";

/**
 * Full-bleed cinematic #1 Song showcase: full-canvas saturated artwork wash,
 * huge floating cover art reacting to the live bass, bold typography & spectrum.
 */
export const TopSongHeroScene: React.FC<SceneCommonProps> = ({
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
  const song = data.topSongs[0];

  const bass = useBassEnergy(activeAudioSrc, activeAudioFrame);
  const kickerP = revealSpring(frame, fps, 5, 15);
  const artP = revealSpring(frame, fps, 10, 12);
  const titleP = revealSpring(frame, fps, 22, 13);
  const metaP = revealSpring(frame, fps, 34, 15);

  if (!song) return null;

  const bgScale = 1.16 + bass * 0.04 + Math.sin(frame * 0.025) * 0.03;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0a0a0f", overflow: "hidden" }}>
      {/* Full-bleed saturated album art fills the entire screen */}
      {song.coverUrl && (
        <AbsoluteFill style={{ opacity: 0.62 }}>
          <Img
            src={song.coverUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${bgScale})`,
              filter: "blur(34px) saturate(1.55)",
            }}
          />
        </AbsoluteFill>
      )}

      {/* Rich editorial scrim keeping foreground razor-sharp */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(8,8,14,0.32) 0%, rgba(8,8,14,0.52) 55%, rgba(8,8,14,0.88) 100%)",
        }}
      />

      {/* Giant subtle #1 watermark behind artwork */}
      <div
        style={{
          position: "absolute",
          top: isLandscape ? -40 : 120,
          right: isLandscape ? 80 : -20,
          fontFamily: theme.displayFont,
          fontWeight: theme.displayWeight,
          fontSize: isLandscape ? 520 : 540,
          lineHeight: 0.8,
          letterSpacing: "-0.06em",
          color: "#FFFFFF",
          opacity: 0.07,
          pointerEvents: "none",
        }}
      >
        01
      </div>

      <AbsoluteFill
        style={{
          padding: isLandscape ? "76px 110px 124px" : "130px 72px 170px",
          display: "flex",
          flexDirection: isLandscape ? "row" : "column",
          alignItems: "center",
          justifyContent: "center",
          gap: isLandscape ? 80 : 48,
          textAlign: isLandscape ? "left" : "center",
        }}
      >
        {/* Huge hero album cover pulsing with the real song bass */}
        <div
          style={{
            flexShrink: 0,
            opacity: artP,
            transform: `scale(${interpolate(artP, [0, 1], [0.78, 1])}) translateY(${interpolate(artP, [0, 1], [50, 0])}px)`,
          }}
        >
          <ArtworkStage
            src={song.coverUrl}
            fallbackText={song.title}
            size={isLandscape ? 480 : 580}
            chapter={{ ...chapter, accent: data.palette.accent }}
            theme={theme}
            bassBoost={bass}
            tiltDeg={isLandscape ? -2 : 0}
          />
        </div>

        {/* Bold editorial track typography + live spectrum */}
        <div
          style={{
            flex: isLandscape ? 1 : undefined,
            minWidth: 0,
            width: isLandscape ? undefined : "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: isLandscape ? "flex-start" : "center",
            gap: 18,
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
              opacity: kickerP,
            }}
          >
            {copy.topSongKicker}
          </div>

          <h2
            style={{
              margin: 0,
              width: "100%",
              fontFamily: theme.displayFont,
              fontWeight: theme.displayWeight,
              fontSize: isLandscape ? 104 : 102,
              lineHeight: 0.94,
              letterSpacing: theme.displayLetterSpacing,
              textTransform: theme.displayCase,
              color: "#FFFFFF",
              opacity: titleP,
              transform: `translateY(${interpolate(titleP, [0, 1], [40, 0])}px)`,
            }}
          >
            {song.title}
          </h2>

          <div
            style={{
              fontFamily: theme.bodyFont,
              fontSize: isLandscape ? 38 : 36,
              fontWeight: 600,
              color: "rgba(255,255,255,0.82)",
              opacity: titleP,
            }}
          >
            {song.artist}
          </div>

          <div
            style={{
              fontFamily: theme.bodyFont,
              fontSize: 28,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
              color: chapter.accent,
              marginTop: 6,
              opacity: metaP,
            }}
          >
            {copy.topSongSub(song.playCount, formatDuration(song.seconds))}
          </div>

          <div
            style={{
              width: isLandscape ? "100%" : "94%",
              maxWidth: 660,
              marginTop: 18,
              opacity: metaP,
            }}
          >
            <AudioSpectrum
              audioSrc={activeAudioSrc}
              audioFrame={activeAudioFrame}
              color="#FFFFFF"
              barCount={30}
              height={92}
            />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
