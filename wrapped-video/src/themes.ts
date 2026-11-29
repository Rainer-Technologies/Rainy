import { loadFont as loadInterTight } from "@remotion/google-fonts/InterTight";
import { loadFont as loadPlusJakartaSans } from "@remotion/google-fonts/PlusJakartaSans";
import { loadFont as loadDmSans } from "@remotion/google-fonts/DMSans";
import { loadFont as loadInstrumentSerif } from "@remotion/google-fonts/InstrumentSerif";
import { Palette, ThemeId } from "./types";

const interTight = loadInterTight("normal", {
  weights: ["500", "700", "800", "900"],
  subsets: ["latin", "latin-ext"],
});
const jakarta = loadPlusJakartaSans("normal", {
  weights: ["500", "600", "700", "800"],
  subsets: ["latin", "latin-ext"],
});
const dmSans = loadDmSans("normal", {
  weights: ["500", "700", "900"],
  subsets: ["latin", "latin-ext"],
});
const instrumentSerif = loadInstrumentSerif("normal", {
  weights: ["400"],
  subsets: ["latin", "latin-ext"],
});
loadInstrumentSerif("italic", {
  weights: ["400"],
  subsets: ["latin", "latin-ext"],
});

export const EDITORIAL_SERIF_FONT = instrumentSerif.fontFamily;
export const DISPLAY_GROTESK_FONT = interTight.fontFamily;
export const CLEAN_SANS_FONT = jakarta.fontFamily;

export interface ChapterColors {
  bg: string;
  ink: string;
  inkMuted: string;
  accent: string;
  onAccent: string;
  hairline: string;
}

export interface ThemeSpec {
  id: ThemeId;
  displayFont: string;
  bodyFont: string;
  labelFont: string;
  displayWeight: number;
  displayCase: "uppercase" | "none";
  displayLetterSpacing: string;
  radius: number;
  chapters: ChapterColors[];
  genreBands: Array<{ bg: string; ink: string }>;
  useCoverWash: boolean;
}

