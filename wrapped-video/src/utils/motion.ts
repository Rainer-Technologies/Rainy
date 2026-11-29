import { Easing, interpolate, spring } from "remotion";

export function revealSpring(frame: number, fps: number, delayFrames = 0, damping = 16) {
  return spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: { damping, stiffness: 120, mass: 0.9 },
  });
}

export function revealEase(frame: number, startFrame: number, durationFrames = 22) {
  return interpolate(frame, [startFrame, startFrame + durationFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
}

export function exitFade(frame: number, durationInFrames: number, fadeFrames = 14) {
  return interpolate(
    frame,
    [durationInFrames - fadeFrames, durationInFrames],
    [1, 0],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.in(Easing.cubic),
    },
  );
}

export function countUp(frame: number, startFrame: number, durationFrames: number, target: number) {
  const p = interpolate(frame, [startFrame, startFrame + durationFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.exp),
  });
  return Math.round(target * p);
}

export function seededNoise(seed: number, index: number): number {
  const x = Math.sin((seed + 1) * 12.9898 + (index + 1) * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
