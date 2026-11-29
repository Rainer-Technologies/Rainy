import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { WrappedProps } from "../types";
import { ChapterColors, ThemeSpec } from "../themes";
import { WrappedCopy } from "../copy";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { AudioSpectrum } from "../components/AudioSpectrum";
import { revealSpring } from "../utils/motion";

export interface SceneCommonProps {
  data: WrappedProps;
  theme: ThemeSpec;
  chapter: ChapterColors;
  copy: WrappedCopy;
  sceneIndex: number;
  activeAudioSrc?: string | null;
  activeAudioFrame: number;
}

export const IntroScene: React.FC<SceneCommonProps> = ({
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

  const uniqueCovers = Array.from(
    new Set(
      [
        ...data.topSongs.map((s) => s.coverUrl),
        ...data.topArtists.map((a) => a.coverUrl),
        ...data.topAlbums.map((al) => al.coverUrl),
      ].filter((u): u is string => Boolean(u)),
    ),
  );

  const kickerP = revealSpring(frame, fps, 6, 15);
  const titleP = revealSpring(frame, fps, 14, 13);
  const subP = revealSpring(frame, fps, 28, 16);
  const collageP = revealSpring(frame, fps, 4, 18);

  const floatingTiles = uniqueCovers.slice(0, 6);
  // Harmoniously framed collage pulling closer to the center typography so no dead horizontal bands appear
  const tilePositions = isLandscape
    ? [
        { x: width * 0.56, y: 76, size: 290, rot: -7 },
        { x: width * 0.75, y: 170, size: 330, rot: 6 },
        { x: width * 0.52, y: 440, size: 280, rot: 8 },
        { x: width * 0.72, y: 540, size: 310, rot: -5 },
      ]
    : [
        { x: 38, y: 180, size: 340, rot: -8 },
        { x: 360, y: 120, size: 320, rot: 3 },
        { x: 690, y: 215, size: 340, rot: 7 },
        { x: 46, y: 1230, size: 340, rot: 6 },
        { x: 375, y: 1320, size: 310, rot: -3 },
        { x: 685, y: 1200, size: 350, rot: -7 },
      ];

  return (
    <AbsoluteFill>
      <AmbientBackdrop
        theme={theme}
        chapter={chapter}
        palette={data.palette}
        seed={data.seed}
        coverUrl={uniqueCovers[0]}
        coverOpacity={0.32}
        coverBlur={38}
        sceneIndex={sceneIndex}
      />

      {/* Living floating album cover collage framing the typography */}
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        {floatingTiles.slice(0, tilePositions.length).map((src, i) => {
          const pos = tilePositions[i];
          const itemP = revealSpring(frame, fps, 3 + i * 5, 16);
          const floatY = Math.sin(frame * 0.045 + i * 1.4) * 14;
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: pos.x,
                top: pos.y + floatY,
                width: pos.size,
                height: pos.size,
                borderRadius: theme.radius,
                overflow: "hidden",
                opacity: itemP * (isLandscape ? 0.94 : 0.84) * collageP,
                transform: `rotate(${pos.rot}deg) scale(${interpolate(itemP, [0, 1], [0.75, 1])})`,
                boxShadow: "0 30px 76px rgba(0,0,0,0.5)",
              }}
            >
              <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          );
        })}
      </AbsoluteFill>

      {/* Soft center radial vignette on vertical so typography stays razor-sharp over the collage */}
      {!isLandscape && (
        <AbsoluteFill
          style={{
            background: `radial-gradient(ellipse 88% 36% at 50% 50%, ${chapter.bg}E0 0%, ${chapter.bg}88 55%, transparent 100%)`,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Main editorial title layer */}
      <AbsoluteFill
        style={{
          padding: isLandscape ? "96px 110px 130px" : "180px 72px 200px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: isLandscape ? "flex-start" : "center",
          textAlign: isLandscape ? "left" : "center",
          gap: 26,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 24px",
            borderRadius: 999,
            backgroundColor: chapter.accent,
            color: chapter.onAccent,
            fontFamily: theme.labelFont,
            fontSize: 22,
            fontWeight: 800,
            letterSpacing: "0.22em",
            textTransform: "uppercase",
            opacity: kickerP,
            transform: `translateY(${interpolate(kickerP, [0, 1], [20, 0])}px)`,
          }}
        >
          {copy.kicker}
        </div>

        <h1
          style={{
            margin: 0,
            maxWidth: isLandscape ? 980 : 960,
            fontFamily: theme.displayFont,
            fontWeight: theme.displayWeight,
            fontSize: isLandscape ? 152 : 154,
            lineHeight: 0.9,
            letterSpacing: theme.displayLetterSpacing,
            textTransform: theme.displayCase,
            color: chapter.ink,
            opacity: titleP,
            transform: `translateY(${interpolate(titleP, [0, 1], [70, 0])}px)`,
          }}
        >
          {data.periodLabel}
        </h1>

        <p
          style={{
            margin: 0,
            fontFamily: theme.bodyFont,
            fontSize: isLandscape ? 34 : 38,
            fontWeight: 600,
            color: chapter.inkMuted,
            opacity: subP,
            transform: `translateY(${interpolate(subP, [0, 1], [24, 0])}px)`,
          }}
        >
          {copy.introSub(data.username)}
        </p>

        <div
          style={{
            marginTop: 10,
            width: isLandscape ? 460 : 660,
            opacity: subP,
          }}
        >
          <AudioSpectrum
            audioSrc={activeAudioSrc}
            audioFrame={activeAudioFrame}
            color={chapter.accent}
            barCount={24}
            height={76}
          />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
