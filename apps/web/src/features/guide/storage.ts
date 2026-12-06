import {
  DEMO_VIEWER_START_STEP,
  TRACK_STEP_COUNTS,
  type DemoGuideState,
  type GuideEventName,
  type GuidePauseNotice,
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

export type DemoRouteTransition =
  | { kind: "stay"; stepIndex: number }
  | { kind: "advance"; stepIndex: number }
  | { kind: "pause"; resumeStepIndex: number; crossedToViewer: boolean };

/**
 * Explicit route-transition rules for the Demo track (no "smart sync" chasing the user):
 * - Library -> Viewer advances ONLY from the handoff beat (Beat 3, `DEMO_VIEWER_START_STEP - 1`).
 *   Opening a paper earlier (Beats 1–2) auto-pauses so the Viewer opens cleanly, offering Resume at Beat 4.
 * - Viewer -> Library mid-Chapter-2 auto-pauses cleanly rather than dragging the user back to Beat 3.
 * - Leaving Library/Viewer (e.g. opening an Article) auto-pauses cleanly.
 */
export function resolveDemoRouteTransition(
  stepIndex: number,
  route: GuideScope | "other",
): DemoRouteTransition {
  if (route === "viewer") {
    if (stepIndex === DEMO_VIEWER_START_STEP - 1) {
      return { kind: "advance", stepIndex: DEMO_VIEWER_START_STEP };
    }
    if (stepIndex >= DEMO_VIEWER_START_STEP) {
      return { kind: "stay", stepIndex: clampTrackStep("demo", stepIndex) };
    }
    return {
      kind: "pause",
      resumeStepIndex: DEMO_VIEWER_START_STEP,
      crossedToViewer: true,
    };
  }

  if (route === "library") {
    if (stepIndex < DEMO_VIEWER_START_STEP) {
      return { kind: "stay", stepIndex: clampTrackStep("demo", stepIndex) };
    }
    return {
      kind: "pause",
      resumeStepIndex: DEMO_VIEWER_START_STEP - 1,
      crossedToViewer: false,
    };
  }

  return {
    kind: "pause",
    resumeStepIndex:
      stepIndex < DEMO_VIEWER_START_STEP
        ? clampTrackStep("demo", stepIndex)
        : DEMO_VIEWER_START_STEP - 1,
    crossedToViewer: false,
  };
}

/** True when a saved in-progress demo session belongs to the current route (safe to resume on reload). */
export function shouldResumeSavedDemoOnRoute(
  saved: DemoGuideState,
  route: GuideScope,
): boolean {
  if (!saved.active || saved.dismissed || saved.completed) return false;
  if (route === "library") return saved.stepIndex < DEMO_VIEWER_START_STEP;
  return saved.stepIndex >= DEMO_VIEWER_START_STEP;
}

const EXPECTED_PANEL_BY_STEP: Record<string, string> = {
  "demo-4-ai": "ai",
  "demo-5-annotate": "annotations",
  "demo-6-notes": "notes",
  "new-viewer-2-ai": "ai",
  "new-viewer-3-notes": "notes",
};

const COMFORT_STEPS = new Set(["demo-7-comfort", "new-viewer-4-comfort"]);

/**
 * Decides whether a user-initiated domain event means the user went off-script for the current beat
 * and the tour should auto-pause instead of hovering out of sync.
 */
export function shouldAutoPauseOnEvent(
  stepId: string,
  event: GuideEventName,
  payload?: unknown,
): boolean {
  switch (event) {
    case "offscript-action":
    case "ai-input-engaged":
    case "note-edited":
      return true;
    case "focus-mode-entered":
    case "export-opened":
      return !COMFORT_STEPS.has(stepId);
    case "upload-started":
      return stepId !== "new-lib-1-upload";
    case "new-folder-opened":
    case "sidebar-navigated":
      return stepId !== "new-lib-2-organize";
    case "inspector-opened":
      return stepId !== "demo-1-archive";
    case "search-submitted":
      return stepId !== "demo-2-search" && stepId !== "new-lib-3-search";
    case "panel-switched": {
      const expected = EXPECTED_PANEL_BY_STEP[stepId];
      const tab =
        payload && typeof payload === "object" && "tab" in payload
          ? (payload as { tab?: unknown }).tab
          : undefined;
      return !expected || tab !== expected;
    }
    case "panel-closed":
      return Boolean(EXPECTED_PANEL_BY_STEP[stepId]);
    default:
      return false;
  }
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

/** A pause callout belongs to the route where it appeared; navigating elsewhere clears it. */
export function shouldKeepPauseNoticeOnRoute(
  notice: Pick<GuidePauseNotice, "originPathname">,
  pathname: string,
): boolean {
  return notice.originPathname === pathname;
}

/**
 * Computes the remaining auto-dismiss delay after a user pauses the callout via hover/focus:
 * never cuts the original countdown short on a quick hover, and gives at least `graceMs`
 * when leaving late in the countdown.
 */
export function nextPauseCalloutRemainingMs(
  remainingMs: number,
  elapsedMs: number,
  graceMs: number,
): number {
  const safeElapsed = Math.max(0, elapsedMs);
  return Math.max(graceMs, remainingMs - safeElapsed);
}
