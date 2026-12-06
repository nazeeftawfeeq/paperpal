/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";

import { useUser } from "../../contexts/useUser";
import {
  clampTrackStep,
  computeNextGuideStep,
  computePrevGuideStep,
  consumePendingDemoGuide,
  nextRealUserStateAfterComplete,
  nextRealUserStateAfterDismiss,
  nextRealUserStateAfterRestart,
  readDemoGuideState,
  readRealUserGuideState,
  resolveDemoRouteTransition,
  resolveManualGuideStart,
  shouldAutoPauseOnEvent,
  shouldAutoStartNewUserLibrary,
  shouldAutoStartNewUserViewer,
  shouldKeepPauseNoticeOnRoute,
  shouldResumeSavedDemoOnRoute,
  writeDemoGuideState,
  writeRealUserGuideState,
} from "./storage";
import {
  DEMO_VIEWER_START_STEP,
  INITIAL_RUNTIME_INFO,
  TRACK_STEP_IDS,
  type GuideActionsMap,
  type GuideEventListener,
  type GuideEventMap,
  type GuideEventName,
  type GuidePauseNotice,
  type GuideRuntimeInfo,
  type GuideScope,
  type GuideTrackId,
} from "./types";

// ---------------------------------------------------------------------------
// Module-level zero-overhead pub/sub event bus & action bridge
// (Zero React subscriptions or re-renders when no guide is active.)
// ---------------------------------------------------------------------------

const eventListeners = new Set<GuideEventListener>();
let programmaticDepth = 0;

/**
 * Runs a guide-initiated UI action (e.g. auto-opening a panel or triggering the demo search)
 * so synchronous domain events fired inside it never trigger off-script auto-pause.
 */
export function runGuideProgrammatic<T>(fn: () => T): T {
  programmaticDepth += 1;
  try {
    return fn();
  } finally {
    programmaticDepth = Math.max(0, programmaticDepth - 1);
  }
}

export function isGuideProgrammatic(): boolean {
  return programmaticDepth > 0;
}

export function emitGuideEvent<K extends GuideEventName>(
  event: K,
  ...args: GuideEventMap[K] extends undefined ? [payload?: GuideEventMap[K]] : [payload: GuideEventMap[K]]
): void {
  if (eventListeners.size === 0) return;
  const payload = args[0] as GuideEventMap[K];
  for (const listener of eventListeners) {
    try {
      listener(event, payload);
    } catch {
      /* isolate guide listener errors from app interactions */
    }
  }
}

export function subscribeGuideEvents(listener: GuideEventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

const actionsRegistry: Partial<GuideActionsMap> = {};

export function registerGuideActions<S extends GuideScope>(
  scope: S,
  actions: GuideActionsMap[S],
): () => void {
  actionsRegistry[scope] = actions;
  return () => {
    if (actionsRegistry[scope] === actions) {
      delete actionsRegistry[scope];
    }
  };
}

export function getGuideActions<S extends GuideScope>(scope: S): GuideActionsMap[S] | undefined {
  return actionsRegistry[scope];
}

// ---------------------------------------------------------------------------
// GuideContext — minimal always-mounted provider (~1.8 kB)
// Does NOT import tracks.ts or GuideOverlay.tsx so both stay in the lazy chunk.
// ---------------------------------------------------------------------------

/** A tour offered instead of started (phones): a small "Take the tour" prompt the user accepts. */
export interface GuideOffer {
  track: GuideTrackId;
  stepIndex: number;
}

export interface GuideContextValue {
  activeTrack: GuideTrackId | null;
  stepIndex: number;
  /** True when the guide overlay should mount on the current route. */
  overlayVisible: boolean;
  /** The tour offered on a phone in place of starting it (null when none or a tour is running). */
  offer: GuideOffer | null;
  acceptOffer: () => void;
  declineOffer: () => void;
  /** Short-lived pause notice anchored near the page's ? help button with 1-click Resume. */
  pauseNotice: GuidePauseNotice | null;
  resumeFromPause: () => void;
  clearPauseNotice: () => void;
  /** Interactive tour tasks completed during the current tour run (persists across Back/Next & Resume). */
  completedTasks: ReadonlySet<string>;
  markTaskCompleted: (taskId: string) => void;
  runtime: GuideRuntimeInfo;
  updateRuntime: (patch: Partial<GuideRuntimeInfo>) => void;
  startGuide: (preferredScope?: GuideScope) => void;
  nextStep: () => void;
  prevStep: () => void;
  goToStep: (index: number) => void;
  dismissGuide: (silent?: boolean) => void;
  completeGuide: () => void;
}

const GuideContext = createContext<GuideContextValue | null>(null);

function isLibraryPath(pathname: string): boolean {
  return pathname === "/library" || pathname.startsWith("/library/");
}

function isViewerPath(pathname: string): boolean {
  return pathname.startsWith("/doc/");
}

/** Phones (< 768 px) get a "Take the tour" offer instead of a tour that starts by itself. */
function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(max-width: 767px)").matches);
}