export const THEMES: Record<ThemeId, ThemeSpec> = {
  // Pulse Vivid: Spotify Wrapped high-energy chromatic color chapters
  kinetic: {
    id: "kinetic",
    displayFont: interTight.fontFamily,
    bodyFont: jakarta.fontFamily,
    labelFont: jakarta.fontFamily,
    displayWeight: 900,
    displayCase: "none",
    displayLetterSpacing: "-0.045em",
    radius: 18,
    useCoverWash: false,
    chapters: [
      { bg: "#12131A", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.72)", accent: "#C8FF2E", onAccent: "#0D1206", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#1D4ED8", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#D9F99D", onAccent: "#0D1206", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#0E0F19", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.70)", accent: "#FF4D2E", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.18)" },
      { bg: "#FF3B1D", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.82)", accent: "#FFF4CC", onAccent: "#18100C", hairline: "rgba(255,255,255,0.28)" },
      { bg: "#F5F0E6", ink: "#111116", inkMuted: "rgba(17,17,22,0.64)", accent: "#1D4ED8", onAccent: "#FFFFFF", hairline: "rgba(17,17,22,0.16)" },
      { bg: "#111118", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.74)", accent: "#FF4D8D", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#5B21B6", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#FDE047", onAccent: "#15120A", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#0F172A", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.74)", accent: "#38BDF8", onAccent: "#07121E", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#111218", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.72)", accent: "#C8FF2E", onAccent: "#0D1206", hairline: "rgba(255,255,255,0.18)" },
    ],
    genreBands: [
      { bg: "#FF3B1D", ink: "#FFFFFF" },
      { bg: "#1D4ED8", ink: "#FFFFFF" },
      { bg: "#C8FF2E", ink: "#0E1207" },
      { bg: "#9333EA", ink: "#FFFFFF" },
      { bg: "#F5F0E6", ink: "#111116" },
    ],
  },

  // Editorial Magazine: Apple Music Replay x fashion editorial spreads
  vinyl: {
    id: "vinyl",
    displayFont: instrumentSerif.fontFamily,
    bodyFont: jakarta.fontFamily,
    labelFont: jakarta.fontFamily,
    displayWeight: 400,
    displayCase: "none",
    displayLetterSpacing: "-0.025em",
    radius: 22,
    useCoverWash: true,
    chapters: [
      { bg: "#16110E", ink: "#FBF7F0", inkMuted: "rgba(251,247,240,0.72)", accent: "#F59E0B", onAccent: "#16110E", hairline: "rgba(251,247,240,0.22)" },
      { bg: "#F6EFE6", ink: "#181310", inkMuted: "rgba(24,19,16,0.62)", accent: "#C2410C", onAccent: "#FFFFFF", hairline: "rgba(24,19,16,0.16)" },
      { bg: "#1E1420", ink: "#FAF5F0", inkMuted: "rgba(250,245,240,0.72)", accent: "#FB7185", onAccent: "#180A10", hairline: "rgba(250,245,240,0.2)" },
      { bg: "#9A3412", ink: "#FFFBF5", inkMuted: "rgba(255,251,245,0.78)", accent: "#FDE68A", onAccent: "#1A120A", hairline: "rgba(255,251,245,0.24)" },
      { bg: "#141110", ink: "#FAF6F0", inkMuted: "rgba(250,246,240,0.72)", accent: "#FBBF24", onAccent: "#141110", hairline: "rgba(250,246,240,0.2)" },
      { bg: "#120F14", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.75)", accent: "#F472B6", onAccent: "#140A10", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#F3EAE0", ink: "#17120F", inkMuted: "rgba(23,18,15,0.62)", accent: "#9A3412", onAccent: "#FFFFFF", hairline: "rgba(23,18,15,0.16)" },
      { bg: "#1C1412", ink: "#FFF8F0", inkMuted: "rgba(255,248,240,0.74)", accent: "#FB923C", onAccent: "#18100C", hairline: "rgba(255,248,240,0.22)" },
      { bg: "#171210", ink: "#FBF7F0", inkMuted: "rgba(251,247,240,0.72)", accent: "#F59E0B", onAccent: "#16110E", hairline: "rgba(251,247,240,0.2)" },
    ],
    genreBands: [
      { bg: "#C2410C", ink: "#FFFBF5" },
      { bg: "#1E1B4B", ink: "#FFFFFF" },
      { bg: "#F59E0B", ink: "#16110E" },
      { bg: "#BE185D", ink: "#FFFFFF" },
      { bg: "#F6EFE6", ink: "#181310" },
    ],
  },

  // Chromatic Pop: High-saturation poster color-blocking
  zine: {
    id: "zine",
    displayFont: dmSans.fontFamily,
    bodyFont: dmSans.fontFamily,
    labelFont: dmSans.fontFamily,
    displayWeight: 900,
    displayCase: "none",
    displayLetterSpacing: "-0.04em",
    radius: 14,
    useCoverWash: false,
    chapters: [
      { bg: "#FFCC00", ink: "#111111", inkMuted: "rgba(17,17,17,0.68)", accent: "#111111", onAccent: "#FFCC00", hairline: "rgba(17,17,17,0.18)" },
      { bg: "#FF3D5A", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.82)", accent: "#FFF099", onAccent: "#18120B", hairline: "rgba(255,255,255,0.26)" },
      { bg: "#0F172A", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.74)", accent: "#34D399", onAccent: "#051910", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#2563EB", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.8)", accent: "#FFCC00", onAccent: "#111111", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#FAF8F3", ink: "#111111", inkMuted: "rgba(17,17,17,0.62)", accent: "#FF3D5A", onAccent: "#FFFFFF", hairline: "rgba(17,17,17,0.16)" },
      { bg: "#101016", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#FFCC00", onAccent: "#111111", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#059669", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.82)", accent: "#FEF08A", onAccent: "#0B160E", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#7C3AED", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.8)", accent: "#FDE047", onAccent: "#141008", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#FFCC00", ink: "#111111", inkMuted: "rgba(17,17,17,0.68)", accent: "#FF3D5A", onAccent: "#FFFFFF", hairline: "rgba(17,17,17,0.18)" },
    ],
    genreBands: [
      { bg: "#FF3D5A", ink: "#FFFFFF" },
      { bg: "#FFCC00", ink: "#111111" },
      { bg: "#2563EB", ink: "#FFFFFF" },
      { bg: "#059669", ink: "#FFFFFF" },
      { bg: "#7C3AED", ink: "#FFFFFF" },
    ],
  },

  // Aura Glow: Full-bleed saturated album art washes & vivid gradients
  glass: {
    id: "glass",
    displayFont: plusJakartaDisplay(),
    bodyFont: jakarta.fontFamily,
    labelFont: jakarta.fontFamily,
    displayWeight: 800,
    displayCase: "none",
    displayLetterSpacing: "-0.04em",
    radius: 24,
    useCoverWash: true,
    chapters: [
      { bg: "#101024", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#60A5FA", onAccent: "#09101E", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#1E1138", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#F472B6", onAccent: "#180A14", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#09212E", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.76)", accent: "#2DD4BF", onAccent: "#061816", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#2B1028", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#FB923C", onAccent: "#1B0E06", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#111827", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.76)", accent: "#A78BFA", onAccent: "#110B20", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#160F24", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.8)", accent: "#38BDF8", onAccent: "#081420", hairline: "rgba(255,255,255,0.24)" },
      { bg: "#0C1E26", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#34D399", onAccent: "#071810", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#23122B", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#FBBF24", onAccent: "#1A1208", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#101228", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.78)", accent: "#60A5FA", onAccent: "#09101E", hairline: "rgba(255,255,255,0.22)" },
    ],
    genreBands: [
      { bg: "#3B82F6", ink: "#FFFFFF" },
      { bg: "#EC4899", ink: "#FFFFFF" },
      { bg: "#14B8A6", ink: "#041614" },
      { bg: "#F59E0B", ink: "#161108" },
      { bg: "#8B5CF6", ink: "#FFFFFF" },
    ],
  },

  // Noir Cinema: Gallery monochrome alternating with electric artwork accent
  tape: {
    id: "tape",
    displayFont: interTight.fontFamily,
    bodyFont: dmSans.fontFamily,
    labelFont: dmSans.fontFamily,
    displayWeight: 900,
    displayCase: "uppercase",
    displayLetterSpacing: "-0.04em",
    radius: 12,
    useCoverWash: true,
    chapters: [
      { bg: "#0A0A0C", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.68)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#F6F5F1", ink: "#0B0B0D", inkMuted: "rgba(11,11,13,0.6)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(11,11,13,0.16)" },
      { bg: "#0A0A0C", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.68)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#E11D48", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.8)", accent: "#FFFFFF", onAccent: "#0A0A0C", hairline: "rgba(255,255,255,0.26)" },
      { bg: "#0A0A0C", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.7)", accent: "#F59E0B", onAccent: "#0A0A0C", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#09090B", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.76)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.22)" },
      { bg: "#F4F3EF", ink: "#0B0B0D", inkMuted: "rgba(11,11,13,0.62)", accent: "#E11D48", onAccent: "#FFFFFF", hairline: "rgba(11,11,13,0.16)" },
      { bg: "#0A0A0C", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.7)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.2)" },
      { bg: "#0A0A0C", ink: "#FFFFFF", inkMuted: "rgba(255,255,255,0.72)", accent: "#FF3B30", onAccent: "#FFFFFF", hairline: "rgba(255,255,255,0.2)" },
    ],
    genreBands: [
      { bg: "#FF3B30", ink: "#FFFFFF" },
      { bg: "#141418", ink: "#FFFFFF" },
      { bg: "#F4F3EF", ink: "#0B0B0D" },
      { bg: "#E11D48", ink: "#FFFFFF" },
      { bg: "#27272A", ink: "#FFFFFF" },
    ],
  },
};

function plusJakartaDisplay() {
  return jakarta.fontFamily;
}

export function getTheme(id: ThemeId): ThemeSpec {
  return THEMES[id] || THEMES.kinetic;
}

export function getChapter(
  theme: ThemeSpec,
  palette: Palette,
  sceneIndex: number,
  seed: number,
): ChapterColors {
  const base = theme.chapters[(sceneIndex + (seed % 3)) % theme.chapters.length];
  // On Aura Glow ("glass"), inject the song's artwork-extracted accent into key scenes
  if (theme.id === "glass" && (sceneIndex === 0 || sceneIndex === 5 || sceneIndex === 8)) {
    return {
      ...base,
      accent: palette.accent,
      onAccent: palette.onAccent,
    };
  }
  return base;
}
