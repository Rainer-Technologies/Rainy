import { z } from "zod";

export const ThemeIdSchema = z.enum([
  "kinetic",
  "vinyl",
  "zine",
  "glass",
  "tape",
]);

export type ThemeId = z.infer<typeof ThemeIdSchema>;

export const AspectSchema = z.enum(["vertical", "landscape"]);
export type Aspect = z.infer<typeof AspectSchema>;

export const LanguageSchema = z.enum(["en", "es", "ca", "pl"]);
export type Language = z.infer<typeof LanguageSchema>;

export const PaletteSchema = z.object({
  bg: z.string(),
  bgAlt: z.string(),
  surface: z.string(),
  accent: z.string(),
  accentSoft: z.string(),
  secondary: z.string(),
  text: z.string(),
  textMuted: z.string(),
  onAccent: z.string(),
  lightLeakHue: z.number(),
});

export type Palette = z.infer<typeof PaletteSchema>;

export const SongItemSchema = z.object({
  id: z.number(),
  title: z.string(),
  artist: z.string(),
  album: z.string().optional().default(""),
  playCount: z.number(),
  seconds: z.number(),
  coverUrl: z.string().nullable().optional(),
});

export type SongItem = z.infer<typeof SongItemSchema>;

export const ArtistItemSchema = z.object({
  name: z.string(),
  playCount: z.number(),
  songCount: z.number(),
  coverUrl: z.string().nullable().optional(),
});

export type ArtistItem = z.infer<typeof ArtistItemSchema>;

export const GenreItemSchema = z.object({
  name: z.string(),
  playCount: z.number(),
  sharePct: z.number(),
});

export type GenreItem = z.infer<typeof GenreItemSchema>;

export const AlbumItemSchema = z.object({
  name: z.string(),
  artist: z.string(),
  playCount: z.number(),
  coverUrl: z.string().nullable().optional(),
});

export type AlbumItem = z.infer<typeof AlbumItemSchema>;

export const AudioCueSchema = z.object({
  id: z.string(),
  src: z.string(),
  title: z.string(),
  artist: z.string(),
  sceneIds: z.array(z.string()),
  trimBeforeSec: z.number().optional().default(0),
});

export type AudioCue = z.infer<typeof AudioCueSchema>;

export const SceneKindSchema = z.enum([
  "intro",
  "scale",
  "rhythm",
  "genres",
  "artists",
  "top_song",
  "top_songs",
  "wildcard",
  "outro",
]);

export type SceneKind = z.infer<typeof SceneKindSchema>;

export const SceneSpecSchema = z.object({
  id: z.string(),
  kind: SceneKindSchema,
  durationInFrames: z.number().int().positive(),
  transition: z.enum([
    "slide-left",
    "slide-up",
    "wipe",
    "fade",
    "light-leak",
    "diagonal-left",
    "diagonal-right",
    "iris",
    "zoom-punch",
    "shutter-v",
    "shutter-h",
  ]),
  transitionFrames: z.number().int().nonnegative(),
});

export type SceneSpec = z.infer<typeof SceneSpecSchema>;

export const WildcardSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("top_album"),
    album: AlbumItemSchema,
  }),
  z.object({
    kind: z.literal("peak_day"),
    dateLabel: z.string(),
    seconds: z.number(),
    plays: z.number(),
    topTrackTitle: z.string().optional().default(""),
    coverUrl: z.string().nullable().optional(),
  }),
  z.object({
    kind: z.literal("streak"),
    longestInPeriod: z.number(),
    activeDays: z.number(),
    totalDays: z.number(),
  }),
]);

export type WildcardData = z.infer<typeof WildcardSchema>;

export const OutroStyleIdSchema = z.enum([
  "obsidian_replay",
  "velvet_spotlight",
  "cover_flow_noir",
  "monolith_dark",
]);
export type OutroStyleId = z.infer<typeof OutroStyleIdSchema>;

export const WrappedPropsSchema = z.object({
  username: z.string(),
  periodType: z.enum(["month", "year"]),
  periodLabel: z.string(),
  periodShort: z.string(),
  year: z.number(),
  month: z.number().nullable().optional(),
  language: LanguageSchema,
  aspect: AspectSchema,
  themeId: ThemeIdSchema,
  outroStyle: OutroStyleIdSchema.optional(),
  seed: z.number().int(),
  palette: PaletteSchema,
  overview: z.object({
    totalPlays: z.number(),
    uniqueSongs: z.number(),
    totalSeconds: z.number(),
    activeDays: z.number(),
    avgPerActiveDaySec: z.number(),
    varietyPct: z.number(),
    longestStreakInPeriod: z.number(),
  }),
  clock: z.object({
    hours: z.array(z.number()),
    weekdays: z.array(z.number()),
    peakHour: z.number(),
    peakWeekdayIndex: z.number(),
    chronotypeKey: z.enum(["early_bird", "day_drifter", "golden_hour", "night_owl", "after_hours"]),
  }),
  topGenres: z.array(GenreItemSchema),
  topArtists: z.array(ArtistItemSchema),
  topSongs: z.array(SongItemSchema),
  topAlbums: z.array(AlbumItemSchema),
  wildcard: WildcardSchema.nullable().optional(),
  archetype: z.object({
    key: z.enum(["devoted_looper", "sonic_explorer", "streak_machine", "night_voyager", "album_purist", "rhythm_keeper"]),
    statLine: z.string(),
  }),
  scenes: z.array(SceneSpecSchema),
  audioCues: z.array(AudioCueSchema),
});

export type WrappedProps = z.infer<typeof WrappedPropsSchema>;

export const FPS = 30;

export function computeTimeline(scenes: SceneSpec[]) {
  const placements: Array<{
    spec: SceneSpec;
    from: number;
    end: number;
  }> = [];

  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const spec = scenes[i];
    const from = cursor;
    const end = from + spec.durationInFrames;
    placements.push({ spec, from, end });
    // Overlays ("light-leak") do not shorten the timeline; transitions overlap.
    const isOverlay = spec.transition === "light-leak";
    const overlap = i < scenes.length - 1 && !isOverlay ? spec.transitionFrames : 0;
    cursor = end - overlap;
  }

  return {
    placements,
    totalFrames: Math.max(90, cursor),
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s < 60) return `${s}s`;
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}
