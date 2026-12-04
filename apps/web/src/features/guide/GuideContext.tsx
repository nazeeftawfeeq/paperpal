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
import { toast } from "sonner";

import { useUser } from "../../contexts/useUser";
import { shortcutText } from "../viewer/commands/keys";
import {
  consumePendingDemoGuide,
  readDemoGuideState,
  readRealUserGuideState,
  shouldAutoStartNewUserLibrary,
  shouldAutoStartNewUserViewer,
  writeDemoGuideState,
  writeRealUserGuideState,
} from "./storage";
import {
  DEMO_VIEWER_START_STEP,
  INITIAL_RUNTIME_INFO,
  TRACK_STEP_COUNTS,
  type GuideActionsMap,
  type GuideEventListener,
  type GuideEventMap,
  type GuideEventName,
  type GuideRuntimeInfo,
  type GuideScope,
  type GuideTrackId,
} from "./types";

// ---------------------------------------------------------------------------
// Module-level zero-overhead pub/sub event bus & action bridge
// (Zero React subscriptions or re-renders when no guide is active.)
// ---------------------------------------------------------------------------

const eventListeners = new Set<GuideEventListener>();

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
// GuideContext — minimal always-mounted provider (~1.5 kB)
// Does NOT import tracks.ts or GuideOverlay.tsx so both stay in the lazy chunk.
// ---------------------------------------------------------------------------

