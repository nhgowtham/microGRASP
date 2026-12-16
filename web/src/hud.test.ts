// HUD seam: the page as mountApp draws it, and the HUD module given a Mode or hands.
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { createHud } from "./hud";

const silentRenderer: AppDependencies["createRenderer"] = () => ({
  setSize: () => undefined,
  render: () => undefined,
  getPixelRatio: () => 1,
  setPixelRatio: () => undefined,
  setClearAlpha: () => undefined,
  toPng: () => Promise.resolve(new Blob([], { type: "image/png" })),
});

describe("the Mode badge", () => {
  it("shows the Mode as soon as the page opens, with no Bundle and no camera", () => {
    const root = document.createElement("div");
    mountApp(root, { createRenderer: silentRenderer, search: "" });

    const badge = root.querySelector(".mode-badge");
    expect(badge?.querySelector(".mode-name")?.textContent).toBe("Navigate");
    expect(badge?.getAttribute("data-mode")).toBe("navigate");
  });

  it("shows whichever Mode it is given", () => {
    const hud = createHud(document.createElement("aside"));

    hud.showMode("slice");

    const badge = hud.element.querySelector(".mode-badge");
    expect(badge?.querySelector(".mode-name")?.textContent).toBe("Slice");
    expect(badge?.getAttribute("data-mode")).toBe("slice");
  });
});
