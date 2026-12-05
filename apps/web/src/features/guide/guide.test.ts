import { describe, expect, it, vi } from "vitest";
import {
  emitGuideEvent,
  getGuideActions,
  registerGuideActions,
  subscribeGuideEvents,
} from "./GuideContext";
import {
  clampTrackStep,
  computeNextGuideStep,
  computePrevGuideStep,
  consumePendingDemoGuide,
  DEMO_GUIDE_STORAGE_KEY,
  GUIDE_PENDING_STORAGE_KEY,
  nextRealUserStateAfterComplete,
  nextRealUserStateAfterDismiss,
  nextRealUserStateAfterRestart,
  readDemoGuideState,
  readRealUserGuideState,
  realUserGuideKey,
  resolveManualGuideStart,
  shouldAutoStartNewUserLibrary,
  shouldAutoStartNewUserViewer,
  syncDemoStepForRoute,
  writeDemoGuideState,
  writeRealUserGuideState,
} from "./storage";
import {
  hasSeededDemoConversation,
  isReissueMarketPaper,
  resolveTrackSteps,
} from "./tracks";
import {
  DEMO_VIEWER_START_STEP,
  INITIAL_RUNTIME_INFO,
  TRACK_STEP_COUNTS,
  type GuideRuntimeInfo,
} from "./types";
import { computeCardPosition, type SafeArea, type TargetRect } from "./useGuideTarget";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("guide storage isolation & auto-start rules", () => {
  it("isolates real-user state per userId in localStorage", () => {
    const ls = makeMemoryStorage();
    expect(readRealUserGuideState(10, ls)).toEqual({
      libraryDone: false,
      viewerDone: false,
      dismissed: false,
    });

    writeRealUserGuideState(10, { libraryDone: true, viewerDone: false, dismissed: false }, ls);
    writeRealUserGuideState(20, { libraryDone: false, viewerDone: false, dismissed: true }, ls);

    expect(ls.getItem(realUserGuideKey(10))).toBeTruthy();
    expect(readRealUserGuideState(10, ls)).toEqual({
      libraryDone: true,
      viewerDone: false,
      dismissed: false,
    });
    expect(readRealUserGuideState(20, ls)).toEqual({
      libraryDone: false,
      viewerDone: false,
      dismissed: true,
    });
    expect(readRealUserGuideState(30, ls)).toEqual({
      libraryDone: false,
      viewerDone: false,
      dismissed: false,
    });
  });

  it("handles corrupted storage values safely", () => {
    const ls = makeMemoryStorage();
    ls.setItem(realUserGuideKey(7), "{not-valid-json");
    expect(readRealUserGuideState(7, ls)).toEqual({
      libraryDone: false,
      viewerDone: false,
      dismissed: false,
    });

    const ss = makeMemoryStorage();
    ss.setItem(DEMO_GUIDE_STORAGE_KEY, "broken");
    expect(readDemoGuideState(ss)).toEqual({
      active: false,
      stepIndex: 0,
      completed: false,
      dismissed: false,
    });
  });

  it("clamps demo sessionStorage stepIndex within valid bounds", () => {
    const ss = makeMemoryStorage();
    writeDemoGuideState({ active: true, stepIndex: 99, completed: false, dismissed: false }, ss);
    expect(readDemoGuideState(ss).stepIndex).toBe(TRACK_STEP_COUNTS.demo - 1);

    writeDemoGuideState({ active: true, stepIndex: -5, completed: false, dismissed: false }, ss);
    expect(readDemoGuideState(ss).stepIndex).toBe(0);
  });

  it("consumes pending demo handoff exactly once", () => {
    const ss = makeMemoryStorage();
    expect(consumePendingDemoGuide(ss)).toBe(false);

    ss.setItem(GUIDE_PENDING_STORAGE_KEY, "demo");
    expect(consumePendingDemoGuide(ss)).toBe(true);
    expect(ss.getItem(GUIDE_PENDING_STORAGE_KEY)).toBeNull();
    expect(consumePendingDemoGuide(ss)).toBe(false);
  });

  it("enforces auto-start eligibility for new real users", () => {
    const fresh = { libraryDone: false, viewerDone: false, dismissed: false };
    expect(shouldAutoStartNewUserLibrary(fresh, 0, 0)).toBe(true);
    expect(shouldAutoStartNewUserLibrary(fresh, 1, 0)).toBe(false);
    expect(shouldAutoStartNewUserLibrary(fresh, 0, 1)).toBe(false);
    expect(shouldAutoStartNewUserLibrary({ ...fresh, libraryDone: true }, 0, 0)).toBe(false);
    expect(shouldAutoStartNewUserLibrary({ ...fresh, dismissed: true }, 0, 0)).toBe(false);

    expect(shouldAutoStartNewUserViewer(fresh)).toBe(true);
    expect(shouldAutoStartNewUserViewer({ ...fresh, libraryDone: true })).toBe(true);
    expect(shouldAutoStartNewUserViewer({ ...fresh, viewerDone: true })).toBe(false);
    expect(shouldAutoStartNewUserViewer({ ...fresh, dismissed: true })).toBe(false);
  });
});

