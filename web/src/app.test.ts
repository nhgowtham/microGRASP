/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";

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
