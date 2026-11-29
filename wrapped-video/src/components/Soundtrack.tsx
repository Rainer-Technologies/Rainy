import React from "react";
import { Audio } from "@remotion/media";
import { interpolate, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import { AudioCue, SceneSpec, computeTimeline } from "../types";
import { ChapterColors, ThemeSpec } from "../themes";

export interface ResolvedAudioCue {
  cue: AudioCue;
  from: number;
  durationInFrames: number;
}

export function resolveAudioCues(
  audioCues: AudioCue[],
  scenes: SceneSpec[],
): ResolvedAudioCue[] {
  const { placements, totalFrames } = computeTimeline(scenes);
  const byId = new Map(placements.map((p) => [p.spec.id, p]));
  const resolved: ResolvedAudioCue[] = [];

  for (let i = 0; i < audioCues.length; i++) {
    const cue = audioCues[i];
    const matched = cue.sceneIds
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    if (!matched.length) continue;

    const firstFrom = Math.min(...matched.map((m) => m.from));
    const lastEnd = Math.max(...matched.map((m) => m.end));

    const crossfadePad = i < audioCues.length - 1 ? 14 : 0;
    const endFrame = Math.min(totalFrames, lastEnd + crossfadePad);
    const dur = Math.max(30, endFrame - firstFrom);

    resolved.push({
      cue,
      from: firstFrom,
      durationInFrames: dur,
    });
  }

  return resolved;
}

interface SoundtrackProps {
  resolvedCues: ResolvedAudioCue[];
  totalFrames: number;
}

export const Soundtrack: React.FC<SoundtrackProps> = ({ resolvedCues }) => {
  const { fps } = useVideoConfig();

  return (
    <>
      {resolvedCues.map((item, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === resolvedCues.length - 1;
        const fadeIn = isFirst ? Math.round(0.6 * fps) : Math.round(0.75 * fps);
        const fadeOut = isLast ? Math.round(1.6 * fps) : Math.round(0.85 * fps);
        const trimBefore = Math.round((item.cue.trimBeforeSec || 0) * fps);

        return (
          <Sequence
            key={`${item.cue.id}-${idx}`}
            from={item.from}
            durationInFrames={item.durationInFrames}
          >
            <Audio
              src={item.cue.src}
              trimBefore={trimBefore}
              volume={(f) => {
                const inGain = interpolate(f, [0, fadeIn], [0, 0.92], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                });
                const outStart = Math.max(fadeIn + 1, item.durationInFrames - fadeOut);
                const outGain = interpolate(
                  f,
                  [outStart, item.durationInFrames],
                  [0.92, 0],
                  {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  },
                );
                return Math.min(inGain, outGain);
              }}
            />
          </Sequence>
        );
      })}
    </>
  );
};

interface NowPlayingHudProps {
  resolvedCues: ResolvedAudioCue[];
  chapter: ChapterColors;
  theme: ThemeSpec;
  isLandscape: boolean;
}

/** Compact floating music tag — minimal, sleek, zero dashboard clutter. */
export const NowPlayingHud: React.FC<NowPlayingHudProps> = ({
  resolvedCues,
  chapter,
  theme,
  isLandscape,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  let active: ResolvedAudioCue | null = null;
  for (const item of resolvedCues) {
    if (frame >= item.from && frame < item.from + item.durationInFrames) {
      active = item;
    }
  }
  if (!active) return null;

  const localF = frame - active.from;
  const appear = interpolate(localF, [0, 14], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const endFade = interpolate(
    frame,
    [durationInFrames - 22, durationInFrames - 6],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const opacity = Math.min(appear, endFade);
  const translateY = interpolate(appear, [0, 1], [12, 0]);
  const isLight = chapter.ink.startsWith("#1") || chapter.ink.startsWith("#0");

  return (
    <div
      style={{
        position: "absolute",
        bottom: isLandscape ? 32 : 48,
        left: isLandscape ? 54 : 52,
        maxWidth: isLandscape ? 560 : 960,
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 20px",
        borderRadius: 999,
        backgroundColor: isLight ? "rgba(15, 15, 20, 0.88)" : "rgba(0, 0, 0, 0.46)",
        opacity,
        transform: `translateY(${translateY}px)`,
        zIndex: 50,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 3,
          height: 16,
          flexShrink: 0,
        }}
      >
        {[0, 1, 2].map((b) => {
          const h = 30 + Math.abs(Math.sin(frame * 0.28 + b * 1.5)) * 70;
          return (
            <span
              key={b}
              style={{
                width: 3.5,
                height: `${Math.round(h)}%`,
                borderRadius: 2,
                backgroundColor: isLight ? "#FFFFFF" : chapter.accent,
              }}
            />
          );
        })}
      </div>

      <span
        style={{
          fontFamily: theme.bodyFont,
          fontSize: 18,
          fontWeight: 700,
          color: "#FFFFFF",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {active.cue.title}
      </span>
      <span
        style={{
          fontFamily: theme.bodyFont,
          fontSize: 16,
          fontWeight: 500,
          color: "rgba(255,255,255,0.7)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {active.cue.artist}
      </span>
    </div>
  );
};