describe("guide track definitions & adaptive copy", () => {
  it("matches TRACK_STEP_COUNTS for every track", () => {
    for (const track of ["demo", "new-user-library", "new-user-viewer"] as const) {
      const steps = resolveTrackSteps(track, INITIAL_RUNTIME_INFO);
      expect(steps).toHaveLength(TRACK_STEP_COUNTS[track]);
    }
  });

  it("keeps Demo Library beats 0..2 and Viewer beats 3..7 in the expected order", () => {
    expect(DEMO_VIEWER_START_STEP).toBe(3);
    expect(TRACK_STEP_COUNTS.demo).toBe(8);
    expect(TRACK_STEP_COUNTS["new-user-library"]).toBe(3);
    const ids = resolveTrackSteps("demo", INITIAL_RUNTIME_INFO).map((s) => s.id);
    expect(ids).toEqual([
      "demo-1-archive",
      "demo-2-search",
      "demo-3-open",
      "demo-4-ai",
      "demo-5-annotate",
      "demo-6-notes",
      "demo-7-comfort",
      "demo-8-done",
    ]);
    const steps = resolveTrackSteps("demo", INITIAL_RUNTIME_INFO);
    for (const step of steps.slice(0, DEMO_VIEWER_START_STEP)) {
      expect(step.chapter).toMatch(/The Library/);
    }
    for (const step of steps.slice(DEMO_VIEWER_START_STEP)) {
      expect(step.chapter).toMatch(/Chapter 2 of 2/);
    }
    // The beat before the Viewer chapter is the one that opens a paper.
    expect(steps[DEMO_VIEWER_START_STEP - 1].targets).toContain("flagship-paper");
  });

  it("mentions papers and articles on the demo welcome and closing beats", () => {
    const steps = resolveTrackSteps("demo", INITIAL_RUNTIME_INFO);
    expect(steps[0].body).toContain("9 papers and 3 web articles");
    expect(steps[0].body).toContain("All · Papers · Articles");
    expect(steps[TRACK_STEP_COUNTS.demo - 1].body).toContain("9 papers and 3 web articles");
    expect(steps[TRACK_STEP_COUNTS.demo - 1].secondaryAction?.id).toBe("sign-in-own");
  });

  it("leaves the Chrome extension out of every track", () => {
    for (const track of ["demo", "new-user-library", "new-user-viewer"] as const) {
      for (const step of resolveTrackSteps(track, INITIAL_RUNTIME_INFO)) {
        expect(`${step.title} ${step.body}`).not.toMatch(/extension|chrome/i);
        expect(step.targets.some((t) => t.includes("extension"))).toBe(false);
      }
    }
    const newUserSteps = resolveTrackSteps("new-user-library", INITIAL_RUNTIME_INFO);
    expect(newUserSteps.map((s) => s.id)).toEqual([
      "new-lib-1-upload",
      "new-lib-2-organize",
      "new-lib-3-search",
    ]);
  });

  it("falls back to the ☰ sidebar button for sidebar beats on phones", () => {
    const [upload, organize] = resolveTrackSteps("new-user-library", INITIAL_RUNTIME_INFO);
    expect(upload.targets.at(-1)).toBe("library-menu");
    expect(organize.targets).toEqual(["library-sidebar", "library-menu"]);
  });

  it("adapts Demo Beat 2 search action when AI is paused", () => {
    const activeSteps = resolveTrackSteps("demo", { ...INITIAL_RUNTIME_INFO, aiPaused: false });
    expect(activeSteps[1].action?.label).toContain("neural DOOM");

    const pausedSteps = resolveTrackSteps("demo", { ...INITIAL_RUNTIME_INFO, aiPaused: true });
    expect(pausedSteps[1].action?.label).toContain("GameNGen");
  });

  it("adapts Demo Beat 4 (first Viewer beat) for seeded vs. unseeded papers", () => {
    const reissueRuntime: GuideRuntimeInfo = {
      ...INITIAL_RUNTIME_INFO,
      flagshipDocId: 101,
      viewerDocId: 101,
      viewerDocTitle: "Survey of the Video Game Reissue Market in the United States",
      viewerHasConversation: true,
    };
    expect(hasSeededDemoConversation(reissueRuntime)).toBe(true);
    expect(isReissueMarketPaper(reissueRuntime)).toBe(true);
    const reissueBeat4 = resolveTrackSteps("demo", reissueRuntime)[DEMO_VIEWER_START_STEP];
    expect(reissueBeat4.id).toBe("demo-4-ai");
    expect(reissueBeat4.targets[0]).toBe("panel-ai");
    expect(reissueBeat4.inlineTarget).toBe("ai-citation");
    expect(reissueBeat4.body).toContain("click a [1] citation chip");
    expect(reissueBeat4.action).toBeUndefined();

    const gamengenRuntime: GuideRuntimeInfo = {
      ...INITIAL_RUNTIME_INFO,
      flagshipDocId: 101,
      viewerDocId: 108,
      viewerDocTitle: "Diffusion Models Are Real-Time Game Engines",
      viewerHasConversation: null, // still loading — detected via title/file
    };
    expect(hasSeededDemoConversation(gamengenRuntime)).toBe(true);
    expect(isReissueMarketPaper(gamengenRuntime)).toBe(false);

    const unseededRuntime: GuideRuntimeInfo = {
      ...INITIAL_RUNTIME_INFO,
      flagshipDocId: 101,
      viewerDocId: 102,
      viewerDocTitle: "Gaming the System: A Numismatic Primer for Video Games",
      viewerHasConversation: false,
    };
    expect(hasSeededDemoConversation(unseededRuntime)).toBe(false);
    const unseededBeat4 = resolveTrackSteps("demo", unseededRuntime)[DEMO_VIEWER_START_STEP];
    expect(unseededBeat4.targets[0]).toBe("panel-ai");
    expect(unseededBeat4.body).toContain("suggested question");
    expect(unseededBeat4.action?.id).toBe("jump-reissue");
  });

  it("adapts New-User Viewer Beat 2 when a paper is still processing", () => {
    const processingBeat = resolveTrackSteps("new-user-viewer", {
      ...INITIAL_RUNTIME_INFO,
      viewerProcessingStatus: "embedding",
    })[1];
    expect(processingBeat.body).toContain("still indexing");

    const completedBeat = resolveTrackSteps("new-user-viewer", {
      ...INITIAL_RUNTIME_INFO,
      viewerProcessingStatus: "completed",
    })[1];
    expect(completedBeat.body).not.toContain("still indexing");
  });
});

