import {
  TRACK_STEP_COUNTS,
  type DemoGuideState,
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
