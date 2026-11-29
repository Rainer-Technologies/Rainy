import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SceneCommonProps } from "./IntroScene";
import { countUp, revealSpring } from "../utils/motion";
import { OutroStyleId } from "../types";
import { CLEAN_SANS_FONT, DISPLAY_GROTESK_FONT } from "../themes";

export const OUTRO_STYLE_IDS: OutroStyleId[] = [
  "obsidian_replay",
  "velvet_spotlight",
  "cover_flow_noir",
  "monolith_dark",
];

export interface OutroComputed {
  frame: number;
  fps: number;
  width: number;
  height: number;
  isLandscape: boolean;
  persona: { title: string; subtitle: string };
  shownMinutes: number;
  topGenreName: string | null;
  artists5: SceneCommonProps["data"]["topArtists"];
  songs5: SceneCommonProps["data"]["topSongs"];
  heroCover?: string;
  leadArtistCover?: string;
  allCovers: string[];
}

export function useOutroComputed(props: SceneCommonProps): OutroComputed {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const { overview, topArtists, topSongs, topGenres, archetype } = props.data;
  const persona = props.copy.archetypes[archetype.key] || props.copy.archetypes.rhythm_keeper;
  const totalMinutes = Math.max(1, Math.round(overview.totalSeconds / 60));
  const shownMinutes = countUp(frame, 14, 34, totalMinutes);
  const topGenreName = topGenres[0]?.name || null;

  const uniqueCovers = Array.from(
    new Set(
      [
        ...topSongs.map((s) => s.coverUrl),
        ...topArtists.map((a) => a.coverUrl),
        ...props.data.topAlbums.map((al) => al.coverUrl),
      ].filter((u): u is string => Boolean(u)),
    ),
  );

  return {
    frame,
    fps,
    width,
    height,
    isLandscape,
    persona,
    shownMinutes,
    topGenreName,
    artists5: topArtists.slice(0, 5),
    songs5: topSongs.slice(0, 5),
    heroCover: uniqueCovers[0],
    leadArtistCover: topArtists[0]?.coverUrl || uniqueCovers[0],
    allCovers: uniqueCovers,
  };
}

/* ============================================================================
 * 1. OBSIDIAN REPLAY ("obsidian_replay")
 * Apple Music Replay dark minimalism: true pitch black, subtle album halo,
 * asymmetric #1 cover + giant minutes header, serene Top 5 Songs list,
 * and calm 5-artist portrait strip at bottom.
 * ============================================================================ */
