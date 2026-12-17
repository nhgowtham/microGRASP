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
  bundleFileDamaged: (name: string) => `This Bundle is damaged: ${name} does not match its grain table.`,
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
  // Short tags beside an ignored hand's marker
  handIgnoredTooSmallTag: "too far",
  handIgnoredExtraTag: "3rd hand",
  // Mode badge
  modeNames: {
    navigate: "Navigate",
    pick: "Pick",
    slice: "Slice",
  },
  modeBadgeHint: "V-sign: next Mode",
  rehearsalRecording: (misfireCount: number) =>
    `Rehearsal: recording your hands (${misfireCount} misfire${misfireCount === 1 ? "" : "s"} ` +
    `marked). Press M to mark a misfire, R to stop and save.`,
  rehearsalSaved: (fileName: string) => `Rehearsal saved as ${fileName}.`,
  snapshotFailed: (reason: string) => `The snapshot could not be saved (${reason}).`,
  // Reading a rehearsal recording back
  recordingNotRecognised: "This is not a microGRASP hand recording.",
  recordingTooNew: (recordingVersion: number, viewerVersion: number) =>
    `This recording has format version ${recordingVersion}, which is newer than this viewer ` +
    `reads (up to version ${viewerVersion}).`,
  recordingLists: "A recording needs a list of frames and a list of misfires.",
  recordingFrameFields: "Every frame in a recording needs timeMs, imageAspect and hands.",
  recordingHandLandmarks: (landmarkCount: number) =>
    `Every hand in a recording must have ${landmarkCount} landmarks.`,
  recordingLandmarkNumbers: "Every landmark in a recording must be three numbers [x, y, z].",
  recordingMisfireTime: "Every misfire in a recording needs a timeMs.",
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
  // Grain info card
  grainCardTitle: (grainId: number) => `Grain ${grainId}`,
  grainCardPhase: "Phase",
  grainCardPhaseValue: (phase: number, laueGroup: string) => `${phase} (${laueGroup})`,
  grainCardEuler: "Euler angles",
  grainCardEulerValue: (phi1Deg: string, bigPhiDeg: string, phi2Deg: string) =>
    `${phi1Deg}°, ${bigPhiDeg}°, ${phi2Deg}°`,
  grainCardVolume: "Volume",
  grainCardVolumeValue: (volumeUm3: string) => `${volumeUm3} µm³`,
  grainCardDiameter: "Equivalent diameter",
  grainCardDiameterValue: (diameterUm: string) => `${diameterUm} µm`,
  grainCardNeighbours: "Neighbours",
  grainCardIpfCaption: (sampleAxis: string) => `IPF ${sampleAxis}`,
  // Tutorial overlay: one step per Mode, after one for the Gestures that work in every Mode.
  tutorialOpen: "Tutorial (H)",
  tutorialSteps: [
    {
      title: "Welcome to microGRASP",
      intro:
        "Hold a hand up to the camera, within about 2 m. Each Pose counts once it has been held " +
        "for a moment. These Gestures work in every Mode:",
      gestures: [
        ["V-sign", "Next Mode: Navigate, Pick, Slice, then Navigate again; puts the Grains back (V key)"],
        ["Fist, held", "Freeze the view; open the hand to go on (F key)"],
        ["Fist, made twice quickly", "Reset the camera (I key)"],
        ["Thumbs up", "Save a snapshot of the view (S key)"],
      ],
    },
    {
      title: "Navigate Mode",
      intro: "Turn and zoom the Microstructure, and step through the Gallery.",
      gestures: [
        ["One open palm, moved", "Orbit the camera; turn the hand to spin the view"],
        ["Two open palms, apart or together", "Zoom in or out"],
        ["Quick sweep of an open palm", "Next or previous Microstructure (arrow keys)"],
      ],
    },
    {
      title: "Pick Mode",
      intro: "Find out about one Grain, and take the Microstructure apart.",
      gestures: [
        ["Point", "Highlight the Grain under your fingertip (or the mouse)"],
        ["Pinch", "Select the Highlighted Grain and show its info card (or click); over the background, nothing"],
        ["Pinch and drag", "Pull the Selected Grain out (P key)"],
        ["Little finger only, held", "Deselect the Selected Grain; it goes back in its place"],
        ["Two open palms, apart or together", "Explode the Grains, or put them back (E key)"],
      ],
    },
    {
      title: "Slice Mode",
      intro: "Move a Slice plane through the Microstructure and see its Grains on the Cap.",
      gestures: [
        ["One open palm, raised or lowered", "Move the Slice plane (↑ and ↓ keys)"],
        ["One open palm, tilted", "Turn the Slice plane to the next sample axis (T key)"],
      ],
    },
  ],
  tutorialStepCount: (step: number, count: number) => `${step} of ${count}`,
  tutorialKeys: "Enter or → next, ← back, Esc skip",
  tutorialBack: "Back",
  tutorialNext: "Next",
  tutorialDone: "Done",
  tutorialSkip: "Skip",
  tutorialGestureCard: "Print the gesture card",
} as const;
