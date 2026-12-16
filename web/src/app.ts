import { strings } from "./strings";

/** Render the microGRASP page into `root`. */
export function mountApp(root: HTMLElement): void {
  const heading = document.createElement("h1");
  heading.textContent = strings.appName;
  root.replaceChildren(heading);
}
