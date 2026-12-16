/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { HELPER_URL } from "./helper";

// jsdom gives modules an http: import.meta.url, so the fixture is found from web/, where vitest runs.
const FIXTURE_DIR = resolve("../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle") + "/";

/** A fetch that serves the fixture Bundle (one cubic phase) for any URL. */
const fixtureFetch: typeof fetch = (input) => {
  const name = String(input).slice(String(input).lastIndexOf("/") + 1);
  return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
};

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

describe("the legend", () => {
  it("follows the colour-mode key through all five modes, with the IPF key always shown", async () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies({ search: "?bundle=talk/cubic.bundle", fetchFile: fixtureFetch }));
    await expect.poll(() => root.querySelector("[role=status]")?.textContent).toMatch(/dream3d/);
    const legend = (): string => root.querySelector(".legend")?.textContent ?? "";
    const ipfKeyCaption = (): string =>
      [...root.querySelectorAll(".legend figure")]
        .filter((figure) => figure.querySelector("img")?.getAttribute("src")?.includes("m-3m"))
        .map((figure) => figure.textContent)
        .join();

    const seen: { legend: string; key: string }[] = [];
    for (let press = 0; press < 5; press += 1) {
      seen.push({ legend: legend(), key: ipfKeyCaption() });
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
    }

    expect(seen.map(({ legend }) => legend)).toEqual([
      expect.stringMatching(/IPF Z.*sample Z/),
      expect.stringMatching(/Phase.*Phase 1/),
      expect.stringMatching(/Random/),
      expect.stringMatching(/IPF X.*sample X/),
      expect.stringMatching(/IPF Y.*sample Y/),
    ]);
    for (const { key } of seen) {
      expect(key).toMatch(/IPF key.*m-3m/);
    }
  });
});

/** Drop files onto element the way a browser does, as file entries of the drop's items. */
function dropFiles(element: HTMLElement, files: File[]): void {
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  const items = files.map((file) => ({
    webkitGetAsEntry: () => ({
      isFile: true,
      file: (deliver: (file: File) => void) => deliver(file),
    }),
  }));
  Object.defineProperty(drop, "dataTransfer", { value: { items } });
  element.dispatchEvent(drop);
}