export interface GuideContextValue {
  activeTrack: GuideTrackId | null;
  stepIndex: number;
  /** True when the guide overlay should mount on the current route. */
  overlayVisible: boolean;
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

export function GuideProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemo } = useUser();
  const location = useLocation();
  const pathname = location.pathname;
  const onLibrary = isLibraryPath(pathname);
  const onViewer = isViewerPath(pathname);

  const [activeTrack, setActiveTrack] = useState<GuideTrackId | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [runtime, setRuntime] = useState<GuideRuntimeInfo>(INITIAL_RUNTIME_INFO);

  const prevUserIdRef = useRef<number | null>(null);
  const autoCheckedLibraryRef = useRef<number | null>(null);
  const autoCheckedViewerRef = useRef<number | null>(null);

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

  // Reset guide state whenever the authenticated user changes or logs out.
  useEffect(() => {
    const uid = currentUser?.id ?? null;
    if (prevUserIdRef.current !== uid) {
      prevUserIdRef.current = uid;
      autoCheckedLibraryRef.current = null;
      autoCheckedViewerRef.current = null;
      setActiveTrack(null);
      setStepIndex(0);
      setRuntime(INITIAL_RUNTIME_INFO);
    }
  }, [currentUser?.id]);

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
        viewerTheme: null,
      });
    }
  }, [onViewer, updateRuntime]);

  // Demo track auto-start & cross-route progression (Library -> Viewer).
  useEffect(() => {
    if (!currentUser || !isDemo) return;

    if (onLibrary) {
      if (consumePendingDemoGuide()) {
        setActiveTrack("demo");
        setStepIndex(0);
        writeDemoGuideState({ active: true, stepIndex: 0, completed: false, dismissed: false });
        return;
      }

      if (activeTrack === "demo") {
        // Returned to Library from Chapter 2 (Viewer): bring the demo tour back to Beat 3 (open a paper).
        if (stepIndex >= DEMO_VIEWER_START_STEP) {
          const libraryEndStep = DEMO_VIEWER_START_STEP - 1;
          setStepIndex(libraryEndStep);
          writeDemoGuideState({
            active: true,
            stepIndex: libraryEndStep,
            completed: false,
            dismissed: false,
          });
        }
        return;
      }

      // Resume an in-progress demo session across a reload if it hasn't been dismissed/completed.
      if (activeTrack === null) {
        const saved = readDemoGuideState();
        if (saved.active && !saved.dismissed && !saved.completed) {
          const clamped = Math.min(saved.stepIndex, DEMO_VIEWER_START_STEP - 1);
          setActiveTrack("demo");
          setStepIndex(clamped);
        }
      }
      return;
    }

    if (onViewer) {
      if (activeTrack === "demo") {
        // Seamless Library -> Viewer chapter transition!
        if (stepIndex < DEMO_VIEWER_START_STEP) {
          setStepIndex(DEMO_VIEWER_START_STEP);
          writeDemoGuideState({
            active: true,
            stepIndex: DEMO_VIEWER_START_STEP,
            completed: false,
            dismissed: false,
          });
        }
        return;
      }

      if (activeTrack === null) {
        const saved = readDemoGuideState();
        if (saved.active && !saved.dismissed && !saved.completed) {
          const viewerStep = Math.max(saved.stepIndex, DEMO_VIEWER_START_STEP);
          setActiveTrack("demo");
          setStepIndex(viewerStep);
        }
      }
    }
  }, [activeTrack, currentUser, isDemo, onLibrary, onViewer, stepIndex]);

  // Real user Track B auto-start (empty Library & first Paper in Viewer).
  useEffect(() => {
    if (!currentUser || isDemo) return;
    const uid = currentUser.id;

    if (onLibrary) {
      if (activeTrack === "new-user-viewer") {
        setActiveTrack(null);
        setStepIndex(0);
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
          setActiveTrack("new-user-library");
          setStepIndex(0);
        }
      }
      return;
    }

    if (onViewer) {
      if (activeTrack === "new-user-library") {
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
          setActiveTrack("new-user-viewer");
          setStepIndex(0);
        }
      }
    }
  }, [
    activeTrack,
    currentUser,
    isDemo,
    onLibrary,
    onViewer,
    pathname,
    runtime.libraryDocCount,
    runtime.libraryFolderCount,
    runtime.libraryLoaded,
    runtime.viewerDocId,
  ]);

  const startGuide = useCallback(
    (preferredScope?: GuideScope) => {
      if (!currentUser) return;
      const scope: GuideScope = preferredScope ?? (onViewer ? "viewer" : "library");

      if (isDemo) {
        const startStep = scope === "viewer" ? DEMO_VIEWER_START_STEP : 0;
        setActiveTrack("demo");
        setStepIndex(startStep);
        writeDemoGuideState({
          active: true,
          stepIndex: startStep,
          completed: false,
          dismissed: false,
        });
        return;
      }

      const track: GuideTrackId = scope === "viewer" ? "new-user-viewer" : "new-user-library";
      const existing = readRealUserGuideState(currentUser.id);
      if (existing.dismissed) {
        writeRealUserGuideState(currentUser.id, { ...existing, dismissed: false });
      }
      setActiveTrack(track);
      setStepIndex(0);
    },
    [currentUser, isDemo, onViewer],
  );

  const completeGuide = useCallback(() => {
    const finishedTrack = activeTrack;
    setActiveTrack(null);
    setStepIndex(0);

    if (!currentUser) return;
    if (isDemo) {
      writeDemoGuideState({ active: false, stepIndex: 0, completed: true, dismissed: false });
      return;
    }

    const existing = readRealUserGuideState(currentUser.id);
    if (finishedTrack === "new-user-library") {
      writeRealUserGuideState(currentUser.id, { ...existing, libraryDone: true });
    } else if (finishedTrack === "new-user-viewer") {
      writeRealUserGuideState(currentUser.id, { ...existing, viewerDone: true });
    }
  }, [activeTrack, currentUser, isDemo]);

  const dismissGuide = useCallback(
    (silent = false) => {
      if (!activeTrack) return;
      setActiveTrack(null);
      setStepIndex(0);

      if (currentUser) {
        if (isDemo) {
          writeDemoGuideState({ active: false, stepIndex: 0, completed: false, dismissed: true });
        } else {
          const existing = readRealUserGuideState(currentUser.id);
          writeRealUserGuideState(currentUser.id, { ...existing, dismissed: true });
        }
      }

      if (!silent) {
        toast(`Guide paused — restart anytime from the ? button or ${shortcutText("Mod+K")}.`);
      }
    },
    [activeTrack, currentUser, isDemo],
  );

  const goToStep = useCallback(
    (nextIdx: number) => {
      if (!activeTrack) return;
      const total = TRACK_STEP_COUNTS[activeTrack];
      const clamped = Math.max(0, Math.min(total - 1, nextIdx));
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
    const total = TRACK_STEP_COUNTS[activeTrack];
    // On Demo Chapter 1 Beat 3 (index 2), advancing opens the flagship paper into Chapter 2.
    if (activeTrack === "demo" && onLibrary && stepIndex === DEMO_VIEWER_START_STEP - 1) {
      const opened = getGuideActions("library")?.openFlagshipPaper();
      if (opened) return;
    }
    if (stepIndex >= total - 1) {
      completeGuide();
      return;
    }
    goToStep(stepIndex + 1);
  }, [activeTrack, completeGuide, goToStep, onLibrary, stepIndex]);

  const prevStep = useCallback(() => {
    if (!activeTrack) return;
    const minStep = activeTrack === "demo" && onViewer ? DEMO_VIEWER_START_STEP : 0;
    if (stepIndex <= minStep) return;
    goToStep(stepIndex - 1);
  }, [activeTrack, goToStep, onViewer, stepIndex]);

  const overlayVisible = Boolean(
    currentUser &&
      activeTrack !== null &&
      ((activeTrack === "demo" && (onLibrary || onViewer)) ||
        (activeTrack === "new-user-library" && onLibrary) ||
        (activeTrack === "new-user-viewer" && onViewer)),
  );

  const value = useMemo<GuideContextValue>(
    () => ({
      activeTrack,
      stepIndex,
      overlayVisible,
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
