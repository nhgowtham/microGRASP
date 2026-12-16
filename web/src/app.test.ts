/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { HELPER_URL } from "./helper";

// import.meta.dirname, as jsdom gives import.meta.url a non-file scheme.
const FIXTURE_DIR = `${import.meta.dirname}/../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/`;

/** No WebGL in tests: a renderer that draws nothing. */
const pageDependencies = (overrides: Partial<AppDependencies> = {}): AppDependencies => ({
  createRenderer: () => ({ setSize: () => undefined, render: () => undefined }),
  search: "",
  ...overrides,
});

describe("mountApp", () => {
  it("shows the microGRASP page, asking for a Bundle", () => {
    const root = document.createElement("div");

    mountApp(root, pageDependencies());

    expect(root.querySelector("h1")?.textContent).toBe("microGRASP");
    expect(root.querySelector("[role=status]")?.textContent).toMatch(/Drop a Bundle/);
    expect(root.querySelector("canvas")).not.toBeNull();
  });

  it("tells the user when the browser cannot draw 3D", () => {
    const root = document.createElement("div");
    const createRenderer = () => {
      throw new Error("Error creating WebGL context.");
    };

    mountApp(root, pageDependencies({ createRenderer, search: "?bundle=talk/cubic.bundle" }));

    expect(root.querySelector("[role=status]")?.textContent).toMatch(/WebGL/);
  });

  it("tells the user when the Bundle in ?bundle= is newer than it understands", async () => {
    const root = document.createElement("div");
    const newerTable = JSON.stringify({ metadata: { bundle_format_version: 99 }, grains: [] });
    const fetchFile: typeof fetch = (input) =>
      Promise.resolve(
        String(input).endsWith("grains.json")
          ? new Response(newerTable)
          : new Response(new Uint8Array(4)),
      );

    mountApp(root, pageDependencies({ search: "?bundle=talk/new.bundle", fetchFile }));

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toMatch(/format version 99, which is newer/);
  });

  it("tells the user how to convert a dropped raw file when the helper is not running", async () => {
    const root = document.createElement("div");
    const noHelper: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    mountApp(root, pageDependencies({ fetchFile: noHelper }));

    dropFiles(root, [new File([new Uint8Array(16)], "cubic.dream3d")]);

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toMatch(/Run `micrograsp serve`.*`micrograsp convert cubic\.dream3d`/);
  });

  it("shows the Microstructure of a dropped raw file that the helper converted", async () => {
    const root = document.createElement("div");
    const requested: string[] = [];
    const helper: typeof fetch = (input) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith(`${HELPER_URL}/convert`)) {
        return Promise.resolve(Response.json({ bundle: "/bundles/abc/", cached: false }));
      }
      const name = url.replace(`${HELPER_URL}/bundles/abc/`, "");
      return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
    };
    mountApp(root, pageDependencies({ fetchFile: helper }));

    dropFiles(root, [new File([new Uint8Array(16)], "synthetic_cubic_24x20x16.dream3d")]);

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toBe("synthetic_cubic_24x20x16.dream3d");
    expect(requested[0]).toBe(`${HELPER_URL}/convert?name=synthetic_cubic_24x20x16.dream3d`);
  });
});

/** Drop files onto element the way a browser does, as file entries of the drop's items. */
function dropFiles(element: HTMLElement, files: File[]): void {
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  const items = files.map((file) => ({
    webkitGetAsEntry: () => ({
      isFile: true,
      file: (resolve: (file: File) => void) => resolve(file),
    }),
  }));
  Object.defineProperty(drop, "dataTransfer", { value: { items } });
  element.dispatchEvent(drop);
}