describe("computeCardPosition viewport clamping", () => {
  const safeArea: SafeArea = { top: 88, right: 16, bottom: 76, left: 16 };

  it("uses phone-dock mode below 768px", () => {
    const pos = computeCardPosition({
      targetRect: { top: 100, left: 20, width: 350, height: 60, right: 370, bottom: 160 },
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 390,
      viewportHeight: 844,
      preferredPlacement: "bottom",
      safeArea,
    });
    expect(pos.mode).toBe("phone-dock");
    // Target in the top half: dock at the bottom.
    expect(pos.edge).toBe("bottom");
  });

  it("docks phone cards under the top bar when the target is in the lower half", () => {
    const toolPill = { top: 770, left: 40, width: 310, height: 48, right: 350, bottom: 818 };
    const pos = computeCardPosition({
      targetRect: toolPill,
      cardWidth: 374,
      cardHeight: 150,
      viewportWidth: 390,
      viewportHeight: 844,
      preferredPlacement: "top",
      safeArea,
    });
    expect(pos).toMatchObject({ mode: "phone-dock", edge: "top", top: safeArea.top });

    const noTarget = computeCardPosition({
      targetRect: null,
      cardWidth: 374,
      cardHeight: 150,
      viewportWidth: 390,
      viewportHeight: 844,
      preferredPlacement: "auto",
      safeArea,
    });
    expect(noTarget.edge).toBe("bottom");
  });

  it("anchors beside tall right panels near their top edge so internal content growth never nudges it", () => {
    const rightPanel: TargetRect = {
      top: 48,
      left: 1040,
      width: 400,
      height: 852,
      right: 1440,
      bottom: 900,
    };
    const pos = computeCardPosition({
      targetRect: rightPanel,
      cardWidth: 344,
      cardHeight: 230,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "left",
      safeArea,
    });
    expect(pos.mode).toBe("anchored");
    expect(pos.left + 344).toBeLessThanOrEqual(rightPanel.left);
    expect(pos.top).toBe(safeArea.top); // clamped to top safeArea, not vertical center
  });

  it("dodges avoidRect so Beat 2 never covers centered Semantic Search results", () => {
    const searchBar: TargetRect = {
      top: 40,
      left: 464,
      width: 512,
      height: 32,
      right: 976,
      bottom: 72,
    };
    const semanticResults: TargetRect = {
      top: 130,
      left: 336,
      width: 768,
      height: 600,
      right: 1104,
      bottom: 730,
    };

    // On wide desktop (1440px): semantic results leave space to their right OR falls cleanly clear of avoidRect.
    const pos = computeCardPosition({
      targetRect: searchBar,
      avoidRect: semanticResults,
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "bottom",
      safeArea: { top: 88, right: 16, bottom: 20, left: 16 },
    });
    // Must not overlap the centered top semantic results header/first card
    const overlapsTopResults =
      pos.left < semanticResults.right &&
      pos.left + 344 > semanticResults.left &&
      pos.top < semanticResults.top + 220 &&
      pos.top + 220 > semanticResults.top;
    expect(overlapsTopResults).toBe(false);
    expect(pos.top).toBeGreaterThanOrEqual(88);

    // On an ultra-wide screen (1600px), tucks right beside the semantic results column!
    const widePos = computeCardPosition({
      targetRect: searchBar,
      avoidRect: { top: 130, left: 416, width: 768, height: 600, right: 1184, bottom: 730 },
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1600,
      viewportHeight: 900,
      preferredPlacement: "bottom",
      safeArea: { top: 88, right: 16, bottom: 20, left: 16 },
    });
    expect(widePos.mode).toBe("anchored");
    expect(widePos.left).toBeGreaterThanOrEqual(1184);
  });

  it("places card above the bottom viewer dock without clipping off-screen", () => {
    const dock: TargetRect = {
      top: 832,
      left: 470,
      width: 500,
      height: 44,
      right: 970,
      bottom: 876,
    };
    const pos = computeCardPosition({
      targetRect: dock,
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "top",
      safeArea,
    });
    expect(pos.mode).toBe("anchored");
    expect(pos.top + 220).toBeLessThanOrEqual(dock.top);
    expect(pos.top).toBeGreaterThanOrEqual(safeArea.top);
  });

  it("never overlaps the top bar safeArea for top-right More button", () => {
    const topRightMore: TargetRect = {
      top: 8,
      left: 1390,
      width: 32,
      height: 32,
      right: 1422,
      bottom: 40,
    };
    const pos = computeCardPosition({
      targetRect: topRightMore,
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "bottom",
      safeArea,
    });
    expect(pos.mode).toBe("anchored");
    expect(pos.top).toBeGreaterThanOrEqual(safeArea.top);
    expect(pos.left + 344).toBeLessThanOrEqual(1440 - safeArea.right);
  });

  it("falls back cleanly to bottom-left or bottom-right corner when target is null or fills viewport", () => {
    const noTargetViewer = computeCardPosition({
      targetRect: null,
      fallbackCorner: "bottom-left",
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "auto",
      safeArea,
    });
    expect(noTargetViewer).toEqual({
      mode: "floating-corner",
      top: 900 - safeArea.bottom - 220,
      left: safeArea.left,
    });

    const hugeStage = computeCardPosition({
      targetRect: { top: 48, left: 0, width: 1400, height: 800, right: 1400, bottom: 848 },
      fallbackCorner: "bottom-right",
      cardWidth: 344,
      cardHeight: 220,
      viewportWidth: 1440,
      viewportHeight: 900,
      preferredPlacement: "bottom",
      safeArea,
    });
    expect(hugeStage).toEqual({
      mode: "floating-corner",
      top: 900 - safeArea.bottom - 220,
      left: 1440 - safeArea.right - 344,
    });
  });
});

