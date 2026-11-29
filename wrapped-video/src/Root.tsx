import React from "react";
import { CalculateMetadataFunction, Composition } from "remotion";
import { WrappedVideo } from "./WrappedVideo";
import {
  FPS,
  WrappedProps,
  WrappedPropsSchema,
  computeTimeline,
} from "./types";

const DEFAULT_PROPS: WrappedProps = {
  username: "ferripro",
  periodType: "month",
  periodLabel: "Noviembre 2026",
  periodShort: "NOV 2026",
  year: 2026,
  month: 11,
  language: "es",
  aspect: "vertical",
  themeId: "kinetic",
  seed: 42,
  palette: {
    bg: "#090b10",
    bgAlt: "#121622",
    surface: "rgba(22, 26, 38, 0.88)",
    accent: "#4f8df7",
    accentSoft: "#8ab4ff",
    secondary: "#a855f7",
    text: "#ffffff",
    textMuted: "#a4adc0",
    onAccent: "#080b12",
    lightLeakHue: 215,
  },
  overview: {
    totalPlays: 248,
    uniqueSongs: 64,
    totalSeconds: 47040,
    activeDays: 25,
    avgPerActiveDaySec: 1882,
    varietyPct: 26,
    longestStreakInPeriod: 16,
  },
  clock: {
    hours: [4, 2, 1, 0, 0, 0, 2, 5, 11, 9, 6, 7, 8, 9, 13, 15, 14, 18, 22, 27, 31, 35, 39, 19],
    weekdays: [18, 16, 22, 20, 28, 36, 44],
    peakHour: 22,
    peakWeekdayIndex: 6,
    chronotypeKey: "night_owl",
  },
  topGenres: [
    { name: "Latin", playCount: 118, sharePct: 52 },
    { name: "Hip Hop", playCount: 82, sharePct: 36 },
    { name: "Pop", playCount: 16, sharePct: 7 },
    { name: "Electronic", playCount: 11, sharePct: 5 },
  ],
  topArtists: [
    { name: "Lucho RK", playCount: 94, songCount: 11, coverUrl: null },
    { name: "Quevedo", playCount: 38, songCount: 4, coverUrl: null },
    { name: "Clarent", playCount: 31, songCount: 2, coverUrl: null },
    { name: "Anuel AA", playCount: 24, songCount: 5, coverUrl: null },
    { name: "La Pantera", playCount: 19, songCount: 2, coverUrl: null },
  ],
  topSongs: [
    { id: 1, title: "Jukiar", artist: "Clarent, Quevedo", album: "NO PASA NADA", playCount: 28, seconds: 5400, coverUrl: null },
    { id: 2, title: "RETRICA", artist: "Lucho RK", album: "SORDO DE UN PIE", playCount: 22, seconds: 4200, coverUrl: null },
    { id: 3, title: "SUMISA", artist: "Lucho RK", album: "SORDO DE UN PIE", playCount: 19, seconds: 3700, coverUrl: null },
    { id: 4, title: "CONTIGO", artist: "Lucho RK", album: "SORDO DE UN PIE", playCount: 17, seconds: 3300, coverUrl: null },
    { id: 5, title: "TOO", artist: "La Pantera", album: "TOO", playCount: 14, seconds: 2600, coverUrl: null },
  ],
  topAlbums: [
    { name: "SORDO DE UN PIE", artist: "Lucho RK", playCount: 88, coverUrl: null },
  ],
  wildcard: {
    kind: "top_album",
    album: { name: "SORDO DE UN PIE", artist: "Lucho RK", playCount: 88, coverUrl: null },
  },
  archetype: {
    key: "night_voyager",
    statLine: "Peak 22:00 · 16d streak",
  },
  scenes: [
    { id: "intro", kind: "intro", durationInFrames: 120, transition: "slide-up", transitionFrames: 18 },
    { id: "scale", kind: "scale", durationInFrames: 165, transition: "wipe", transitionFrames: 18 },
    { id: "rhythm", kind: "rhythm", durationInFrames: 165, transition: "light-leak", transitionFrames: 26 },
    { id: "genres", kind: "genres", durationInFrames: 155, transition: "slide-left", transitionFrames: 18 },
    { id: "artists", kind: "artists", durationInFrames: 180, transition: "fade", transitionFrames: 18 },
    { id: "top_song", kind: "top_song", durationInFrames: 210, transition: "slide-up", transitionFrames: 18 },
    { id: "top_songs", kind: "top_songs", durationInFrames: 185, transition: "wipe", transitionFrames: 18 },
    { id: "wildcard", kind: "wildcard", durationInFrames: 165, transition: "light-leak", transitionFrames: 26 },
    { id: "outro", kind: "outro", durationInFrames: 195, transition: "fade", transitionFrames: 0 },
  ],
  audioCues: [],
};

const calculateMetadata: CalculateMetadataFunction<WrappedProps> = async ({ props }) => {
  const { totalFrames } = computeTimeline(props.scenes);
  const isLandscape = props.aspect === "landscape";
  return {
    durationInFrames: totalFrames,
    fps: FPS,
    width: isLandscape ? 1920 : 1080,
    height: isLandscape ? 1080 : 1920,
    defaultOutName: `rainy-wrapped-${props.year}${props.month ? `-${String(props.month).padStart(2, "0")}` : ""}`,
  };
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="RainyWrapped"
      component={WrappedVideo}
      schema={WrappedPropsSchema}
      durationInFrames={computeTimeline(DEFAULT_PROPS.scenes).totalFrames}
      fps={FPS}
      width={1080}
      height={1920}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={calculateMetadata}
    />
  );
};
