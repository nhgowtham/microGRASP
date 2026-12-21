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
  galleryNothingToOpen: "There is no Microstructure here yet: drop or open a Bundle .zip.",
  // Import page
  importHint: "← and → choose a Microstructure, Enter or a click opens it; or drop a Bundle folder or .zip here",
  carouselLabel: "Gallery",
  uploadButton: "Open a Bundle .zip…",
  // The source format of a Gallery card, by the source file's extension.
  sourceFormatNames: {
    tesr: "Neper",
    tess: "Neper",
    dream3d: "DREAM.3D",
    vti: "DAMASK",
    hdf5: "DAMASK",
  } as Readonly<Partial<Record<string, string>>>,
  /** The source format of a Microstructure reconstructed from a folder of EBSD slices. */
  sliceStackFormat: "EBSD slices",
  // EBSD slice-stack upload
  reconstructionFormTitle: (folderName: string, sliceCount: number) =>
    `Reconstruct ${folderName} (${sliceCount} ${sliceCount === 1 ? "slice" : "slices"})`,
  reconstructionFormTitleScans: (name: string) => `Reconstruct ${name} (h5ebsd, one scan per slice)`,
  sliceSpacingLabel: "Slice spacing (µm)",
  thresholdLabel: "Misorientation threshold (°)",
  aboveZero: "Enter a number above 0.",
  reconstructButton: "Reconstruct",
  cancelButton: "Cancel",
  reconstructionSending: "Sending the slices…",
  reconstructionSteps: {
    reconstructing: "Reconstructing…",
    meshing: "Meshing…",
    bundle: "Writing the Bundle…",
  },
  // Visualize page
  pageBack: "Back",
  pageBackTitle: "Back to the Import page (Esc)",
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
  modeBadgeHint: "Hold a V-sign: choose a Mode",
  rehearsalRecording: (misfireCount: number) =>
    `Rehearsal: recording your hands (${misfireCount} misfire${misfireCount === 1 ? "" : "s"} ` +
    `marked). Press M to mark a misfire, K to stop and save.`,
  fullResetRing: "Full reset",
  fullResetButton: "Reset",
  modeCarouselLabel: "Modes",
  // The buttons of a phone or tablet
  modeSwitchLabel: "Mode",
  snapshotButton: "Snapshot",
  putBackButton: "Put back",
  handTrackingToggle: "Use hand tracking",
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
  helperNotRunningForStack: (folderName: string) =>
    `${folderName} is an EBSD slice stack, which the web app cannot reconstruct by itself. Run ` +
    `\`micrograsp serve\` on this computer and drop it again, or reconstruct it with ` +
    `\`micrograsp convert ${folderName} --spacing <µm>\` and drop the Bundle folder.`,
  reconstructionStopped: (folderName: string) =>
    `The Reconstruction of ${folderName} stopped before it finished. Is \`micrograsp serve\` still running?`,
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
  // Tutorial overlay: one step for the pages, one for the Gestures that work in every Mode, then one per Mode.
  tutorialOpen: "Tutorial (H)",
  tutorialSteps: [
    {
      title: "Welcome to microGRASP",
      intro:
        "Hold a hand up to the camera, within about 2 m. Each Pose counts once it has been held " +
        "for a moment. On the Import page, choose a Microstructure from the Gallery; on the " +
        "Visualize page, the Back button, Esc or a thumb swipe left returns here:",
      gestures: [
        ["Swipe left or right", "Move the carousel (← and → keys)"],
        ["Palm push toward the camera", "Open the centred Microstructure on the Visualize page (Enter)"],
      ],
    },
    {
      title: "In every Mode",
      intro: "On the Visualize page, these Gestures work whatever the Mode:",
      gestures: [
        [
          "V-sign, held",
          "Open the Mode carousel (Navigate, Pick, Slice); move the hand sideways to slide the Mode " +
            "you want into the centre and drop the V to choose it; reassembles an Explode but keeps " +
            "pulled-out Grains (V key steps through the Modes)",
        ],
        ["Fist, held", "Freeze the view; open the hand to go on (F key)"],
        ["Fist, made twice quickly", "Reset the camera (I key)"],
        [
          "Both fists, held",
          "Full reset once the ring fills, about 1 s: the view as freshly opened, in Navigate (R key, Reset button)",
        ],
        [
          "Shutter: beside a still open palm, a C or L of thumb and index, the index snapped down onto the thumb",
          "Save a transparent PNG at 2–4× the screen's resolution, on either side of the palm (S key)",
        ],
        [
          "Thumbs left, moved slowly to your left",
          "Back to the Import page (Esc, Back button); not beside a palm held still",
        ],
      ],
    },
    {
      title: "Navigate Mode",
      intro: "Turn and zoom the Microstructure.",
      gestures: [
        ["One open palm, moved", "Orbit the camera; turn the hand to spin the view"],
        ["Two open palms, apart or together", "Zoom in or out"],
      ],
    },
    {
      title: "Pick Mode",
      intro: "Find out about Grains, lay several out, and take the Microstructure apart.",
      gestures: [
        ["Point", "Highlight the Grain under your fingertip (or the mouse)"],
        ["Pinch", "Select only the Highlighted Grain and show its info card (or click); over the background, nothing"],
        ["Pinch and drag", "Pull the Selected Grain out (P key); it stays where you let go"],
        [
          "One open palm held still, pinch and drag with the other hand",
          "Add a Grain and pull it out beside the others (Shift-click, Shift-drag)",
        ],
        ["Little finger only, held", "Put back the last Grain pulled out"],
        ["Two open palms, apart or together", "Explode the Grains, or put them back (E key); not with a palm held still"],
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
