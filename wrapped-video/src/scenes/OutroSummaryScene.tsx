import React from "react";
import { SceneCommonProps } from "./IntroScene";
import { OutroStyleId } from "../types";
import {
  CoverFlowNoirOutro,
  MonolithDarkOutro,
  ObsidianReplayOutro,
  OUTRO_STYLE_IDS,
  useOutroComputed,
  VelvetSpotlightOutro,
} from "./outroVariants";

/**
 * Randomized dark-minimalist Apple-Replay-inspired Wrapped Outro Poster.
 * Selects one of 4 refined pitch-black designs from `data.outroStyle` (or `data.seed`).
 */
export const OutroSummaryScene: React.FC<SceneCommonProps> = (props) => {
  const computed = useOutroComputed(props);
  const styleId: OutroStyleId =
    props.data.outroStyle ||
    OUTRO_STYLE_IDS[Math.abs(props.data.seed) % OUTRO_STYLE_IDS.length];

  switch (styleId) {
    case "velvet_spotlight":
      return <VelvetSpotlightOutro {...props} c={computed} />;
    case "cover_flow_noir":
      return <CoverFlowNoirOutro {...props} c={computed} />;
    case "monolith_dark":
      return <MonolithDarkOutro {...props} c={computed} />;
    case "obsidian_replay":
    default:
      return <ObsidianReplayOutro {...props} c={computed} />;
  }
};
