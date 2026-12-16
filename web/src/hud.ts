/**
 * HUD: everything drawn over the viewer. The layout (where each piece sits, how big it is) is
 * in the `.hud` rules of style.css, so another layout means changing this module and those
 * rules only. The current layout floats one piece per corner of a full-screen viewer: the Mode
 * badge large at top centre, the legend and IPF key top right, the Grain info card bottom
 * right, and the hand overlay over the whole view.
 */
import type { Hands } from "./hands";
import { createHandOverlay } from "./overlay";
import type { Mode } from "./session";
import { strings } from "./strings";

export interface Hud {
  readonly element: HTMLElement;
  /** Show mode in the Mode badge. */
  showMode(mode: Mode): void;
  /** Replace the hands drawn over the viewer with hands. */
  drawHands(hands: Hands): void;
}

/** Make the HUD, placing legend (the legend and IPF key) in its corner. */
export function createHud(legend: HTMLElement): Hud {
  const element = document.createElement("div");
  element.className = "hud";

  const badge = document.createElement("div");
  badge.className = "mode-badge";
  badge.setAttribute("role", "status");
  const modeName = document.createElement("span");
  modeName.className = "mode-name";
  const hint = document.createElement("span");
  hint.className = "mode-hint";
  hint.textContent = strings.modeBadgeHint;
  badge.append(modeName, hint);

  // Where the Selected Grain's info card goes; empty until there is a card to show.
  const grainCard = document.createElement("section");
  grainCard.className = "grain-card";

  const overlay = createHandOverlay();
  element.append(overlay.element, badge, legend, grainCard);

  let shownMode: Mode | null = null;
  return {
    element,
    showMode(mode) {
      // Called every frame; touch the page only when the Mode changes.
      if (mode === shownMode) {
        return;
      }
      shownMode = mode;
      badge.dataset.mode = mode;
      modeName.textContent = strings.modeNames[mode];
    },
    drawHands: (hands) => overlay.draw(hands),
  };
}