describe("guide track progression, back/next, dismiss/restart & route sync", () => {
  it("advances Demo track through Chapter 1, triggers open-flagship at Beat 3, and completes at Beat 8", () => {
    expect(computeNextGuideStep("demo", 0, true)).toEqual({ kind: "step", stepIndex: 1 });
    expect(computeNextGuideStep("demo", 1, true)).toEqual({ kind: "step", stepIndex: 2 });
    expect(computeNextGuideStep("demo", 2, true)).toEqual({ kind: "open-flagship" });

    // Inside Viewer (Chapter 2: steps 3..7)
    expect(computeNextGuideStep("demo", 3, false)).toEqual({ kind: "step", stepIndex: 4 });
    expect(computeNextGuideStep("demo", 6, false)).toEqual({ kind: "step", stepIndex: 7 });
    expect(computeNextGuideStep("demo", 7, false)).toEqual({ kind: "complete" });
  });

  it("advances and completes New-User Library and Viewer tracks cleanly", () => {
    expect(computeNextGuideStep("new-user-library", 0, true)).toEqual({ kind: "step", stepIndex: 1 });
    expect(computeNextGuideStep("new-user-library", 1, true)).toEqual({ kind: "step", stepIndex: 2 });
    expect(computeNextGuideStep("new-user-library", 2, true)).toEqual({ kind: "complete" });

    expect(computeNextGuideStep("new-user-viewer", 0, false)).toEqual({ kind: "step", stepIndex: 1 });
    expect(computeNextGuideStep("new-user-viewer", 2, false)).toEqual({ kind: "step", stepIndex: 3 });
    expect(computeNextGuideStep("new-user-viewer", 3, false)).toEqual({ kind: "complete" });
  });

  it("clamps Back navigation at chapter boundaries so Viewer never steps back into Library beats", () => {
    expect(computePrevGuideStep("demo", 0, false)).toBeNull();
    expect(computePrevGuideStep("demo", 2, false)).toBe(1);
    expect(computePrevGuideStep("demo", DEMO_VIEWER_START_STEP, true)).toBeNull();
    expect(computePrevGuideStep("demo", DEMO_VIEWER_START_STEP + 1, true)).toBe(DEMO_VIEWER_START_STEP);

    expect(computePrevGuideStep("new-user-library", 0, false)).toBeNull();
    expect(computePrevGuideStep("new-user-library", 2, false)).toBe(1);
    expect(computePrevGuideStep("new-user-viewer", 0, true)).toBeNull();
    expect(computePrevGuideStep("new-user-viewer", 3, true)).toBe(2);
  });

  it("syncs Demo step index seamlessly across Library <-> Viewer navigation", () => {
    // Entering Viewer from any Library beat lands on Beat 4 (DEMO_VIEWER_START_STEP)
    expect(syncDemoStepForRoute(0, "viewer")).toBe(DEMO_VIEWER_START_STEP);
    expect(syncDemoStepForRoute(2, "viewer")).toBe(DEMO_VIEWER_START_STEP);
    expect(syncDemoStepForRoute(5, "viewer")).toBe(5);

    // Returning to Library from any Viewer beat lands back on Beat 3 (open a paper)
    expect(syncDemoStepForRoute(3, "library")).toBe(DEMO_VIEWER_START_STEP - 1);
    expect(syncDemoStepForRoute(7, "library")).toBe(DEMO_VIEWER_START_STEP - 1);
    expect(syncDemoStepForRoute(1, "library")).toBe(1);

    expect(clampTrackStep("demo", 99)).toBe(7);
    expect(clampTrackStep("new-user-library", 99)).toBe(2);
    expect(clampTrackStep("new-user-library", -3)).toBe(0);
  });

  it("handles manual start, dismiss, complete, and restart state transitions for real & demo users", () => {
    expect(resolveManualGuideStart(true, "library")).toEqual({ track: "demo", stepIndex: 0 });
    expect(resolveManualGuideStart(true, "viewer")).toEqual({
      track: "demo",
      stepIndex: DEMO_VIEWER_START_STEP,
    });
    expect(resolveManualGuideStart(false, "library")).toEqual({
      track: "new-user-library",
      stepIndex: 0,
    });
    expect(resolveManualGuideStart(false, "viewer")).toEqual({
      track: "new-user-viewer",
      stepIndex: 0,
    });

    const initial = { libraryDone: false, viewerDone: false, dismissed: false };
    const afterLibComplete = nextRealUserStateAfterComplete(initial, "new-user-library");
    expect(afterLibComplete).toEqual({ libraryDone: true, viewerDone: false, dismissed: false });
    expect(shouldAutoStartNewUserViewer(afterLibComplete)).toBe(true);

    const afterDismiss = nextRealUserStateAfterDismiss(afterLibComplete);
    expect(afterDismiss).toEqual({ libraryDone: true, viewerDone: false, dismissed: true });
    expect(shouldAutoStartNewUserViewer(afterDismiss)).toBe(false);

    const afterRestart = nextRealUserStateAfterRestart(afterDismiss);
    expect(afterRestart).toEqual({ libraryDone: true, viewerDone: false, dismissed: false });
    expect(nextRealUserStateAfterRestart(afterRestart)).toBe(afterRestart);

    const afterViewerComplete = nextRealUserStateAfterComplete(afterRestart, "new-user-viewer");
    expect(afterViewerComplete).toEqual({ libraryDone: true, viewerDone: true, dismissed: false });
    expect(shouldAutoStartNewUserViewer(afterViewerComplete)).toBe(false);
  });
});

