import { describe, expect, it } from "vitest";
import { mountApp } from "./app";

describe("mountApp", () => {
  it("shows an empty microGRASP page", () => {
    const root = document.createElement("div");

    mountApp(root);

    expect(root.querySelector("h1")?.textContent).toBe("microGRASP");
  });
});
