/**
 * Tutorial overlay: a short walk through the Gestures, one step for those that work in every
 * Mode and one for each Mode, shown over the viewer. The hands and keys keep working while it is
 * open, so each Gesture can be tried as it is read about. The app puts it in the HUD, and the HUD
 * layout rules of style.css place it.
 */
import { strings } from "./strings";

/** What each key does while the tutorial is open, by KeyboardEvent.key; H also starts it. */
const KEY_ACTIONS: Partial<Record<string, "back" | "next" | "skip">> = {
  ArrowLeft: "back",
  ArrowRight: "next",
  Enter: "next",
  Escape: "skip",
  h: "skip",
};

export interface Tutorial {
  /** The button that starts the tutorial, and the panel it is shown in. */
  readonly element: HTMLElement;
  /** Show the tutorial from its first step. */
  start(): void;
  /** Handle a key press (named as KeyboardEvent.key names it); returns whether it took it. */
  handleKey(key: string): boolean;
}

/** Make the tutorial, closed; onFinish is called when it is finished or skipped. */
export function createTutorial(onFinish: () => void): Tutorial {
  const element = document.createElement("div");
  element.className = "tutorial-layer";

  const open = document.createElement("button");
  open.type = "button";
  open.className = "tutorial-open";
  open.textContent = strings.tutorialOpen;

  const panel = document.createElement("section");
  panel.className = "tutorial";
  panel.hidden = true;
  element.append(open, panel);

  const steps = strings.tutorialSteps;
  let shownIndex = 0;
  const close = (): void => {
    panel.hidden = true;
    open.hidden = false;
    onFinish();
  };
  /** Show step index, or close the tutorial past its last step; none before the first. */
  const show = (index: number): void => {
    const step = steps[index];
    if (index < 0) {
      return;
    }
    if (step === undefined) {
      close();
      return;
    }
    shownIndex = index;
    panel.replaceChildren(...stepContent(step, index, steps.length, {
      back: () => show(index - 1),
      next: () => show(index + 1),
      skip: close,
    }));
    panel.hidden = false;
    open.hidden = true;
  };
  open.addEventListener("click", () => show(0));

  return {
    element,
    start: () => show(0),
    handleKey(key) {
      if (panel.hidden) {
        if (key === "h") {
          show(0);
          return true;
        }
        return false;
      }
      const action = KEY_ACTIONS[key];
      if (action === "skip") {
        close();
      } else if (action !== undefined) {
        show(shownIndex + (action === "next" ? 1 : -1));
      }
      // Other keys, such as V for the next Mode, keep working while the tutorial is open.
      return action !== undefined;
    },
  };
}

type Step = (typeof strings.tutorialSteps)[number];

/** The panel's content for step, the index-th of count, with buttons calling actions. */
function stepContent(
  step: Step,
  index: number,
  count: number,
  actions: { back(): void; next(): void; skip(): void },
): HTMLElement[] {
  const progress = document.createElement("p");
  progress.className = "tutorial-progress";
  progress.textContent = strings.tutorialStepCount(index + 1, count);
  const title = document.createElement("h2");
  title.textContent = step.title;
  const intro = document.createElement("p");
  intro.textContent = step.intro;
  const gestures = document.createElement("dl");
  for (const [gesture, effect] of step.gestures) {
    const term = document.createElement("dt");
    term.textContent = gesture;
    const description = document.createElement("dd");
    description.textContent = effect;
    gestures.append(term, description);
  }

  const last = index === count - 1;
  const content = [progress, title, intro, gestures];
  if (last) {
    const card = document.createElement("a");
    card.href = "gesture-card.html";
    card.target = "_blank";
    card.textContent = strings.tutorialGestureCard;
    const cardLine = document.createElement("p");
    cardLine.append(card);
    content.push(cardLine);
  }
  const buttons = document.createElement("div");
  buttons.className = "tutorial-buttons";
  if (index > 0) {
    buttons.append(button(strings.tutorialBack, actions.back));
  }
  buttons.append(button(last ? strings.tutorialDone : strings.tutorialNext, actions.next));
  if (!last) {
    buttons.append(button(strings.tutorialSkip, actions.skip));
  }
  const keys = document.createElement("p");
  keys.className = "tutorial-keys";
  keys.textContent = strings.tutorialKeys;
  return [...content, buttons, keys];
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", onClick);
  return element;
}
