import { describe, expect, it } from "vitest";
import {
  consumePendingDemoGuide,
  DEMO_GUIDE_STORAGE_KEY,
  GUIDE_PENDING_STORAGE_KEY,
  readDemoGuideState,
  readRealUserGuideState,
  realUserGuideKey,
  shouldAutoStartNewUserLibrary,
  shouldAutoStartNewUserViewer,
  writeDemoGuideState,
  writeRealUserGuideState,
} from "./storage";
import {
  hasSeededDemoConversation,
  isReissueMarketPaper,
  resolveTrackSteps,
} from "./tracks";
import {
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

  it("adapts Demo Beat 2 search action when AI is paused", () => {
    const activeSteps = resolveTrackSteps("demo", { ...INITIAL_RUNTIME_INFO, aiPaused: false });
    expect(activeSteps[1].action?.label).toContain("neural DOOM");

    const pausedSteps = resolveTrackSteps("demo", { ...INITIAL_RUNTIME_INFO, aiPaused: true });
    expect(pausedSteps[1].action?.label).toContain("GameNGen");
  });

  it("adapts Demo Beat 4 for seeded vs. unseeded papers", () => {
    const reissueRuntime: GuideRuntimeInfo = {
      ...INITIAL_RUNTIME_INFO,
      flagshipDocId: 101,
      viewerDocId: 101,
      viewerDocTitle: "Survey of the Video Game Reissue Market in the United States",
      viewerHasConversation: true,
    };
    expect(hasSeededDemoConversation(reissueRuntime)).toBe(true);
    expect(isReissueMarketPaper(reissueRuntime)).toBe(true);
    const reissueBeat4 = resolveTrackSteps("demo", reissueRuntime)[3];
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
    const unseededBeat4 = resolveTrackSteps("demo", unseededRuntime)[3];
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
});
