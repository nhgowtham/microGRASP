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
  cameraRefused:
    "Camera access was refused, so hand tracking is off. The mouse still works; allow the " +
    "camera for this page and reload to use your hands.",
  noCamera: "No camera was found, so hand tracking is off. The mouse still works.",
  trackerFailed: (reason: string) =>
    `Hand tracking could not start (${reason}). The mouse still works.`,
  handIgnoredTooSmall: "Hand ignored: too far from the camera",
  handIgnoredExtra: "Hand ignored: only two hands count",
  rehearsalRecording: (misfireCount: number) =>
    `Rehearsal: recording your hands (${misfireCount} misfire${misfireCount === 1 ? "" : "s"} ` +
    `marked). Press M to mark a misfire, R to stop and save.`,
  rehearsalSaved: (fileName: string) => `Rehearsal saved as ${fileName}.`,
  bundleUnreadable: (reason: string) => `Could not open this Bundle: ${reason}`,
  helperNotRunning: (fileName: string) =>
    `${fileName} is a raw file, which the web app cannot read by itself. Run \`micrograsp serve\` ` +
    `on this computer and drop it again, or convert it to a Bundle with ` +
    `\`micrograsp convert ${fileName}\` and drop the Bundle folder.`,
  helperRefused: (fileName: string, reason: string) => `Could not convert ${fileName}: ${reason}`,
  // Legend and IPF key
  colourModeNames: {
    ipfX: "IPF X",
    ipfY: "IPF Y",
    ipfZ: "IPF Z",
    phase: "Phase",
    random: "Random",
  },
  legendTitle: (colourModeName: string) => `Colour: ${colourModeName}`,
  ipfLegendNote: (sampleAxis: string) =>
    `Each Grain shows the crystal direction parallel to the sample ${sampleAxis} axis.`,
  phaseLabel: (phase: number, laueGroup: string) => `Phase ${phase} (${laueGroup})`,
  randomLegendNote: "Random colours, only to tell neighbouring Grains apart.",
  ipfKeyCaption: (laueGroup: string) => `IPF key, Laue group ${laueGroup}`,
  colourModeKeyHint: "Press C to change the colouring.",
} as const;
