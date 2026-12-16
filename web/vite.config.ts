import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative asset URLs, so the built page works from any sub-path or local
  // folder (e.g. the desktop build).
  base: "./",
  test: {
    environment: "jsdom",
  },
});
