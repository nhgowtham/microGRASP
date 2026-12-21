/**
 * The Import page's form for an EBSD slice stack: the slice spacing and the misorientation
 * threshold the helper's Reconstruction needs, then Reconstruct.
 */
import { SLICE_SUFFIXES, type SliceStack } from "./helper";
import { strings } from "./strings";

/** The misorientation threshold the form starts with (DEFAULT_THRESHOLD_DEG in reconstruction.py). */
const DEFAULT_THRESHOLD_DEG = 5;

export interface ReconstructionForm {
  readonly element: HTMLFormElement;
  /**
   * Show the form for the slices of folderName (or one h5ebsd file holding them); Reconstruct
   * hands them on with the settings.
   */
  ask(folderName: string, slices: readonly File[]): void;
}

/** Make the form, hidden until asked; onReconstruct gets the stack when the user presses Reconstruct. */
export function createReconstructionForm(onReconstruct: (stack: SliceStack) => void): ReconstructionForm {
  const element = document.createElement("form");
  element.className = "reconstruction-form";
  element.hidden = true;
  const title = document.createElement("p");
  title.className = "reconstruction-title";
  // An Oxford .ctf or EDAX .ang header gives the in-plane step only, and a Bruker h5ebsd file
  // records no spacing that DREAM.3D reads (its importer asks for one), so it is left for the user.
  const spacing = numberField("spacing", strings.sliceSpacingLabel, "");
  const threshold = numberField("threshold", strings.thresholdLabel, String(DEFAULT_THRESHOLD_DEG));
  threshold.input.max = "180";
  // Both must be above 0, which min (inclusive) cannot say.
  for (const { input } of [spacing, threshold]) {
    input.addEventListener("input", () =>
      input.setCustomValidity(input.valueAsNumber > 0 ? "" : strings.aboveZero),
    );
  }
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.textContent = strings.reconstructButton;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = strings.cancelButton;
  cancel.addEventListener("click", () => (element.hidden = true));
  element.append(title, spacing.label, threshold.label, submit, cancel);

  let asked: { folderName: string; slices: readonly File[] } | null = null;
  element.addEventListener("submit", (event) => {
    event.preventDefault();
    if (asked === null || !(spacing.input.valueAsNumber > 0 && threshold.input.valueAsNumber > 0)) {
      return;
    }
    element.hidden = true;
    onReconstruct({
      name: asked.folderName,
      files: asked.slices,
      sliceSpacingUm: spacing.input.valueAsNumber,
      thresholdDeg: threshold.input.valueAsNumber,
    });
    asked = null;
  });

  return {
    element,
    ask(folderName, slices) {
      asked = { folderName, slices };
      // Files that are not slices are h5ebsd files, one holding every slice, a scan each.
      const scanFile = !slices.some(({ name }) => SLICE_SUFFIXES.some((s) => name.toLowerCase().endsWith(s)));
      title.textContent = scanFile
        ? strings.reconstructionFormTitleScans(folderName)
        : strings.reconstructionFormTitle(folderName, slices.length);
      spacing.input.value = "";
      threshold.input.value = String(DEFAULT_THRESHOLD_DEG);
      element.hidden = false;
      spacing.input.focus();
    },
  };
}

/** A required positive number input called name, inside its label. */
function numberField(name: string, text: string, value: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const input = document.createElement("input");
  input.type = "number";
  input.name = name;
  input.required = true;
  input.min = "0";
  input.step = "any";
  input.value = value;
  const label = document.createElement("label");
  label.append(text, input);
  return { label, input };
}