describe("guide event bus & action bridge", () => {
  it("delivers events to subscribers, isolates thrown errors, and stops after unsubscribe", () => {
    const received: Array<{ event: string; payload: unknown }> = [];
    const unsubBad = subscribeGuideEvents(() => {
      throw new Error("boom");
    });
    const unsubGood = subscribeGuideEvents((event, payload) => {
      received.push({ event, payload });
    });

    try {
      emitGuideEvent("inspector-opened");
      emitGuideEvent("citation-clicked", { index: 1, page: 9 });
      expect(received).toEqual([
        { event: "inspector-opened", payload: undefined },
        { event: "citation-clicked", payload: { index: 1, page: 9 } },
      ]);
    } finally {
      unsubBad();
      unsubGood();
    }

    emitGuideEvent("quote-jumped", { page: 4 });
    expect(received).toHaveLength(2);
  });

  it("registers scope actions and prevents stale cleanups from wiping newer registrations", () => {
    const first = { runDemoSearch: vi.fn(), openFlagshipPaper: vi.fn(() => true) };
    const second = { runDemoSearch: vi.fn(), openFlagshipPaper: vi.fn(() => false) };

    const unregisterFirst = registerGuideActions("library", first);
    expect(getGuideActions("library")).toBe(first);

    const unregisterSecond = registerGuideActions("library", second);
    expect(getGuideActions("library")).toBe(second);

    // Late cleanup of the first mount must not erase the active second registration.
    unregisterFirst();
    expect(getGuideActions("library")).toBe(second);

    unregisterSecond();
    expect(getGuideActions("library")).toBeUndefined();
  });
});
