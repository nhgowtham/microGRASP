// @vitest-environment node
/// <reference types="node" />
// Bundle seam: the Grain meshes Convert writes (scene.glb of the fixture Bundle, which
// tests/test_bundle_fixture.py keeps equal to a fresh conversion) are valid glTF 2.0 by the
// Khronos glTF validator, as #5 asks.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateBytes } from "gltf-validator";
import { describe, expect, it } from "vitest";

const SCENE = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/scene.glb", import.meta.url),
);

describe("a Bundle's scene.glb", () => {
  it("has no errors or warnings in the Khronos glTF validator", async () => {
    const report = await validateBytes(new Uint8Array(readFileSync(SCENE)));

    // The validator cannot look inside EXT_meshopt_compression streams and says so as an info;
    // the decoded meshes are checked by tests/test_convert_meshes.py.
    expect(report.issues.messages.filter(({ severity }) => severity <= 1)).toEqual([]);
    expect(report.issues.numErrors).toBe(0);
    expect(report.issues.numWarnings).toBe(0);
  });
});