export function GuideProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemo } = useUser();
  const location = useLocation();
  const pathname = location.pathname;
  const onLibrary = isLibraryPath(pathname);
  const onViewer = isViewerPath(pathname);

  const [activeTrack, setActiveTrack] = useState<GuideTrackId | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [runtime, setRuntime] = useState<GuideRuntimeInfo>(INITIAL_RUNTIME_INFO);
  const [offer, setOffer] = useState<GuideOffer | null>(null);
  const [pauseNotice, setPauseNotice] = useState<GuidePauseNotice | null>(null);
  const [completedTasks, setCompletedTasks] = useState<ReadonlySet<string>>(() => new Set());

  const markTaskCompleted = useCallback((taskId: string) => {
    setCompletedTasks((prev) => {
      if (prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.add(taskId);
      return next;
    });
  }, []);

  const prevUserIdRef = useRef<number | null>(null);
  const autoCheckedLibraryRef = useRef<number | null>(null);
  const autoCheckedViewerRef = useRef<number | null>(null);
  const libraryAnchorPathRef = useRef<string | null>(null);
  const pauseNoticeSeqRef = useRef(0);

  const updateRuntime = useCallback((patch: Partial<GuideRuntimeInfo>) => {
    setRuntime((prev) => {
      let changed = false;
      for (const k of Object.keys(patch) as (keyof GuideRuntimeInfo)[]) {
        if (prev[k] !== patch[k]) {
          changed = true;
          break;
        }
      }
      return changed ? { ...prev, ...patch } : prev;
    });
  }, []);

  const pauseGuide = useCallback(
    (
      reason: "auto" | "manual" = "manual",
      opts?: {
        silent?: boolean;
        resumeTrackOverride?: GuideTrackId;
        resumeStepOverride?: number;
        crossedToViewer?: boolean;
      },
    ) => {
      if (!activeTrack) return;
      const resumeTrack = opts?.resumeTrackOverride ?? activeTrack;
      const resumeStepIndex = clampTrackStep(
        resumeTrack,
        opts?.resumeStepOverride ?? stepIndex,
      );

      setActiveTrack(null);
      setStepIndex(0);
      libraryAnchorPathRef.current = null;

      if (currentUser) {
        if (isDemo) {
          writeDemoGuideState({
            active: false,
            stepIndex: resumeStepIndex,
            completed: false,
            dismissed: true,
          });
        } else {
          const existing = readRealUserGuideState(currentUser.id);
          writeRealUserGuideState(currentUser.id, nextRealUserStateAfterDismiss(existing));
        }
      }

      if (!opts?.silent) {
        pauseNoticeSeqRef.current += 1;
        setPauseNotice({
          id: pauseNoticeSeqRef.current,
          reason,
          resumeTrack,
          resumeStepIndex,
          originPathname: pathname,
          crossedToViewer: opts?.crossedToViewer,
        });
      }
    },
    [activeTrack, currentUser, isDemo, pathname, stepIndex],
  );

  // Reset guide state whenever the authenticated user changes or logs out.
  useEffect(() => {
    const uid = currentUser?.id ?? null;
    if (prevUserIdRef.current !== uid) {
      prevUserIdRef.current = uid;
      autoCheckedLibraryRef.current = null;
      autoCheckedViewerRef.current = null;
      libraryAnchorPathRef.current = null;
      setActiveTrack(null);
      setStepIndex(0);
      setRuntime(INITIAL_RUNTIME_INFO);
      setOffer(null);
      setPauseNotice(null);
      setCompletedTasks(new Set());
    }
  }, [currentUser?.id]);

  // An offer belongs to the page it was made on: leaving the Library or the Viewer withdraws it.
  useEffect(() => {
    setOffer(null);
  }, [onLibrary, onViewer]);

  // A pause notice belongs to the exact route where it appeared: navigating elsewhere clears it
  // immediately without touching a fresh notice created for the new route (e.g. crossedToViewer).
  useEffect(() => {
    setPauseNotice((prev) =>
      prev && !shouldKeepPauseNoticeOnRoute(prev, pathname) ? null : prev,
    );
  }, [pathname]);

  // Clear viewer runtime fields when navigating away from /doc/*.
  useEffect(() => {
    if (!onViewer) {
      updateRuntime({
        viewerDocId: null,
        viewerDocTitle: null,
        viewerDocFile: null,
        viewerProcessingStatus: null,
        viewerReady: false,
        viewerHasConversation: null,
        viewerNotesLoaded: false,
        viewerPhoneSheetOpen: false,
        viewerTheme: null,
        viewerFocusMode: false,
      });
    }
  }, [onViewer, updateRuntime]);

  // Demo track auto-start & strict route-transition rules (no smart-sync chasing).
  useEffect(() => {
    if (!currentUser || !isDemo) return;
    const currentRoute: GuideScope | "other" = onViewer
      ? "viewer"
      : onLibrary
        ? "library"
        : "other";

    if (onLibrary && consumePendingDemoGuide()) {
      setPauseNotice(null);
      setCompletedTasks(new Set());
      if (isPhoneViewport()) {
        setOffer({ track: "demo", stepIndex: 0 });
        return;
      }
      libraryAnchorPathRef.current = pathname;
      setActiveTrack("demo");
      setStepIndex(0);
      writeDemoGuideState({ active: true, stepIndex: 0, completed: false, dismissed: false });
      return;
    }

    if (activeTrack === "demo") {
      const transition = resolveDemoRouteTransition(stepIndex, currentRoute);
      if (transition.kind === "advance") {
        libraryAnchorPathRef.current = null;
        setStepIndex(transition.stepIndex);
        writeDemoGuideState({
          active: true,
          stepIndex: transition.stepIndex,
          completed: false,
          dismissed: false,
        });
        return;
      }
      if (transition.kind === "pause") {
        pauseGuide("auto", {
          resumeTrackOverride: "demo",
          resumeStepOverride: transition.resumeStepIndex,
          crossedToViewer: transition.crossedToViewer,
        });
        return;
      }
      // Still on Library: navigating into a folder or another view (e.g. /library/f/123) is off-script.
      if (onLibrary) {
        if (libraryAnchorPathRef.current === null) {
          libraryAnchorPathRef.current = pathname;
        } else if (libraryAnchorPathRef.current !== pathname) {
          pauseGuide("auto");
        }
      }
      return;
    }

    // Resume an in-progress demo session across a reload only when its saved step fits this route.
    if (activeTrack === null && (currentRoute === "library" || currentRoute === "viewer")) {
      const saved = readDemoGuideState();
      if (shouldResumeSavedDemoOnRoute(saved, currentRoute)) {
        if (currentRoute === "library") libraryAnchorPathRef.current = pathname;
        setActiveTrack("demo");
        setStepIndex(saved.stepIndex);
      }
    }
  }, [activeTrack, currentUser, isDemo, onLibrary, onViewer, pathname, pauseGuide, stepIndex]);

  // Real user Track B auto-start & off-route auto-pause.
  useEffect(() => {
    if (!currentUser || isDemo) return;
    const uid = currentUser.id;

    if (onLibrary) {
      if (activeTrack === "new-user-viewer") {
        pauseGuide("auto", {
          resumeTrackOverride: "new-user-library",
          resumeStepOverride: 0,
        });
        return;
      }

      if (activeTrack === "new-user-library") {
        if (libraryAnchorPathRef.current === null) {
          libraryAnchorPathRef.current = pathname;
        } else if (libraryAnchorPathRef.current !== pathname) {
          const stepId = TRACK_STEP_IDS["new-user-library"][stepIndex];
          if (stepId === "new-lib-2-organize") {
            // Beat 2 invites exploring sidebar views & folders — keep the tour running and celebrate.
            libraryAnchorPathRef.current = pathname;
            emitGuideEvent("sidebar-navigated", { pathname });
          } else {
            pauseGuide("auto");
          }
        }
        return;
      }

      // Only auto-start on root /library once the index has loaded with 0 docs & 0 folders.
      if (
        pathname === "/library" &&
        runtime.libraryLoaded &&
        activeTrack === null &&
        autoCheckedLibraryRef.current !== uid
      ) {
        autoCheckedLibraryRef.current = uid;
        const saved = readRealUserGuideState(uid);
        if (shouldAutoStartNewUserLibrary(saved, runtime.libraryDocCount, runtime.libraryFolderCount)) {
          if (isPhoneViewport()) {
            setOffer({ track: "new-user-library", stepIndex: 0 });
          } else {
            libraryAnchorPathRef.current = pathname;
            setActiveTrack("new-user-library");
            setStepIndex(0);
          }
        }
      }
      return;
    }

    if (onViewer) {
      if (activeTrack === "new-user-library") {
        libraryAnchorPathRef.current = null;
        const saved = readRealUserGuideState(uid);
        const nextSaved = { ...saved, libraryDone: true };
        writeRealUserGuideState(uid, nextSaved);
        if (shouldAutoStartNewUserViewer(nextSaved)) {
          setActiveTrack("new-user-viewer");
          setStepIndex(0);
        } else {
          setActiveTrack(null);
          setStepIndex(0);
        }
        return;
      }

      if (
        runtime.viewerDocId !== null &&
        activeTrack === null &&
        autoCheckedViewerRef.current !== uid
      ) {
        autoCheckedViewerRef.current = uid;
        const saved = readRealUserGuideState(uid);
        if (shouldAutoStartNewUserViewer(saved)) {
          if (isPhoneViewport()) {
            setOffer({ track: "new-user-viewer", stepIndex: 0 });
          } else {
            setActiveTrack("new-user-viewer");
            setStepIndex(0);
          }
        }
      }
      return;
    }

    // Left Library and Viewer (e.g. opened an Article / Settings) while a real-user guide was active.
    if (activeTrack !== null) {
      pauseGuide("auto");
    }
  }, [
    activeTrack,
    currentUser,
    isDemo,
    onLibrary,
    onViewer,
    pathname,
    pauseGuide,
    runtime.libraryDocCount,
    runtime.libraryFolderCount,
    runtime.libraryLoaded,
    runtime.viewerDocId,
    stepIndex,
  ]);

  // Auto-pause whenever the user performs a clear off-script domain action while a guide is active.
  useEffect(() => {
    if (!activeTrack) return;
    const stepId = TRACK_STEP_IDS[activeTrack][stepIndex];
    if (!stepId) return;

    return subscribeGuideEvents((event, payload) => {
      if (isGuideProgrammatic()) return;
      if (shouldAutoPauseOnEvent(stepId, event, payload)) {
        pauseGuide("auto");
      }
    });
  }, [activeTrack, pauseGuide, stepIndex]);

  const startGuide = useCallback(
    (preferredScope?: GuideScope) => {
      if (!currentUser) return;
      const scope: GuideScope = preferredScope ?? (onViewer ? "viewer" : "library");
      const next = resolveManualGuideStart(isDemo, scope);
      setOffer(null);
      setPauseNotice(null);
      setCompletedTasks(new Set());
      libraryAnchorPathRef.current = scope === "library" ? pathname : null;

      if (isDemo) {
        setActiveTrack(next.track);
        setStepIndex(next.stepIndex);
        writeDemoGuideState({
          active: true,
          stepIndex: next.stepIndex,
          completed: false,
          dismissed: false,
        });
        return;
      }

      const existing = readRealUserGuideState(currentUser.id);
      const updated = nextRealUserStateAfterRestart(existing);
      if (updated !== existing) {
        writeRealUserGuideState(currentUser.id, updated);
      }
      setActiveTrack(next.track);
      setStepIndex(next.stepIndex);
    },
    [currentUser, isDemo, onViewer, pathname],
  );

  const resumeFromPause = useCallback(() => {
    if (!pauseNotice || !currentUser) return;
    const notice = pauseNotice;
    setPauseNotice(null);
    setOffer(null);

    if (isDemo) {
      const targetStep = onViewer
        ? notice.resumeStepIndex >= DEMO_VIEWER_START_STEP
          ? notice.resumeStepIndex
          : DEMO_VIEWER_START_STEP
        : onLibrary
          ? notice.resumeStepIndex < DEMO_VIEWER_START_STEP
            ? notice.resumeStepIndex
            : DEMO_VIEWER_START_STEP - 1
          : notice.resumeStepIndex;
      if (onLibrary) libraryAnchorPathRef.current = pathname;
      setActiveTrack("demo");
      setStepIndex(targetStep);
      writeDemoGuideState({
        active: true,
        stepIndex: targetStep,
        completed: false,
        dismissed: false,
      });
      return;
    }

    const targetTrack: GuideTrackId = onViewer
      ? "new-user-viewer"
      : onLibrary
        ? "new-user-library"
        : notice.resumeTrack;
    const targetStep =
      targetTrack === notice.resumeTrack
        ? clampTrackStep(targetTrack, notice.resumeStepIndex)
        : 0;
    const existing = readRealUserGuideState(currentUser.id);
    const updated = nextRealUserStateAfterRestart(existing);
    if (updated !== existing) {
      writeRealUserGuideState(currentUser.id, updated);
    }
    if (onLibrary) libraryAnchorPathRef.current = pathname;
    setActiveTrack(targetTrack);
    setStepIndex(targetStep);
  }, [currentUser, isDemo, onLibrary, onViewer, pathname, pauseNotice]);

  const clearPauseNotice = useCallback(() => {
    setPauseNotice(null);
  }, []);

  const completeGuide = useCallback(() => {
    const finishedTrack = activeTrack;
    setActiveTrack(null);
    setStepIndex(0);
    libraryAnchorPathRef.current = null;
    setPauseNotice(null);
    setCompletedTasks(new Set());

    if (!currentUser) return;
    if (isDemo) {
      writeDemoGuideState({ active: false, stepIndex: 0, completed: true, dismissed: false });
      return;
    }

    const existing = readRealUserGuideState(currentUser.id);
    const updated = nextRealUserStateAfterComplete(existing, finishedTrack);
    if (updated !== existing) {
      writeRealUserGuideState(currentUser.id, updated);
    }
  }, [activeTrack, currentUser, isDemo]);

  const dismissGuide = useCallback(
    (silent = false) => {
      pauseGuide("manual", { silent });
    },
    [pauseGuide],
  );

  const acceptOffer = useCallback(() => {
    if (!offer || !currentUser) return;
    setOffer(null);
    setPauseNotice(null);
    if (onLibrary) libraryAnchorPathRef.current = pathname;
    setActiveTrack(offer.track);
    setStepIndex(offer.stepIndex);
    if (isDemo && offer.track === "demo") {
      writeDemoGuideState({
        active: true,
        stepIndex: offer.stepIndex,
        completed: false,
        dismissed: false,
      });
    }
  }, [currentUser, isDemo, offer, onLibrary, pathname]);

  // Declining counts as dismissing the guide, so it isn't offered again (the ? menu still starts it).
  const declineOffer = useCallback(() => {
    if (!offer) return;
    setOffer(null);
    if (!currentUser) return;
    if (isDemo) {
      writeDemoGuideState({ active: false, stepIndex: 0, completed: false, dismissed: true });
    } else {
      const existing = readRealUserGuideState(currentUser.id);
      writeRealUserGuideState(currentUser.id, nextRealUserStateAfterDismiss(existing));
    }
  }, [currentUser, isDemo, offer]);

  const goToStep = useCallback(
    (nextIdx: number) => {
      if (!activeTrack) return;
      const clamped = clampTrackStep(activeTrack, nextIdx);
      setStepIndex(clamped);
      if (isDemo && activeTrack === "demo") {
        writeDemoGuideState({
          active: true,
          stepIndex: clamped,
          completed: false,
          dismissed: false,
        });
      }
    },
    [activeTrack, isDemo],
  );

  const nextStep = useCallback(() => {
    if (!activeTrack) return;
    const outcome = computeNextGuideStep(activeTrack, stepIndex, onLibrary);
    if (outcome.kind === "open-flagship") {
      const opened = getGuideActions("library")?.openFlagshipPaper();
      if (opened) return;
      goToStep(stepIndex + 1);
      return;
    }
    if (outcome.kind === "complete") {
      completeGuide();
      return;
    }
    goToStep(outcome.stepIndex);
  }, [activeTrack, completeGuide, goToStep, onLibrary, stepIndex]);

  const prevStep = useCallback(() => {
    if (!activeTrack) return;
    const prev = computePrevGuideStep(activeTrack, stepIndex, onViewer);
    if (prev === null) return;
    goToStep(prev);
  }, [activeTrack, goToStep, onViewer, stepIndex]);

  const overlayVisible = Boolean(
    currentUser &&
      activeTrack !== null &&
      ((activeTrack === "demo" && (onLibrary || onViewer)) ||
        (activeTrack === "new-user-library" && onLibrary) ||
        (activeTrack === "new-user-viewer" && onViewer)),
  );

  const visibleOffer = currentUser && activeTrack === null ? offer : null;
  const visiblePauseNotice =
    currentUser &&
    activeTrack === null &&
    pauseNotice &&
    shouldKeepPauseNoticeOnRoute(pauseNotice, pathname)
      ? pauseNotice
      : null;

  const value = useMemo<GuideContextValue>(
    () => ({
      activeTrack,
      stepIndex,
      overlayVisible,
      offer: visibleOffer,
      acceptOffer,
      declineOffer,
      pauseNotice: visiblePauseNotice,
      resumeFromPause,
      clearPauseNotice,
      completedTasks,
      markTaskCompleted,
      runtime,
      updateRuntime,
      startGuide,
      nextStep,
      prevStep,
      goToStep,
      dismissGuide,
      completeGuide,
    }),
    [
      activeTrack,
      stepIndex,
      overlayVisible,
      visibleOffer,
      acceptOffer,
      declineOffer,
      visiblePauseNotice,
      resumeFromPause,
      clearPauseNotice,
      completedTasks,
      markTaskCompleted,
      runtime,
      updateRuntime,
      startGuide,
      nextStep,
      prevStep,
      goToStep,
      dismissGuide,
      completeGuide,
    ],
  );

  return <GuideContext.Provider value={value}>{children}</GuideContext.Provider>;
}

export function useGuide(): GuideContextValue {
  const ctx = useContext(GuideContext);
  if (!ctx) throw new Error("useGuide() must be used inside <GuideProvider>");
  return ctx;
}

export function useOptionalGuide(): GuideContextValue | null {
  return useContext(GuideContext);
}
