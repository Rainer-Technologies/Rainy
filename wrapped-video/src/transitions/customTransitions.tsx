import React, { useMemo } from "react";
import { AbsoluteFill, Easing, interpolate } from "remotion";
import {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from "@remotion/transitions";

const easeExpo = Easing.bezier(0.76, 0, 0.24, 1);

/** 1. Angled diagonal curtain slice revealing the incoming color chapter. */
const DiagonalCurtainComponent: React.FC<
  TransitionPresentationComponentProps<{ direction: "left" | "right" }>
> = ({ children, presentationDirection, presentationProgress, passedProps }) => {
  const eased = easeExpo(presentationProgress);
  const style: React.CSSProperties = useMemo(() => {
    if (presentationDirection === "exiting") {
      const shift = interpolate(eased, [0, 1], [0, passedProps.direction === "left" ? -6 : 6]);
      const scale = interpolate(eased, [0, 1], [1, 0.94]);
      return {
        transform: `translateX(${shift}%) scale(${scale})`,
        filter: `brightness(${interpolate(eased, [0, 1], [1, 0.72])})`,
      };
    }
    // Entering: crisp 14-degree angled polygon sweep from 0% to 128%
    const p = interpolate(eased, [0, 1], [-22, 122]);
    const slant = 18;
    const clip =
      passedProps.direction === "left"
        ? `polygon(${100 - p}% 0%, 125% 0%, 125% 100%, ${100 - p + slant}% 100%)`
        : `polygon(-25% 0%, ${p}% 0%, ${p - slant}% 100%, -25% 100%)`;
    return {
      clipPath: clip,
      WebkitClipPath: clip,
      transform: `scale(${interpolate(eased, [0, 1], [1.04, 1])})`,
    };
  }, [eased, presentationDirection, passedProps.direction]);

  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};

export function diagonalCurtain(direction: "left" | "right" = "left"): TransitionPresentation<{
  direction: "left" | "right";
}> {
  return {
    component: DiagonalCurtainComponent,
    props: { direction },
  };
}

/** 2. Circular iris burst expanding dynamically from center — iconic Wrapped cut. */
const IrisRevealComponent: React.FC<
  TransitionPresentationComponentProps<{ originX: number; originY: number }>
> = ({ children, presentationDirection, presentationProgress, passedProps }) => {
  const eased = easeExpo(presentationProgress);
  const style: React.CSSProperties = useMemo(() => {
    if (presentationDirection === "exiting") {
      return {
        transform: `scale(${interpolate(eased, [0, 1], [1, 1.07])})`,
        filter: `brightness(${interpolate(eased, [0, 1], [1, 0.78])})`,
      };
    }
    const radius = interpolate(eased, [0, 1], [0, 145]);
    const clip = `circle(${radius}% at ${passedProps.originX}% ${passedProps.originY}%)`;
    return {
      clipPath: clip,
      WebkitClipPath: clip,
      transform: `scale(${interpolate(eased, [0, 1], [1.08, 1])})`,
    };
  }, [eased, presentationDirection, passedProps.originX, passedProps.originY]);

  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};

export function irisReveal(originX = 50, originY = 50): TransitionPresentation<{
  originX: number;
  originY: number;
}> {
  return {
    component: IrisRevealComponent,
    props: { originX, originY },
  };
}

/** 3. Kinetic zoom-whip punch transition — high-energy musical beat cut. */
const KineticZoomComponent: React.FC<
  TransitionPresentationComponentProps<Record<string, never>>
> = ({ children, presentationDirection, presentationProgress }) => {
  const eased = easeExpo(presentationProgress);
  const style: React.CSSProperties = useMemo(() => {
    if (presentationDirection === "exiting") {
      return {
        transform: `scale(${interpolate(eased, [0, 1], [1, 1.22])}) rotate(${interpolate(eased, [0, 1], [0, -2.5])}deg)`,
        opacity: interpolate(eased, [0, 0.75, 1], [1, 0.4, 0]),
      };
    }
    return {
      transform: `scale(${interpolate(eased, [0, 1], [0.84, 1])}) rotate(${interpolate(eased, [0, 1], [2, 0])}deg)`,
      opacity: interpolate(eased, [0, 0.25, 1], [0, 0.85, 1]),
    };
  }, [eased, presentationDirection]);

  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};

export function kineticZoom(): TransitionPresentation<Record<string, never>> {
  return {
    component: KineticZoomComponent,
    props: {},
  };
}

/** 4. Center split-shutter open reveal. */
const SplitShutterComponent: React.FC<
  TransitionPresentationComponentProps<{ axis: "vertical" | "horizontal" }>
> = ({ children, presentationDirection, presentationProgress, passedProps }) => {
  const eased = easeExpo(presentationProgress);
  const style: React.CSSProperties = useMemo(() => {
    if (presentationDirection === "exiting") {
      return {
        transform: `scale(${interpolate(eased, [0, 1], [1, 0.94])})`,
        opacity: interpolate(eased, [0, 0.85, 1], [1, 0.7, 0]),
      };
    }
    const insetPct = interpolate(eased, [0, 1], [50, 0]);
    const clip =
      passedProps.axis === "vertical"
        ? `inset(${insetPct}% 0% ${insetPct}% 0%)`
        : `inset(0% ${insetPct}% 0% ${insetPct}%)`;
    return {
      clipPath: clip,
      WebkitClipPath: clip,
      transform: `scale(${interpolate(eased, [0, 1], [1.05, 1])})`,
    };
  }, [eased, presentationDirection, passedProps.axis]);

  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};

export function splitShutter(axis: "vertical" | "horizontal" = "vertical"): TransitionPresentation<{
  axis: "vertical" | "horizontal";
}> {
  return {
    component: SplitShutterComponent,
    props: { axis },
  };
}
