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
  bundleUnreadable: (reason: string) => `Could not open this Bundle: ${reason}`,
  helperNotRunning: (fileName: string) =>
    `${fileName} is a raw file, which the web app cannot read by itself. Run \`micrograsp serve\` ` +
    `on this computer and drop it again, or convert it to a Bundle with ` +
    `\`micrograsp convert ${fileName}\` and drop the Bundle folder.`,
  helperRefused: (fileName: string, reason: string) => `Could not convert ${fileName}: ${reason}`,
} as const;
