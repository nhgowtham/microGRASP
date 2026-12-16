/** All on-screen text, kept in one place so other languages can be added later. */
export const strings = {
  appName: "microGRASP",
  dropHint: "Drop a Bundle folder or .zip here, or open one with ?bundle=<url>",
  droppedBundle: "the dropped Bundle",
  loading: (name: string) => `Opening ${name}…`,
  bundleTooNew: (bundleVersion: number, viewerVersion: number) =>
    `This Bundle has format version ${bundleVersion}, which is newer than this viewer understands ` +
    `(up to version ${viewerVersion}). Open it in a newer microGRASP, or convert the source file ` +
    `again with this version.`,
  bundleFileMissing: (name: string) => `This is not a complete Bundle: ${name} is missing.`,
  bundleFetchFailed: (url: string, status: number) => `Could not download ${url} (HTTP ${status}).`,
  webglUnavailable: (reason: string) =>
    `This browser cannot draw 3D graphics (WebGL is not available): ${reason}`,
  galleryTooNew: (galleryVersion: number, viewerVersion: number) =>
    `This Gallery has format version ${galleryVersion}, which is newer than this viewer ` +
    `understands (up to version ${viewerVersion}). Open it in a newer microGRASP.`,
  galleryEmpty: (url: string) => `The Gallery ${url} lists no Bundles.`,
  nextMicrostructure: "the next Microstructure",
  previousMicrostructure: "the previous Microstructure",
  galleryPosition: (sourceFile: string, position: number, size: number) =>
    `${sourceFile} (${position} of ${size}; arrow keys for the next or previous one)`,
  bundleUnreadable: (reason: string) => `Could not open this Bundle: ${reason}`,
} as const;
