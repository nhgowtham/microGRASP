import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";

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
