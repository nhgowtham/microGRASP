import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative asset URLs: the page is served from /microGRASP/ on GitHub Pages
  // and from a local folder in the desktop build.
  base: "./",
  test: {
    environment: "jsdom",
  },
});