export const ObsidianReplayOutro: React.FC<SceneCommonProps & { c: OutroComputed }> = ({
  data,
  copy,
  c,
}) => {
  const { frame, fps, isLandscape, persona, shownMinutes, topGenreName, artists5, songs5, heroCover } = c;
  const p0 = revealSpring(frame, fps, 4, 15);
  const p1 = revealSpring(frame, fps, 12, 15);
  const p2 = revealSpring(frame, fps, 22, 15);

  const ink = "#FFFFFF";
  const silver = "rgba(255,255,255,0.52)";
  const dim = "rgba(255,255,255,0.34)";
  const line = "rgba(255,255,255,0.11)";

  return (
    <AbsoluteFill style={{ backgroundColor: "#000000", color: ink, overflow: "hidden" }}>
      {/* Soft, restrained album-extracted glow radiating ONLY behind the hero cover */}
      {heroCover && (
        <div
          style={{
            position: "absolute",
            top: isLandscape ? -60 : 40,
            left: isLandscape ? -80 : -60,
            width: isLandscape ? 720 : 680,
            height: isLandscape ? 720 : 680,
            opacity: 0.34,
            pointerEvents: "none",
          }}
        >
          <Img
            src={heroCover}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              borderRadius: "50%",
              filter: "blur(120px) saturate(2.1)",
            }}
          />
        </div>
      )}

      <AbsoluteFill
        style={{
          padding: isLandscape ? "56px 92px 114px" : "86px 68px 148px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: isLandscape ? 28 : 42,
        }}
      >
        {/* Quiet Top Bar */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontFamily: CLEAN_SANS_FONT,
            fontSize: 19,
            fontWeight: 600,
            color: silver,
            opacity: p0,
          }}
        >
          <span>
            <strong style={{ color: ink, fontWeight: 800 }}>Rainy</strong> Wrapped · {data.periodLabel}
          </span>
          <span>@{data.username}</span>
        </div>

        {/* Hero Asymmetric Pair: Left Crisp #1 Cover | Right Monumental Minutes + Persona + Genre */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: isLandscape ? 56 : 44,
            opacity: p0,
            transform: `translateY(${interpolate(p0, [0, 1], [22, 0])}px)`,
          }}
        >
          {heroCover && (
            <div
              style={{
                width: isLandscape ? 250 : 376,
                height: isLandscape ? 250 : 376,
                borderRadius: 24,
                overflow: "hidden",
                flexShrink: 0,
                boxShadow: "0 32px 90px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.14)",
              }}
            >
              <Img src={heroCover} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          )}

          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <div
                style={{
                  fontFamily: DISPLAY_GROTESK_FONT,
                  fontWeight: 900,
                  fontSize: isLandscape ? 116 : 156,
                  lineHeight: 0.84,
                  letterSpacing: "-0.055em",
                  fontVariantNumeric: "tabular-nums",
                  color: ink,
                }}
              >
                {shownMinutes.toLocaleString(data.language)}
              </div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 24, fontWeight: 600, color: silver, marginTop: 8 }}>
                {copy.outroMinutesFull}
              </div>
            </div>

            <div style={{ borderTop: `1px solid ${line}`, paddingTop: 16 }}>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 36 : 42, lineHeight: 1.0, letterSpacing: "-0.03em", color: ink }}>
                {persona.title}
              </div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 21, fontWeight: 500, color: silver, marginTop: 6 }}>
                {topGenreName ? `${topGenreName} · ` : ""}{data.overview.totalPlays} {copy.playsLabel.toLowerCase()}
              </div>
            </div>
          </div>
        </div>

        {/* Middle: Serene, Uncluttered Top 5 Songs List — Zero Boxes, Pure Apple Rhythm */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            borderTop: `1px solid ${line}`,
            borderBottom: `1px solid ${line}`,
            padding: isLandscape ? "20px 0" : "28px 0",
            opacity: p1,
          }}
        >
          <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 18, fontWeight: 700, color: silver, marginBottom: isLandscape ? 12 : 20 }}>
            {copy.outroTopSongs}
          </div>

          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: isLandscape ? 10 : 14 }}>
            {songs5.map((s, idx) => (
              <div
                key={`${s.id}-${idx}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 20,
                }}
              >
                <span style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 26 : 32, color: idx === 0 ? ink : dim, width: 32, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                  {idx + 1}
                </span>
                <div style={{ width: isLandscape ? 54 : 74, height: isLandscape ? 54 : 74, borderRadius: 12, overflow: "hidden", flexShrink: 0, boxShadow: "0 0 0 1px rgba(255,255,255,0.12)" }}>
                  {s.coverUrl && <Img src={s.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 28 : 36, lineHeight: 1.06, letterSpacing: "-0.025em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {s.title}
                  </div>
                  <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: isLandscape ? 18 : 21, fontWeight: 500, color: silver, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                    {s.artist}
                  </div>
                </div>
                <span style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 20, fontWeight: 600, color: dim, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
                  {copy.playsShort(s.playCount)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom: Calm 5-Column Circular Artist Strip */}
        <div style={{ opacity: p2 }}>
          <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 18, fontWeight: 700, color: silver, marginBottom: 20 }}>
            {copy.outroTopArtists}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 18 }}>
            {artists5.map((a, idx) => (
              <div key={`${a.name}-${idx}`} style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 12, minWidth: 0 }}>
                <div
                  style={{
                    width: isLandscape ? 92 : 128,
                    height: isLandscape ? 92 : 128,
                    borderRadius: "50%",
                    overflow: "hidden",
                    boxShadow: idx === 0 ? "0 0 0 2px #FFFFFF" : "0 0 0 1px rgba(255,255,255,0.14)",
                  }}
                >
                  {a.coverUrl && <Img src={a.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                </div>
                <div style={{ width: "100%", minWidth: 0 }}>
                  <div style={{ fontFamily: CLEAN_SANS_FONT, fontWeight: idx === 0 ? 800 : 600, fontSize: isLandscape ? 19 : 22, color: idx === 0 ? ink : "rgba(255,255,255,0.84)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {a.name}
                  </div>
                  <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 16, fontWeight: 500, color: dim, marginTop: 2 }}>
                    #{idx + 1}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ============================================================================
 * 2. VELVET SPOTLIGHT ("velvet_spotlight")
 * Seamless full-bleed #1 Artist portrait fading silently into pure obsidian,
 * paired with balanced airy twin dark-minimalist rankings below.
 * ============================================================================ */
export const VelvetSpotlightOutro: React.FC<SceneCommonProps & { c: OutroComputed }> = ({
  data,
  copy,
  c,
}) => {
  const { frame, fps, isLandscape, persona, shownMinutes, topGenreName, artists5, songs5, leadArtistCover } = c;
  const heroP = revealSpring(frame, fps, 4, 15);
  const bodyP = revealSpring(frame, fps, 14, 15);
  const footP = revealSpring(frame, fps, 24, 15);

  const bg = "#040406";
  const ink = "#FFFFFF";
  const silver = "rgba(255,255,255,0.54)";
  const dim = "rgba(255,255,255,0.32)";
  const line = "rgba(255,255,255,0.11)";

  return (
    <AbsoluteFill style={{ backgroundColor: bg, color: ink, overflow: "hidden" }}>
      {/* Seamless Full-Bleed #1 Artist Portrait melting smoothly into #040406 */}
      {leadArtistCover && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: isLandscape ? "48%" : 0,
            height: isLandscape ? "100%" : "56%",
            overflow: "hidden",
          }}
        >
          <Img
            src={leadArtistCover}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center 22%",
              transform: `scale(${(isLandscape ? 1.1 : 1.38) + Math.sin(frame * 0.024) * 0.014})`,
              opacity: heroP * 0.92,
            }}
          />
          <AbsoluteFill
            style={{
              background: isLandscape
                ? `linear-gradient(90deg, rgba(4,4,6,0.18) 0%, rgba(4,4,6,0.32) 55%, ${bg} 100%)`
                : `linear-gradient(180deg, rgba(4,4,6,0.48) 0%, rgba(4,4,6,0.04) 26%, rgba(4,4,6,0.36) 62%, ${bg} 100%)`,
            }}
          />
        </div>
      )}

      <AbsoluteFill
        style={{
          padding: isLandscape ? "56px 90px 114px" : "80px 66px 148px",
          display: "flex",
          flexDirection: isLandscape ? "row" : "column",
          justifyContent: "space-between",
          gap: isLandscape ? 72 : 34,
        }}
      >
        {/* Top / Left Quiet Masthead + Editorial Hero Lockup */}
        <div
          style={{
            flex: isLandscape ? "0 0 43%" : "0 0 47%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: CLEAN_SANS_FONT, fontSize: 19, fontWeight: 600, color: "rgba(255,255,255,0.82)", textShadow: "0 2px 16px rgba(0,0,0,0.65)" }}>
            <span>
              <strong style={{ color: ink, fontWeight: 800 }}>Rainy</strong> Wrapped
            </span>
            <span>{data.periodLabel}</span>
          </div>

          <div>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 21, fontWeight: 600, color: "rgba(255,255,255,0.74)", marginBottom: 8 }}>
              @{data.username} · {persona.subtitle}
            </div>
            <h2
              style={{
                margin: 0,
                fontFamily: DISPLAY_GROTESK_FONT,
                fontWeight: 900,
                fontSize: isLandscape ? 78 : 102,
                lineHeight: 0.9,
                letterSpacing: "-0.045em",
                color: ink,
                textShadow: "0 14px 48px rgba(0,0,0,0.75)",
              }}
            >
              {persona.title}
            </h2>
          </div>
        </div>

        {/* Bottom / Right Calm Twin Lists + Minimal Stats Anchor */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 28,
          }}
        >
          {/* Quiet Stat Line right above the lists */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 24,
              borderTop: `1px solid ${line}`,
              borderBottom: `1px solid ${line}`,
              padding: "20px 0",
              opacity: bodyP,
            }}
          >
            <div>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 54 : 68, lineHeight: 0.92, letterSpacing: "-0.045em", fontVariantNumeric: "tabular-nums" }}>
                {shownMinutes.toLocaleString(data.language)}
              </div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 6 }}>
                {copy.outroMinutesFull}
              </div>
            </div>

            <div style={{ borderLeft: `1px solid ${line}`, paddingLeft: 24 }}>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 46 : 58, lineHeight: 0.98, letterSpacing: "-0.035em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {topGenreName || "—"}
              </div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 8 }}>
                {copy.outroTopGenre}
              </div>
            </div>

            <div style={{ borderLeft: `1px solid ${line}`, paddingLeft: 24 }}>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 54 : 68, lineHeight: 0.92, letterSpacing: "-0.045em", fontVariantNumeric: "tabular-nums" }}>
                {data.overview.totalPlays.toLocaleString(data.language)}
              </div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 6 }}>
                {copy.playsLabel}
              </div>
            </div>
          </div>

          {/* Architecturally Aligned 2-Column Rankings with Crisp Center Divider & Tight Rhythm */}
          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1fr 1fr", gap: isLandscape ? 44 : 36, opacity: footP }}>
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: silver, marginBottom: 14 }}>
                {copy.outroTopArtists}
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                {artists5.map((a, idx) => (
                  <div
                    key={`${a.name}-${idx}`}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      borderTop: idx > 0 ? "1px solid rgba(255,255,255,0.07)" : undefined,
                    }}
                  >
                    <div style={{ width: 58, height: 58, borderRadius: "50%", overflow: "hidden", flexShrink: 0, boxShadow: idx === 0 ? "0 0 0 1.5px #FFFFFF" : "0 0 0 1px rgba(255,255,255,0.14)" }}>
                      {a.coverUrl && <Img src={a.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 26 : 32, lineHeight: 1.06, letterSpacing: "-0.025em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {a.name}
                      </div>
                      <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 500, color: dim, marginTop: 2 }}>
                        #{idx + 1} · {copy.playsShort(a.playCount)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ minWidth: 0, borderLeft: `1px solid ${line}`, paddingLeft: isLandscape ? 42 : 34, display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: silver, marginBottom: 14 }}>
                {copy.outroTopSongs}
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                {songs5.map((s, idx) => (
                  <div
                    key={`${s.id}-${idx}`}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      borderTop: idx > 0 ? "1px solid rgba(255,255,255,0.07)" : undefined,
                    }}
                  >
                    <div style={{ width: 58, height: 58, borderRadius: 11, overflow: "hidden", flexShrink: 0, boxShadow: idx === 0 ? "0 0 0 1.5px #FFFFFF" : "0 0 0 1px rgba(255,255,255,0.14)" }}>
                      {s.coverUrl && <Img src={s.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 26 : 32, lineHeight: 1.06, letterSpacing: "-0.025em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {s.title}
                      </div>
                      <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 500, color: dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                        {s.artist}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ============================================================================
 * 3. COVER FLOW NOIR ("cover_flow_noir")
 * Elevated Apple Cover Flow minimalism: sleek 5-cover perspective fan on pure
 * black, crisp centered title + metrics, and serene borderless Top 5 lists
 * below (ZERO redundant small duplicate covers, ZERO dead black gaps).
 * ============================================================================ */
export const CoverFlowNoirOutro: React.FC<SceneCommonProps & { c: OutroComputed }> = ({
  data,
  copy,
  c,
}) => {
  const { frame, fps, isLandscape, persona, shownMinutes, topGenreName, artists5, songs5, allCovers } = c;
  const fanP = revealSpring(frame, fps, 5, 15);
  const bodyP = revealSpring(frame, fps, 15, 15);

  const flowCovers = [
    allCovers[4] || allCovers[3] || songs5[3]?.coverUrl || allCovers[0],
    allCovers[1] || songs5[1]?.coverUrl || allCovers[0],
    allCovers[0] || songs5[0]?.coverUrl,
    allCovers[2] || songs5[2]?.coverUrl || allCovers[0],
    allCovers[3] || allCovers[1] || allCovers[0],
  ].filter((u): u is string => Boolean(u));

  const ink = "#FFFFFF";
  const silver = "rgba(255,255,255,0.54)";
  const dim = "rgba(255,255,255,0.32)";
  const line = "rgba(255,255,255,0.11)";
  const centerSz = isLandscape ? 340 : 480;

  return (
    <AbsoluteFill style={{ backgroundColor: "#000000", color: ink, overflow: "hidden" }}>
      {/* Soft top ambient halo behind the Cover Flow fan */}
      {allCovers[0] && (
        <AbsoluteFill style={{ opacity: 0.34, pointerEvents: "none" }}>
          <Img
            src={allCovers[0]}
            style={{
              width: "100%",
              height: "58%",
              objectFit: "cover",
              filter: "blur(110px) saturate(1.8)",
              transform: "scale(1.2)",
            }}
          />
          <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.22) 0%, #000000 58%)" }} />
        </AbsoluteFill>
      )}

      <AbsoluteFill
        style={{
          padding: isLandscape ? "52px 92px 114px" : "84px 68px 148px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: isLandscape ? 24 : 36,
        }}
      >
        {/* Minimalist Top Bar */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: CLEAN_SANS_FONT, fontSize: 19, fontWeight: 600, color: silver }}>
          <span>
            <strong style={{ color: ink, fontWeight: 800 }}>Rainy</strong> Wrapped
          </span>
          <span>@{data.username}</span>
        </div>

        {/* Sleek 5-Cover Perspective Cover Flow Fan */}
        <div
          style={{
            position: "relative",
            height: isLandscape ? 350 : 510,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {flowCovers.map((src, i) => {
            const rel = i - 2;
            const abs = Math.abs(rel);
            const size = abs === 0 ? centerSz : abs === 1 ? centerSz * 0.76 : centerSz * 0.56;
            const xOff = rel * (isLandscape ? 205 : 210) * (abs === 2 ? 0.88 : 1);
            const yOff = abs * 16;
            const rot = rel * 3.5;
            const zIndex = 5 - abs;
            const opacity = abs === 0 ? 1 : abs === 1 ? 0.78 : 0.45;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  width: size,
                  height: size,
                  borderRadius: abs === 0 ? 24 : 16,
                  overflow: "hidden",
                  zIndex,
                  opacity: opacity * fanP,
                  transform: `translate(${xOff * fanP}px, ${yOff}px) rotate(${rot}deg) scale(${interpolate(fanP, [0, 1], [0.88, 1])})`,
                  boxShadow: abs === 0 ? "0 44px 120px rgba(0,0,0,0.85)" : "0 24px 60px rgba(0,0,0,0.7)",
                  border: abs === 0 ? "1px solid rgba(255,255,255,0.22)" : "1px solid rgba(255,255,255,0.08)",
                }}
              >
                <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              </div>
            );
          })}
        </div>

        {/* Centered Calm Title & Persona */}
        <div style={{ textAlign: "center", opacity: bodyP }}>
          <h2 style={{ margin: 0, fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 64 : 84, lineHeight: 0.92, letterSpacing: "-0.045em", color: ink }}>
            {data.periodLabel}
          </h2>
          <div style={{ marginTop: 10, fontFamily: CLEAN_SANS_FONT, fontSize: 24, fontWeight: 600, color: silver }}>
            <span style={{ color: ink }}>{persona.title}</span> — {persona.subtitle}
          </div>
        </div>

        {/* Serene, Balanced 2-Column Top 5 Rankings */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: isLandscape ? 72 : 48,
            borderTop: `1px solid ${line}`,
            borderBottom: `1px solid ${line}`,
            padding: isLandscape ? "22px 0" : "34px 0",
            opacity: bodyP,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 18, fontWeight: 700, color: silver, marginBottom: 22 }}>
              {copy.outroTopArtists}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: isLandscape ? 14 : 24 }}>
              {artists5.map((a, idx) => (
                <div key={`${a.name}-${idx}`} style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
                  <span style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: 24, color: idx === 0 ? ink : dim, width: 32, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                    0{idx + 1}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 28 : 36, lineHeight: 1.05, letterSpacing: "-0.03em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {a.name}
                    </div>
                    <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 500, color: dim, marginTop: 2 }}>
                      {copy.playsShort(a.playCount)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ minWidth: 0, borderLeft: `1px solid ${line}`, paddingLeft: isLandscape ? 54 : 38 }}>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 18, fontWeight: 700, color: silver, marginBottom: 22 }}>
              {copy.outroTopSongs}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: isLandscape ? 14 : 24 }}>
              {songs5.map((s, idx) => (
                <div key={`${s.id}-${idx}`} style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
                  <span style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: 24, color: idx === 0 ? ink : dim, width: 32, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                    0{idx + 1}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 28 : 36, lineHeight: 1.05, letterSpacing: "-0.03em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {s.title}
                    </div>
                    <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 500, color: dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                      {s.artist}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Calm Bottom Metrics Row */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 24, opacity: bodyP }}>
          <div>
            <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 52 : 68, lineHeight: 0.9, letterSpacing: "-0.045em", fontVariantNumeric: "tabular-nums" }}>
              {shownMinutes.toLocaleString(data.language)}
            </div>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 6 }}>
              {copy.outroMinutesFull}
            </div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 46 : 60, lineHeight: 0.96, letterSpacing: "-0.035em" }}>
              {topGenreName || "—"}
            </div>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 8 }}>
              {copy.outroTopGenre}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 52 : 68, lineHeight: 0.9, letterSpacing: "-0.045em", fontVariantNumeric: "tabular-nums" }}>
              {data.overview.totalPlays.toLocaleString(data.language)}
            </div>
            <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver, marginTop: 6 }}>
              {copy.playsLabel}
            </div>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ============================================================================
 * 4. MONOLITH DARK ("monolith_dark")
 * Moody dark tilted cover-wall header (fixing the empty top half of cover_wall)
 * melting smoothly into pitch black + one unified refined iOS dark glass panel
 * + calm monumental bottom numbers.
 * ============================================================================ */
export const MonolithDarkOutro: React.FC<SceneCommonProps & { c: OutroComputed }> = ({
  data,
  copy,
  c,
}) => {
  const { frame, fps, isLandscape, persona, shownMinutes, topGenreName, artists5, songs5, allCovers } = c;
  const p0 = revealSpring(frame, fps, 4, 15);
  const p1 = revealSpring(frame, fps, 14, 15);
  const p2 = revealSpring(frame, fps, 24, 15);

  const bg = "#040406";
  const ink = "#FFFFFF";
  const silver = "rgba(255,255,255,0.58)";
  const dim = "rgba(255,255,255,0.38)";
  const line = "rgba(255,255,255,0.12)";
  const wallPool = allCovers.length > 0 ? allCovers : [];
  const wallCount = isLandscape ? 20 : 24;
  const wallTiles = Array.from({ length: wallCount }, (_, idx) => wallPool[idx % Math.max(1, wallPool.length)]);
  const driftY = interpolate(frame, [0, 220], [0, -24]);

  return (
    <AbsoluteFill style={{ backgroundColor: bg, color: ink, overflow: "hidden" }}>
      {/* Full-Screen Moody Tilted Album Cover Wall spanning 100% of the canvas */}
      {wallPool.length > 0 && (
        <div
          style={{
            position: "absolute",
            inset: "-14%",
            overflow: "hidden",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "grid",
              gridTemplateColumns: isLandscape ? "repeat(5, 1fr)" : "repeat(4, 1fr)",
              gridTemplateRows: isLandscape ? "repeat(4, 1fr)" : "repeat(6, 1fr)",
              gap: 14,
              transform: `rotate(-6deg) translateY(${driftY}px)`,
              opacity: 0.48,
            }}
          >
            {wallTiles.map((src, idx) => (
              <div key={idx} style={{ borderRadius: 16, overflow: "hidden", backgroundColor: "#101014" }}>
                {src && <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
              </div>
            ))}
          </div>
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(4,4,6,0.52) 0%, rgba(4,4,6,0.40) 35%, rgba(4,4,6,0.68) 72%, rgba(4,4,6,0.88) 100%)",
            }}
          />
        </div>
      )}

      <AbsoluteFill
        style={{
          padding: isLandscape ? "50px 88px 112px" : "80px 58px 146px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: isLandscape ? 22 : 34,
        }}
      >
        {/* Top Quiet Bar + Title Anchored Cleanly Over the Full-Screen Cover Grid (Zero Empty Void) */}
        <div style={{ display: "flex", flexDirection: "column", gap: isLandscape ? 16 : 30, opacity: p0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: CLEAN_SANS_FONT, fontSize: 19, fontWeight: 600, color: "rgba(255,255,255,0.82)", textShadow: "0 2px 14px rgba(0,0,0,0.75)" }}>
            <span>
              <strong style={{ color: ink, fontWeight: 800 }}>Rainy</strong> Wrapped
            </span>
            <span>@{data.username}</span>
          </div>

          <div style={{ transform: `translateY(${interpolate(p0, [0, 1], [18, 0])}px)` }}>
            <h2
              style={{
                margin: 0,
                fontFamily: DISPLAY_GROTESK_FONT,
                fontWeight: 900,
                fontSize: isLandscape ? 82 : 114,
                lineHeight: 0.9,
                letterSpacing: "-0.05em",
                color: ink,
                textShadow: "0 14px 48px rgba(0,0,0,0.85)",
              }}
            >
              {data.periodLabel}
            </h2>
            <div style={{ marginTop: 14, fontFamily: CLEAN_SANS_FONT, fontSize: 27, fontWeight: 600, color: "rgba(255,255,255,0.9)", textShadow: "0 6px 24px rgba(0,0,0,0.8)" }}>
              {persona.title} <span style={{ color: "rgba(255,255,255,0.72)", fontWeight: 500 }}>— {persona.subtitle}</span>
            </div>
          </div>
        </div>

        {/* Full-Height Frosted Obsidian Glass Sheet Floating Over the Full-Screen Cover Grid */}
        <div
          style={{
            flex: 1,
            backgroundColor: "rgba(10,10,14,0.76)",
            backdropFilter: "blur(28px)",
            border: `1px solid rgba(255,255,255,0.14)`,
            borderRadius: 28,
            padding: isLandscape ? "28px 40px" : "40px 40px 36px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: isLandscape ? 22 : 34,
            opacity: p1,
            boxShadow: "0 36px 96px rgba(0,0,0,0.65)",
          }}
        >
          <div
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: isLandscape ? 52 : 36,
            }}
          >
            {/* Artists */}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: silver, marginBottom: 16 }}>
                {copy.outroTopArtists}
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                {artists5.map((a, idx) => (
                  <div
                    key={`${a.name}-${idx}`}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      borderTop: idx > 0 ? "1px solid rgba(255,255,255,0.08)" : undefined,
                    }}
                  >
                    <div style={{ width: isLandscape ? 48 : 74, height: isLandscape ? 48 : 74, borderRadius: "50%", overflow: "hidden", flexShrink: 0, boxShadow: idx === 0 ? "0 0 0 2px #FFFFFF" : "0 0 0 1px rgba(255,255,255,0.16)" }}>
                      {a.coverUrl && <Img src={a.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 26 : 36, lineHeight: 1.05, letterSpacing: "-0.025em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {a.name}
                      </div>
                      <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 19, fontWeight: 500, color: dim, marginTop: 3 }}>
                        #{idx + 1} · {copy.playsShort(a.playCount)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Songs */}
            <div style={{ minWidth: 0, borderLeft: `1px solid ${line}`, paddingLeft: isLandscape ? 42 : 34, display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: silver, marginBottom: 16 }}>
                {copy.outroTopSongs}
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                {songs5.map((s, idx) => (
                  <div
                    key={`${s.id}-${idx}`}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      borderTop: idx > 0 ? "1px solid rgba(255,255,255,0.08)" : undefined,
                    }}
                  >
                    <div style={{ width: isLandscape ? 48 : 74, height: isLandscape ? 48 : 74, borderRadius: 13, overflow: "hidden", flexShrink: 0, boxShadow: idx === 0 ? "0 0 0 2px #FFFFFF" : "0 0 0 1px rgba(255,255,255,0.16)" }}>
                      {s.coverUrl && <Img src={s.coverUrl} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 800, fontSize: isLandscape ? 26 : 36, lineHeight: 1.05, letterSpacing: "-0.025em", color: ink, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {s.title}
                      </div>
                      <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 19, fontWeight: 500, color: dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 3 }}>
                        {s.artist}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Integrated Bottom Architectural Metrics Row */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1.15fr 1fr 1fr",
              gap: 24,
              borderTop: `1px solid ${line}`,
              paddingTop: isLandscape ? 20 : 30,
              opacity: p2,
            }}
          >
            <div>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver }}>
                {copy.outroMinutesFull}
              </div>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 58 : 82, lineHeight: 0.9, letterSpacing: "-0.05em", fontVariantNumeric: "tabular-nums", color: ink, marginTop: 6 }}>
                {shownMinutes.toLocaleString(data.language)}
              </div>
            </div>

            <div style={{ borderLeft: `1px solid ${line}`, paddingLeft: 28 }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver }}>
                {copy.outroTopGenre}
              </div>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 50 : 68, lineHeight: 0.96, letterSpacing: "-0.04em", color: ink, marginTop: 10 }}>
                {topGenreName || "—"}
              </div>
            </div>

            <div style={{ borderLeft: `1px solid ${line}`, paddingLeft: 28 }}>
              <div style={{ fontFamily: CLEAN_SANS_FONT, fontSize: 17, fontWeight: 600, color: silver }}>
                {copy.playsLabel}
              </div>
              <div style={{ fontFamily: DISPLAY_GROTESK_FONT, fontWeight: 900, fontSize: isLandscape ? 58 : 82, lineHeight: 0.9, letterSpacing: "-0.05em", fontVariantNumeric: "tabular-nums", color: ink, marginTop: 6 }}>
                {data.overview.totalPlays.toLocaleString(data.language)}
              </div>
            </div>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
