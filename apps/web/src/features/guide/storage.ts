import {
  DEMO_VIEWER_START_STEP,
  TRACK_STEP_COUNTS,
  type DemoGuideState,
  type GuideScope,
  type GuideTrackId,
  type RealUserGuideState,
} from "./types";

/** Lightweight sessionStorage handoff set by LoginPage when clicking "Try the demo". */
export const GUIDE_PENDING_STORAGE_KEY = "pp-guide-pending";

/** Session-scoped persistence for the demo account's interactive tour. */
export const DEMO_GUIDE_STORAGE_KEY = "pp-guide:demo:v1";

/** Persistent per-user state key for real OAuth accounts. */
export function realUserGuideKey(userId: number): string {
  return `pp-guide:v1:${userId}`;
}

export const DEFAULT_REAL_USER_STATE: RealUserGuideState = {
  libraryDone: false,
  viewerDone: false,
  dismissed: false,
};

export const DEFAULT_DEMO_STATE: DemoGuideState = {
  active: false,
  stepIndex: 0,
  completed: false,
  dismissed: false,
};

export function readRealUserGuideState(
  userId: number,
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): RealUserGuideState {
  if (!storage) return { ...DEFAULT_REAL_USER_STATE };
  try {
    const raw = storage.getItem(realUserGuideKey(userId));
    if (!raw) return { ...DEFAULT_REAL_USER_STATE };
    const parsed = JSON.parse(raw) as Partial<RealUserGuideState>;
    return {
      libraryDone: Boolean(parsed.libraryDone),
      viewerDone: Boolean(parsed.viewerDone),
      dismissed: Boolean(parsed.dismissed),
    };
  } catch {
    return { ...DEFAULT_REAL_USER_STATE };
  }
}

export function writeRealUserGuideState(
  userId: number,
  state: RealUserGuideState,
  storage: Pick<Storage, "setItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(realUserGuideKey(userId), JSON.stringify(state));
  } catch {
    /* ignore quota/private-mode storage errors */
  }
}

export function readDemoGuideState(
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.sessionStorage : null,
): DemoGuideState {
  if (!storage) return { ...DEFAULT_DEMO_STATE };
  try {
    const raw = storage.getItem(DEMO_GUIDE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DEMO_STATE };
    const parsed = JSON.parse(raw) as Partial<DemoGuideState>;
    const rawStep = typeof parsed.stepIndex === "number" && Number.isInteger(parsed.stepIndex) ? parsed.stepIndex : 0;
    const stepIndex = Math.max(0, Math.min(TRACK_STEP_COUNTS.demo - 1, rawStep));
    return {
      active: Boolean(parsed.active),
      stepIndex,
      completed: Boolean(parsed.completed),
      dismissed: Boolean(parsed.dismissed),
    };
  } catch {
    return { ...DEFAULT_DEMO_STATE };
  }
}

export function writeDemoGuideState(
  state: DemoGuideState,
  storage: Pick<Storage, "setItem"> | null = typeof window !== "undefined" ? window.sessionStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(DEMO_GUIDE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage errors */
  }
}

export function consumePendingDemoGuide(
  storage: Pick<Storage, "getItem" | "removeItem"> | null = typeof window !== "undefined" ? window.sessionStorage : null,
): boolean {
  if (!storage) return false;
  try {
    const val = storage.getItem(GUIDE_PENDING_STORAGE_KEY);
    if (val === "demo") {
      storage.removeItem(GUIDE_PENDING_STORAGE_KEY);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function shouldAutoStartNewUserLibrary(
  state: RealUserGuideState,
  docCount: number,
  folderCount: number,
): boolean {
  return !state.dismissed && !state.libraryDone && docCount === 0 && folderCount === 0;
}

export function shouldAutoStartNewUserViewer(state: RealUserGuideState): boolean {
  return !state.dismissed && !state.viewerDone;
}

export function clampTrackStep(track: GuideTrackId, index: number): number {
  const total = TRACK_STEP_COUNTS[track];
  return Math.max(0, Math.min(total - 1, index));
}

export type NextStepResult =
  | { kind: "open-flagship" }
  | { kind: "complete" }
  | { kind: "step"; stepIndex: number };

export function computeNextGuideStep(
  track: GuideTrackId,
  stepIndex: number,
  onLibrary: boolean,
): NextStepResult {
  if (track === "demo" && onLibrary && stepIndex === DEMO_VIEWER_START_STEP - 1) {
    return { kind: "open-flagship" };
  }
  if (stepIndex >= TRACK_STEP_COUNTS[track] - 1) {
    return { kind: "complete" };
  }
  return { kind: "step", stepIndex: stepIndex + 1 };
}

export function computePrevGuideStep(
  track: GuideTrackId,
  stepIndex: number,
  onViewer: boolean,
): number | null {
  const minStep = track === "demo" && onViewer ? DEMO_VIEWER_START_STEP : 0;
  if (stepIndex <= minStep) return null;
  return stepIndex - 1;
}

export function syncDemoStepForRoute(
  stepIndex: number,
  route: GuideScope,
): number {
  if (route === "library" && stepIndex >= DEMO_VIEWER_START_STEP) {
    return DEMO_VIEWER_START_STEP - 1;
  }
  if (route === "viewer" && stepIndex < DEMO_VIEWER_START_STEP) {
    return DEMO_VIEWER_START_STEP;
  }
  return clampTrackStep("demo", stepIndex);
}

export function resolveManualGuideStart(
  isDemo: boolean,
  scope: GuideScope,
): { track: GuideTrackId; stepIndex: number } {
  if (isDemo) {
    return {
      track: "demo",
      stepIndex: scope === "viewer" ? DEMO_VIEWER_START_STEP : 0,
    };
  }
  return {
    track: scope === "viewer" ? "new-user-viewer" : "new-user-library",
    stepIndex: 0,
  };
}

export function nextRealUserStateAfterComplete(
  existing: RealUserGuideState,
  finishedTrack: GuideTrackId | null,
): RealUserGuideState {
  if (finishedTrack === "new-user-library") {
    return { ...existing, libraryDone: true };
  }
  if (finishedTrack === "new-user-viewer") {
    return { ...existing, viewerDone: true };
  }
  return existing;
}

export function nextRealUserStateAfterDismiss(
  existing: RealUserGuideState,
): RealUserGuideState {
  return { ...existing, dismissed: true };
}

export function nextRealUserStateAfterRestart(
  existing: RealUserGuideState,
): RealUserGuideState {
  return existing.dismissed ? { ...existing, dismissed: false } : existing;
}
