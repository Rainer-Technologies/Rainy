import React from "react";
import { useWindowedAudioData, visualizeAudio } from "@remotion/media-utils";
import { useVideoConfig } from "remotion";

interface AudioSpectrumProps {
  audioSrc?: string | null;
  audioFrame: number;
  color: string;
  barCount?: number;
  height?: number;
  width?: number | string;
}

export function useBassEnergy(audioSrc: string | null | undefined, audioFrame: number): number {
  const { fps } = useVideoConfig();
  const { audioData, dataOffsetInSeconds } = useWindowedAudioData({
    src: audioSrc || "",
    frame: Math.max(0, audioFrame),
    fps,
    windowInSeconds: 20,
  });

  if (!audioSrc || !audioData) {
    return 0.16 + Math.abs(Math.sin(audioFrame * 0.16)) * 0.24;
  }

  const freqs = visualizeAudio({
    fps,
    frame: Math.max(0, audioFrame),
    audioData,
    numberOfSamples: 64,
    optimizeFor: "speed",
    dataOffsetInSeconds,
  });

  const lows = freqs.slice(0, 12);
  const avg = lows.reduce((sum, v) => sum + v, 0) / Math.max(1, lows.length);
  return Math.min(1, avg * 2.4);
}

export const AudioSpectrum: React.FC<AudioSpectrumProps> = ({
  audioSrc,
  audioFrame,
  color,
  barCount = 28,
  height = 76,
  width = "100%",
}) => {
  const { fps } = useVideoConfig();
  const { audioData, dataOffsetInSeconds } = useWindowedAudioData({
    src: audioSrc || "",
    frame: Math.max(0, audioFrame),
    fps,
    windowInSeconds: 20,
  });

  let bars: number[];
  if (audioSrc && audioData) {
    const freqs = visualizeAudio({
      fps,
      frame: Math.max(0, audioFrame),
      audioData,
      numberOfSamples: 64,
      optimizeFor: "speed",
      dataOffsetInSeconds,
    });
    const minDb = -66;
    const maxDb = -16;
    bars = Array.from({ length: barCount }, (_, i) => {
      const idx = Math.min(freqs.length - 1, Math.floor((i / barCount) * 44));
      const raw = Math.max(1e-5, freqs[idx]);
      const db = 20 * Math.log10(raw);
      const norm = Math.max(0.1, Math.min(1, (db - minDb) / (maxDb - minDb)));
      return Math.pow(norm, 1.4);
    });
  } else {
    bars = Array.from({ length: barCount }, (_, i) => {
      const wave =
        0.18 +
        Math.abs(Math.sin(audioFrame * 0.14 + i * 0.5)) * 0.55 +
        Math.abs(Math.cos(audioFrame * 0.09 - i * 0.28)) * 0.22;
      return Math.min(1, wave);
    });
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        gap: 7,
        height,
        width,
      }}
    >
      {bars.map((v, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height: `${Math.round(v * 100)}%`,
            borderRadius: 999,
            backgroundColor: color,
            opacity: 0.55 + v * 0.45,
          }}
        />
      ))}
    </div>
  );
};
