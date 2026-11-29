import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import {
  TransitionSeries,
  linearTiming,
  springTiming,
} from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import { LightLeak } from "@remotion/light-leaks";
import {
  diagonalCurtain,
  irisReveal,
  kineticZoom,
  splitShutter,
} from "./transitions/customTransitions";
import { WrappedProps, computeTimeline } from "./types";
import { getChapter, getTheme } from "./themes";
import { getCopy } from "./copy";
import { NowPlayingHud, Soundtrack, resolveAudioCues } from "./components/Soundtrack";
import { IntroScene, SceneCommonProps } from "./scenes/IntroScene";
import { ScaleScene } from "./scenes/ScaleScene";
import { RhythmScene } from "./scenes/RhythmScene";
import { GenresScene } from "./scenes/GenresScene";
import { TopArtistsScene } from "./scenes/TopArtistsScene";
import { TopSongHeroScene } from "./scenes/TopSongHeroScene";
import { TopSongsListScene } from "./scenes/TopSongsListScene";
import { WildcardScene } from "./scenes/WildcardScene";
import { OutroSummaryScene } from "./scenes/OutroSummaryScene";

const SCENE_MAP: Record<string, React.FC<SceneCommonProps>> = {
  intro: IntroScene,
  scale: ScaleScene,
  rhythm: RhythmScene,
  genres: GenresScene,
  artists: TopArtistsScene,
  top_song: TopSongHeroScene,
  top_songs: TopSongsListScene,
  wildcard: WildcardScene,
  outro: OutroSummaryScene,
};

export const WrappedVideo: React.FC<WrappedProps> = (props) => {
  const globalFrame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const isLandscape = width > height;
  const theme = getTheme(props.themeId);
  const copy = getCopy(props.language);

  const { placements, totalFrames } = computeTimeline(props.scenes);
  const resolvedCues = resolveAudioCues(props.audioCues, props.scenes);

  // Active scene index at current global frame for HUD contrast & progress bar
  let activeSceneIdx = 0;
  for (let i = 0; i < placements.length; i++) {
    if (globalFrame >= placements[i].from) activeSceneIdx = i;
  }
  const activeChapter = getChapter(theme, props.palette, activeSceneIdx, props.seed);

  let currentCue = resolvedCues[0] || null;
  for (const item of resolvedCues) {
    if (globalFrame >= item.from && globalFrame < item.from + item.durationInFrames) {
      currentCue = item;
    }
  }
  const activeAudioSrc = currentCue?.cue.src || null;
  const activeAudioFrame = currentCue
    ? Math.max(0, globalFrame - currentCue.from + Math.round((currentCue.cue.trimBeforeSec || 0) * fps))
    : globalFrame;

  return (
    <AbsoluteFill style={{ backgroundColor: activeChapter.bg }}>
      {/* Multi-track library soundtrack layer */}
      <Soundtrack resolvedCues={resolvedCues} totalFrames={totalFrames} />

      {/* Dynamic scene choreography with bold chromatic chapters */}
      <TransitionSeries>
        {placements.map((placement, idx) => {
          const { spec } = placement;
          const Comp = SCENE_MAP[spec.kind];
          if (!Comp) return null;

          const isLast = idx === placements.length - 1;
          const chapter = getChapter(theme, props.palette, idx, props.seed);
          const commonProps: SceneCommonProps = {
            data: props,
            theme,
            chapter,
            copy,
            sceneIndex: idx,
            activeAudioSrc,
            activeAudioFrame,
          };

          let transitionEl: React.ReactNode = null;
          if (!isLast && spec.transitionFrames > 0) {
            if (spec.transition === "light-leak") {
              transitionEl = (
                <TransitionSeries.Overlay durationInFrames={spec.transitionFrames}>
                  <LightLeak
                    seed={props.seed + idx}
                    hueShift={props.palette.lightLeakHue}
                  />
                </TransitionSeries.Overlay>
              );
            } else if (spec.transition === "diagonal-left" || spec.transition === "diagonal-right") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={diagonalCurtain(spec.transition === "diagonal-left" ? "left" : "right")}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            } else if (spec.transition === "iris") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={irisReveal(idx % 2 === 0 ? 50 : 65, idx % 2 === 0 ? 48 : 35)}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            } else if (spec.transition === "zoom-punch") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={kineticZoom()}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            } else if (spec.transition === "shutter-v" || spec.transition === "shutter-h") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={splitShutter(spec.transition === "shutter-v" ? "vertical" : "horizontal")}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            } else if (spec.transition === "slide-left") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={slide({ direction: "from-right" })}
                  timing={springTiming({
                    config: { damping: 200 },
                    durationInFrames: spec.transitionFrames,
                  })}
                />
              );
            } else if (spec.transition === "slide-up") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={slide({ direction: "from-bottom" })}
                  timing={springTiming({
                    config: { damping: 200 },
                    durationInFrames: spec.transitionFrames,
                  })}
                />
              );
            } else if (spec.transition === "wipe") {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={wipe({ direction: "from-left" })}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            } else {
              transitionEl = (
                <TransitionSeries.Transition
                  presentation={fade()}
                  timing={linearTiming({ durationInFrames: spec.transitionFrames })}
                />
              );
            }
          }

          return (
            <React.Fragment key={spec.id}>
              <TransitionSeries.Sequence durationInFrames={spec.durationInFrames}>
                <Comp {...commonProps} />
              </TransitionSeries.Sequence>
              {transitionEl}
            </React.Fragment>
          );
        })}
      </TransitionSeries>

      {/* Stories-style minimal top progress indicator */}
      <div
        style={{
          position: "absolute",
          top: 22,
          left: 36,
          right: 36,
          display: "flex",
          gap: 8,
          zIndex: 60,
          pointerEvents: "none",
        }}
      >
        {placements.map((p) => {
          const progress = Math.max(
            0,
            Math.min(1, (globalFrame - p.from) / Math.max(1, p.spec.durationInFrames)),
          );
          return (
            <div
              key={p.spec.id}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 999,
                backgroundColor: `${activeChapter.ink}33`,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${(progress * 100).toFixed(1)}%`,
                  height: "100%",
                  backgroundColor: activeChapter.ink,
                  borderRadius: 999,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Sleek compact floating "Now Playing" badge */}
      <NowPlayingHud
        resolvedCues={resolvedCues}
        chapter={activeChapter}
        theme={theme}
        isLandscape={isLandscape}
      />
    </AbsoluteFill>
  );
};
