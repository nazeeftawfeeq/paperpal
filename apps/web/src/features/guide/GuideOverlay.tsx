import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  LogIn,
  RotateCcw,
  Search,
  Sparkles,
  SunMedium,
  X,
} from "lucide-react";

import { Button } from "../../components/ui/button";
import { logout as apiLogout } from "../../lib/api";
import { cn } from "../../lib/utils";
import { isTypingTarget } from "../viewer/commands/keys";
import {
  getGuideActions,
  runGuideProgrammatic,
  subscribeGuideEvents,
  useGuide,
} from "./GuideContext";
import { nextPauseCalloutRemainingMs } from "./storage";
import {
  resolveTrackSteps,
  type GuideChecklistItem,
  type GuideStepAction,
} from "./tracks";
import {
  DEMO_VIEWER_START_STEP,
  TRACK_STEP_COUNTS,
  type GuidePauseNotice,
  type GuideTrackId,
} from "./types";
import { computeCardPosition, useGuideTarget } from "./useGuideTarget";

const CARD_FALLBACK_WIDTH = 348;
const CARD_FALLBACK_HEIGHT = 232;

const CARD_SURFACE_CLASS =
  "border border-border/85 bg-popover text-popover-foreground ring-1 ring-foreground/[0.05] dark:ring-white/[0.08] shadow-[0_16px_40px_-12px_oklch(0_0_0/0.20),0_4px_12px_-4px_oklch(0_0_0/0.08)]";

const PRIMARY_INK_BTN_CLASS =
  "bg-foreground text-background hover:bg-foreground/90 font-medium";

const ACTION_CHIP_CLASS =
  "h-8 gap-1.5 rounded-lg border border-primary/25 bg-primary/[0.07] px-2.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:border-primary/45 hover:bg-primary/[0.12]";

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [role="listbox"]:not([data-state="closed"]), [data-slot="popover-content"][data-state="open"]';

const PAUSE_CALLOUT_DURATION_MS = 6000;
const PAUSE_CALLOUT_RESUME_GRACE_MS = 2500;
const PAUSE_CALLOUT_FADE_MS = 250;

export default function GuideOverlay() {
  const {
    activeTrack,
    stepIndex,
    overlayVisible,
    runtime,
    nextStep,
    prevStep,
    goToStep,
    dismissGuide,
    completeGuide,
    offer,
    acceptOffer,
    declineOffer,
    pauseNotice,
    resumeFromPause,
    clearPauseNotice,
    completedTasks,
    markTaskCompleted,
  } = useGuide();
  const location = useLocation();
  const onViewer = location.pathname.startsWith("/doc/");
  const onLibrary =
    location.pathname === "/library" || location.pathname.startsWith("/library/");

  const steps = useMemo(
    () => (activeTrack ? resolveTrackSteps(activeTrack, runtime) : []),
    [activeTrack, runtime],
  );
  const step = steps[stepIndex] ?? null;

  const [sepiaPreviewedFrom, setSepiaPreviewedFrom] = useState<"light" | "sepia" | "dark" | null>(
    null,
  );
  const [signingOut, setSigningOut] = useState(false);
  const [contentWaitExpired, setContentWaitExpired] = useState(false);
  const [waitingForSearchAdvance, setWaitingForSearchAdvance] = useState(false);
  const [searchCompletePending, setSearchCompletePending] = useState(false);
  const [vanishing, setVanishing] = useState(false);
  const searchSubmitSeqRef = useRef<number>(0);

  // Smooth position glide only after the card has rendered at least once on the current route.
  const [glideEnabled, setGlideEnabled] = useState(false);

  // Phone dock: the body is clamped to two lines until More is tapped.
  const bodyRef = useRef<HTMLParagraphElement | null>(null);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bodyClamped, setBodyClamped] = useState(false);

  const cardRef = useRef<HTMLElement | null>(null);
  const [cardSize, setCardSize] = useState({
    width: CARD_FALLBACK_WIDTH,
    height: CARD_FALLBACK_HEIGHT,
  });

  const avoidKey =
    !onViewer && runtime.librarySemanticShowing ? "semantic-results" : null;
  const workspaceReady = onViewer ? runtime.viewerReady : runtime.libraryLoaded;
  const stepKey = `${activeTrack ?? "none"}:${step?.id ?? "none"}:${stepIndex}:${workspaceReady ? "ready" : "loading"}:${avoidKey ?? ""}`;
  // Panels open by themselves only on wider screens, so a phone never waits for one.
  const phoneViewport = typeof window !== "undefined" && window.innerWidth < 768;
  const target = useGuideTarget(step?.targets ?? [], stepKey, {
    deferFallback: Boolean(step?.autoPanel) && !phoneViewport,
    avoidKey,
  });
  const isPhone = target.viewport.width < 768;
  const phoneSheetOpen = isPhone && onViewer && runtime.viewerPhoneSheetOpen;
  const phoneSheetOpenRef = useRef(phoneSheetOpen);
  phoneSheetOpenRef.current = phoneSheetOpen;

  // Reset glide whenever overlay hides or route flips between Library and Viewer.
  useEffect(() => {
    setGlideEnabled(false);
  }, [overlayVisible, onViewer, activeTrack]);

  // Safety timeout so an unusually slow AI/Notes network call never hides the guide indefinitely.
  useEffect(() => {
    setContentWaitExpired(false);
    if (!overlayVisible || !step?.autoPanel || isPhone) return;
    if (onViewer && !runtime.viewerReady) return;
    const timer = window.setTimeout(() => setContentWaitExpired(true), 1500);
    return () => window.clearTimeout(timer);
  }, [isPhone, onViewer, overlayVisible, runtime.viewerReady, step?.autoPanel, step?.id, stepIndex]);

  // Beat 2 ("Search by Meaning"): searching hides the Beat 2 card while results load, then
  // auto-advances straight to Beat 3 ("Step Inside a Paper") once search results have loaded.
  const semanticSeqRef = useRef(runtime.librarySemanticSeq);
  semanticSeqRef.current = runtime.librarySemanticSeq;

  useEffect(() => {
    if (!overlayVisible || step?.id !== "demo-2-search") {
      setWaitingForSearchAdvance(false);
      return;
    }
    let localTimer: number | null = null;
    const unsub = subscribeGuideEvents((event, payload) => {
      if (event !== "search-submitted") return;
      const isSemantic = Boolean(
        payload && typeof payload === "object" && "semantic" in payload && payload.semantic,
      );
      if (isSemantic) {
        searchSubmitSeqRef.current = semanticSeqRef.current;
        setWaitingForSearchAdvance(true);
      } else {
        // AI-paused local filter resolves synchronously; advance once the filtered list paints.
        if (localTimer !== null) window.clearTimeout(localTimer);
        localTimer = window.setTimeout(() => {
          localTimer = null;
          goToStep(DEMO_VIEWER_START_STEP - 1);
        }, 90);
      }
    });
    return () => {
      unsub();
      if (localTimer !== null) window.clearTimeout(localTimer);
    };
  }, [goToStep, overlayVisible, step?.id]);

  useEffect(() => {
    if (!waitingForSearchAdvance) return;
    if (runtime.librarySemanticError) {
      setWaitingForSearchAdvance(false);
      return;
    }
    if (
      runtime.librarySemanticSeq > searchSubmitSeqRef.current &&
      runtime.librarySemanticShowing &&
      !runtime.librarySemanticLoading
    ) {
      setWaitingForSearchAdvance(false);
      goToStep(DEMO_VIEWER_START_STEP - 1);
      return;
    }
    const safety = window.setTimeout(() => setWaitingForSearchAdvance(false), 8000);
    return () => window.clearTimeout(safety);
  }, [
    goToStep,
    runtime.librarySemanticError,
    runtime.librarySemanticLoading,
    runtime.librarySemanticSeq,
    runtime.librarySemanticShowing,
    waitingForSearchAdvance,
  ]);

  // New-User Library Beat 3 ("Search across every page"): once the user searches (either presses
  // Enter for semantic search or types a non-empty filter query and pauses briefly), tick green,
  // hold briefly so they see the confirmation, then smoothly fade out and complete the library tour.
  useEffect(() => {
    if (!overlayVisible || step?.id !== "new-lib-3-search") {
      setSearchCompletePending(false);
      setVanishing(false);
      return;
    }
    return subscribeGuideEvents((event) => {
      if (event === "search-submitted") {
        markTaskCompleted("new-lib-3-search");
        setSearchCompletePending(true);
      }
    });
  }, [markTaskCompleted, overlayVisible, step?.id]);

  useEffect(() => {
    if (!overlayVisible || step?.id !== "new-lib-3-search" || searchCompletePending) return;
    const trimmed = runtime.librarySearchQuery.trim();
    if (!trimmed) return;
    const timer = window.setTimeout(() => {
      markTaskCompleted("new-lib-3-search");
      setSearchCompletePending(true);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [markTaskCompleted, overlayVisible, runtime.librarySearchQuery, searchCompletePending, step?.id]);

  useEffect(() => {
    if (!overlayVisible || step?.id !== "new-lib-3-search" || !searchCompletePending) return;
    let completeTimer: number | null = null;
    const fadeTimer = window.setTimeout(() => {
      setVanishing(true);
      completeTimer = window.setTimeout(() => {
        completeGuide();
      }, 480);
    }, 1350);
    return () => {
      window.clearTimeout(fadeTimer);
      if (completeTimer !== null) window.clearTimeout(completeTimer);
    };
  }, [completeGuide, overlayVisible, searchCompletePending, step?.id]);

  const waitingForAutoPanelContent = Boolean(
    !isPhone &&
      !contentWaitExpired &&
      onViewer &&
      step?.autoPanel &&
      ((step.autoPanel === "ai" &&
        (target.key !== "panel-ai" || runtime.viewerHasConversation === null)) ||
        (step.autoPanel === "notes" &&
          (target.key !== "panel-notes" || !runtime.viewerNotesLoaded))),
  );
  const cardPending =
    waitingForSearchAdvance ||
    !workspaceReady ||
    target.waitingForPrimary ||
    waitingForAutoPanelContent;

  // Enable position glide after the first visible paint on a route so the card never flies in from (0,0).
  useEffect(() => {
    if (!overlayVisible || cardPending || isPhone) return;
    const id = window.requestAnimationFrame(() => setGlideEnabled(true));
    return () => window.cancelAnimationFrame(id);
  }, [cardPending, isPhone, overlayVisible]);

  // Expose the active step's inline target on <html> for scroll-locked inline CSS rings
  // (e.g. [1] citation & quote cards), keyed by target rather than step id so renumbering is safe.
  useEffect(() => {
    if (!overlayVisible || cardPending || !step?.inlineTarget) {
      delete document.documentElement.dataset.guideInline;
      return;
    }
    document.documentElement.dataset.guideInline = step.inlineTarget;
    return () => {
      delete document.documentElement.dataset.guideInline;
    };
  }, [cardPending, overlayVisible, step?.inlineTarget]);

  // Reset per-step local UI state only when switching steps (completedTasks persists across the tour).
  useEffect(() => {
    setSepiaPreviewedFrom(null);
    setBodyExpanded(false);
  }, [step?.id, stepIndex]);

  // Whether the clamped phone body hides text (so More is worth showing).
  useLayoutEffect(() => {
    if (bodyExpanded) return;
    const el = bodyRef.current;
    setBodyClamped(Boolean(el && el.scrollHeight > el.clientHeight + 1));
  }, [bodyExpanded, step?.body, cardPending, overlayVisible, phoneSheetOpen, isPhone, target.viewport.width]);

  // Measure actual card height so viewport clamping is exact.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - rect.width) < 2 && Math.abs(prev.height - rect.height) < 2
          ? prev
          : { width: Math.round(rect.width), height: Math.round(rect.height) },
      );
    }
  }, [stepKey, cardPending, completedTasks.size, sepiaPreviewedFrom, isPhone]);

  // Auto-open the matching Viewer right panel once DocumentGate is ready (zero missed races!).
  useEffect(() => {
    if (!overlayVisible || !step?.autoPanel || isPhone || !onViewer || !runtime.viewerReady) return;
    const tab = step.autoPanel;
    runGuideProgrammatic(() => {
      getGuideActions("viewer")?.openPanel(tab);
    });
  }, [overlayVisible, step?.autoPanel, isPhone, onViewer, runtime.viewerReady, step?.id, stepIndex]);

  // Phones: stepping on while the panel sheet is open shows the new beat's panel in the sheet, or
  // closes the sheet when the beat points at the page or the top bar.
  useEffect(() => {
    if (!overlayVisible || !phoneSheetOpenRef.current) return;
    const viewer = getGuideActions("viewer");
    runGuideProgrammatic(() => {
      if (step?.autoPanel) viewer?.openPanel(step.autoPanel);
      else viewer?.closePanel();
    });
  }, [overlayVisible, step?.autoPanel, step?.id, stepIndex]);

  // If the reader is already in Sepia mode when entering a Comfort beat, mark the Sepia checklist
  // item completed immediately so it starts green and stays green even if switched back off.
  useEffect(() => {
    if (!overlayVisible || runtime.viewerTheme !== "sepia") return;
    if (step?.checklist?.some((item) => item.id === "comfort-sepia")) {
      markTaskCompleted("comfort-sepia");
    }
  }, [markTaskCompleted, overlayVisible, runtime.viewerTheme, step]);

  // Subscribe to reactive domain events for both single-task steps and multi-item checklists.
  // Completed task IDs persist in GuideContext for the duration of the tour.
  useEffect(() => {
    if (!overlayVisible || !step) return;
    const reactRules = step.reactTo
      ? Array.isArray(step.reactTo)
        ? step.reactTo
        : [step.reactTo]
      : [];
    const checklistItems = step.checklist ?? [];
    if (reactRules.length === 0 && checklistItems.length === 0) return;

    return subscribeGuideEvents((event, payload) => {
      for (const rule of reactRules) {
        if (event !== rule.event) continue;
        if (rule.match && !rule.match(payload)) continue;
        markTaskCompleted(step.id);
        break;
      }
      for (const item of checklistItems) {
        if (event !== item.event) continue;
        if (item.match && !item.match(payload)) continue;
        markTaskCompleted(item.id);
      }
    });
  }, [markTaskCompleted, overlayVisible, step, stepKey]);

  // Calm Escape handler: dismisses guide unless a Radix dialog/menu/popover is open or user is typing.
  useEffect(() => {
    if (!overlayVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector(OPEN_OVERLAY_SELECTOR)) return;
      if (isTypingTarget(e.target as HTMLElement | null)) return;
      e.preventDefault();
      e.stopPropagation();
      dismissGuide();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dismissGuide, overlayVisible]);

  const handleBack = useCallback(() => {
    if (!step) return;
    runGuideProgrammatic(() => {
      if (step.id === "demo-3-open" || step.id === "new-lib-3-search") {
        getGuideActions("library")?.clearSearch();
      } else if (step.id === "demo-2-search") {
        const lib = getGuideActions("library");
        lib?.clearSearch();
        lib?.closeInspector();
      } else if (step.id === "new-viewer-2-ai") {
        getGuideActions("viewer")?.closePanel();
      } else if (
        (step.id === "demo-7-comfort" || step.id === "new-viewer-4-comfort") &&
        sepiaPreviewedFrom !== null
      ) {
        getGuideActions("viewer")?.setTheme(sepiaPreviewedFrom);
        setSepiaPreviewedFrom(null);
      }
    });
    prevStep();
  }, [prevStep, sepiaPreviewedFrom, step]);

  const handleAction = useCallback(
    async (action: GuideStepAction) => {
      switch (action.id) {
        case "demo-search": {
          runGuideProgrammatic(() => {
            getGuideActions("library")?.runDemoSearch();
          });
          break;
        }
        case "open-flagship": {
          runGuideProgrammatic(() => {
            getGuideActions("library")?.openFlagshipPaper();
          });
          break;
        }
        case "jump-reissue": {
          runGuideProgrammatic(() => {
            getGuideActions("viewer")?.openFlagshipDemoPaper?.();
          });
          break;
        }
        case "toggle-sepia": {
          const viewer = getGuideActions("viewer");
          if (!viewer) return;
          runGuideProgrammatic(() => {
            const current = viewer.getTheme();
            if (current === "sepia") {
              const restore =
                sepiaPreviewedFrom && sepiaPreviewedFrom !== "sepia"
                  ? sepiaPreviewedFrom
                  : viewer.getAppTheme();
              viewer.setTheme(restore);
              setSepiaPreviewedFrom(null);
            } else {
              setSepiaPreviewedFrom(current);
              viewer.setTheme("sepia");
            }
          });
          break;
        }
        case "toggle-focus": {
          const viewer = getGuideActions("viewer");
          if (!viewer) return;
          runGuideProgrammatic(() => {
            viewer.setFocusMode(!viewer.getFocusMode());
          });
          break;
        }
        case "open-export": {
          const viewer = getGuideActions("viewer");
          if (!viewer) return;
          runGuideProgrammatic(() => {
            viewer.openExportDialog();
          });
          break;
        }
        case "open-panel-ai": {
          runGuideProgrammatic(() => {
            getGuideActions("viewer")?.openPanel("ai");
          });
          break;
        }
        case "open-panel-annotations": {
          runGuideProgrammatic(() => {
            getGuideActions("viewer")?.openPanel("annotations");
          });
          break;
        }
        case "open-panel-notes": {
          runGuideProgrammatic(() => {
            getGuideActions("viewer")?.openPanel("notes");
          });
          break;
        }
        case "sign-in-own": {
          setSigningOut(true);
          completeGuide();
          try {
            await apiLogout();
          } catch {
            /* session may already be gone */
          } finally {
            window.location.replace("/login");
          }
          break;
        }
      }
    },
    [completeGuide, sepiaPreviewedFrom],
  );

  if (!overlayVisible || !activeTrack || !step) {
    if (offer) {
      return (
        <GuideOfferPrompt
          track={offer.track}
          onViewer={onViewer}
          onAccept={acceptOffer}
          onDecline={declineOffer}
        />
      );
    }
    if (pauseNotice) {
      return (
        <GuidePauseCallout
          key={pauseNotice.id}
          notice={pauseNotice}
          canResume={onLibrary || onViewer}
          onResume={resumeFromPause}
          onDismiss={clearPauseNotice}
        />
      );
    }
    return null;
  }

  // On phone, if a Viewer beat targets a panel that wasn't auto-opened, offer a 1-tap button to open it.
  const effectiveAction: GuideStepAction | undefined =
    step.action ??
    (isPhone && step.autoPanel
      ? {
          id:
            step.autoPanel === "ai"
              ? "open-panel-ai"
              : step.autoPanel === "annotations"
                ? "open-panel-annotations"
                : "open-panel-notes",
          label:
            step.autoPanel === "ai"
              ? "Open AI panel"
              : step.autoPanel === "annotations"
                ? "Open Annotations"
                : "Open Notebook",
        }
      : undefined);

  const isDemoViewer = activeTrack === "demo" && onViewer;
  const isDemoLibrary = activeTrack === "demo" && !onViewer;
  const chapterSteps = isDemoLibrary
    ? { start: 0, count: DEMO_VIEWER_START_STEP }
    : isDemoViewer
      ? { start: DEMO_VIEWER_START_STEP, count: TRACK_STEP_COUNTS.demo - DEMO_VIEWER_START_STEP }
      : { start: 0, count: steps.length };
  const canGoBack = stepIndex > chapterSteps.start;
  const isFinalStep = stepIndex === steps.length - 1;

  const position = computeCardPosition({
    targetRect: target.rect,
    avoidRect: target.avoidRect,
    fallbackCorner: onViewer ? "bottom-left" : "bottom-right",
    cardWidth: cardSize.width,
    cardHeight: cardSize.height,
    viewportWidth: target.viewport.width,
    viewportHeight: target.viewport.height,
    preferredPlacement: step.placement,
    safeArea: {
      // Strictly below the top header bar (+ demo banner when visible) so top controls & Account menu are never covered.
      top: Math.max(56, target.headerBottom + 8),
      right: 16,
      bottom: onViewer ? 76 : 20,
      left: 16,
    },
  });

  const actionIcon = (id: GuideStepAction["id"]) => {
    switch (id) {
      case "demo-search":
        return <Search className="size-3.5" aria-hidden />;
      case "toggle-sepia":
        return <SunMedium className="size-3.5" aria-hidden />;
      case "sign-in-own":
        return <LogIn className="size-3.5" aria-hidden />;
      case "open-flagship":
      case "jump-reissue":
        return <ArrowRight className="size-3.5" aria-hidden />;
      default:
        return <Sparkles className="size-3.5" aria-hidden />;
    }
  };

  const sepiaActive = runtime.viewerTheme === "sepia";
  const focusActive = runtime.viewerFocusMode;
  const actionLabel =
    effectiveAction?.id === "toggle-sepia" && sepiaActive
      ? effectiveAction.activeLabel || "Switch back"
      : effectiveAction?.label;

  // Resolve persistent single-task celebration message if this beat's task was already completed.
  const firstReactRule = step.reactTo
    ? Array.isArray(step.reactTo)
      ? step.reactTo[0]
      : step.reactTo
    : undefined;
  const celebration =
    firstReactRule && completedTasks.has(step.id) ? firstReactRule.message : null;

  // Wait cleanly until the underlying workspace, search results, or auto-opened panel content are loaded
  // so the card and spotlight appear once in their final spot instead of jumping while things load.
  if (cardPending) {
    return null;
  }

  const stepNumber = stepIndex - chapterSteps.start + 1;
  const progressPct = Math.round((stepNumber / Math.max(1, chapterSteps.count)) * 100);
  const nextButtonLabel = step.nextLabel ?? (isFinalStep ? "Done" : "Next");
  const showNextArrow = !isFinalStep;

  // Phones with the panel sheet open: the sheet covers the page and its backdrop sits above the
  // card, so the tour shrinks to a slim bar in the strip above the sheet (Next and close only).
  if (phoneSheetOpen) {
    return (
      <section
        role="region"
        aria-label="Interactive guide"
        data-testid="guide-card"
        data-guide-track={activeTrack}
        data-guide-step={step.id}
        data-guide-dock="sheet"
        className={cn(
          "fixed inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] z-[1080] flex items-center gap-2 rounded-full py-1 pr-1 pl-3 animate-in fade-in-0 duration-150 motion-reduce:animate-none",
          CARD_SURFACE_CLASS,
        )}
      >
        <Compass className="size-3.5 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-[13px]">
          <span className="font-medium tabular-nums text-primary">
            {stepNumber}/{chapterSteps.count}
          </span>{" "}
          <span className="font-medium text-foreground">{step.title}</span>
        </p>
        {celebration && (
          <>
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <span role="status" data-testid="guide-celebration" className="sr-only">
              {celebration}
            </span>
          </>
        )}
        <Button
          type="button"
          size="sm"
          data-testid="guide-next"
          onClick={nextStep}
          className={cn("h-9 shrink-0 gap-1 rounded-full px-3.5 text-[13px]", PRIMARY_INK_BTN_CLASS)}
        >
          <span>{nextButtonLabel}</span>
          {showNextArrow && <ArrowRight className="size-3.5" aria-hidden />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss guide"
          onClick={() => dismissGuide()}
          className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </Button>
      </section>
    );
  }

  // Non-blocking soft breathing spotlight ring (zero dark scrim, zero scroll listeners)
  const isCompactTarget = Boolean(
    target.rect && target.rect.width < 560 && target.rect.height < 120,
  );
  const spotlight = target.rect ? (
    <div
      key={target.key ?? "spotlight"}
      aria-hidden="true"
      data-testid="guide-spotlight"
      data-guide-target={target.key ?? undefined}
      className={cn(
        "pp-guide-spotlight pointer-events-none fixed z-[1040] rounded-xl ring-2 ring-primary/85 animate-in fade-in-0 duration-150 motion-reduce:animate-none transition-opacity",
        vanishing && "opacity-0 duration-500",
      )}
      style={{
        top: Math.max(2, target.rect.top - 4),
        left: Math.max(2, target.rect.left - 4),
        width: target.rect.width + 8,
        height: target.rect.height + 8,
      }}
    >
      {isCompactTarget && (
        <span className="absolute -top-1 -right-1 flex size-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2.5 rounded-full bg-primary ring-2 ring-background" />
        </span>
      )}
    </div>
  ) : null;

  // Stacked interactive checklist (e.g. Comfort beat: Sepia, Focus mode, Export PDF).
  // Every row starts calm muted/grey, has a 1-click shortcut, and flips independently to green
  // once tried — staying green for the rest of the tour even after toggling back off.
  const checklistBlock =
    step.checklist && step.checklist.length > 0 ? (
      <div
        data-testid="guide-checklist"
        className="mt-2.5 space-y-1.5"
        role="group"
        aria-label="Try these features"
      >
        {step.checklist.map((item: GuideChecklistItem) => {
          const done =
            completedTasks.has(item.id) ||
            (item.id === "comfort-sepia" && runtime.viewerTheme === "sepia");
          const isActiveToggle =
            (item.action?.id === "toggle-sepia" && sepiaActive) ||
            (item.action?.id === "toggle-focus" && focusActive);
          const pillLabel =
            item.action && isActiveToggle && item.action.activeLabel
              ? item.action.activeLabel
              : item.action?.label;

          return (
            <button
              key={item.id}
              type="button"
              data-testid={item.action ? `guide-action-${item.action.id}` : `guide-task-${item.id}`}
              data-guide-task={item.id}
              data-completed={done ? "true" : "false"}
              onClick={() => {
                if (item.action) void handleAction(item.action);
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-colors",
                done
                  ? "border-emerald-500/35 bg-emerald-500/10 font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-border/80 bg-muted/45 text-muted-foreground hover:border-border hover:bg-muted/75 hover:text-foreground",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                {done ? (
                  <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <span className="relative flex size-2 shrink-0" aria-hidden>
                    <span className="relative inline-flex size-2 rounded-full bg-muted-foreground/55" />
                  </span>
                )}
                <span className="truncate">{done ? item.doneLabel : item.label}</span>
                {item.shortcutHint && !done && (
                  <kbd className="hidden rounded border border-border/80 bg-background/80 px-1 py-px font-mono text-[10px] font-medium text-muted-foreground md:inline-flex">
                    {item.shortcutHint}
                  </kbd>
                )}
              </span>

              {pillLabel && (
                <span
                  className={cn(
                    "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors",
                    done
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-200"
                      : "bg-background/85 text-foreground shadow-2xs ring-1 ring-border/70",
                  )}
                >
                  {pillLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
    ) : null;

  // Unified interactive "Try it" prompt that morphs in place into emerald success feedback (zero layout jump)
  const interactiveFeedback = checklistBlock
    ? null
    : celebration ? (
      <div
        role="status"
        data-testid="guide-celebration"
        className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 transition-colors dark:text-emerald-300"
      >
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
        <span>{celebration}</span>
      </div>
    ) : step.tryHint ? (
      <div
        data-testid="guide-try-hint"
        className="mt-2.5 flex items-center gap-2 rounded-xl border border-border/80 bg-muted/45 px-2.5 py-1.5 text-xs text-muted-foreground"
      >
        <span className="relative flex size-2 shrink-0" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/45 motion-reduce:hidden" />
          <span className="relative inline-flex size-2 rounded-full bg-primary" />
        </span>
        <span>{step.tryHint}</span>
      </div>
    ) : null;

  const isPhoneDock = position.mode === "phone-dock";

  // Optional 1-click interactive chip
  const actionChip =
    effectiveAction && actionLabel ? (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        data-testid={`guide-action-${effectiveAction.id}`}
        onClick={() => void handleAction(effectiveAction)}
        className={cn(ACTION_CHIP_CLASS, isPhoneDock && "h-9")}
      >
        {actionIcon(effectiveAction.id)}
        <span>{actionLabel}</span>
      </Button>
    ) : null;

  // Optional secondary CTA on closing beat
  const secondaryButton = step.secondaryAction ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={signingOut}
      data-testid={`guide-action-${step.secondaryAction.id}`}
      onClick={() => void handleAction(step.secondaryAction!)}
      className={cn("w-full justify-center gap-1.5 rounded-lg text-xs", isPhoneDock ? "h-9" : "h-8")}
    >
      {actionIcon(step.secondaryAction.id)}
      <span>{signingOut ? "Signing out…" : step.secondaryAction.label}</span>
    </Button>
  ) : null;

  if (isPhoneDock) {
    // Phones: one compact card docked to the edge away from the target. The copy is clamped to
    // two lines behind a More toggle, so the card covers a strip of the screen, not half of it.
    const dockTop = position.edge === "top";
    return (
      <>
        {spotlight}
        <section
          ref={cardRef}
          role="region"
          aria-label="Interactive guide"
          data-testid="guide-card"
          data-guide-track={activeTrack}
          data-guide-step={step.id}
          data-guide-dock={dockTop ? "top" : "bottom"}
          data-guide-vanishing={vanishing ? "true" : undefined}
          className={cn(
            "fixed inset-x-2 z-[1050] overflow-hidden rounded-2xl animate-in fade-in-0 duration-150 motion-reduce:animate-none transition-all",
            CARD_SURFACE_CLASS,
            vanishing && "pointer-events-none translate-y-1 opacity-0 duration-500 ease-out",
            bodyExpanded && "max-h-[60dvh] overflow-y-auto",
            !dockTop &&
              (onViewer
                ? "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
                : "bottom-[max(0.5rem,env(safe-area-inset-bottom))]"),
          )}
          style={dockTop ? { top: position.top } : undefined}
        >
          {/* Edge-to-edge top progress bar */}
          <div
            className="h-[2.5px] w-full bg-muted/80"
            aria-label={`Step ${stepNumber} of ${chapterSteps.count}`}
          >
            <div
              className="h-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="px-3.5 pt-2.5 pb-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="flex items-center gap-1 text-[11px] font-medium text-primary">
                  <Compass className="size-3 shrink-0" aria-hidden />
                  <span className="tabular-nums">
                    Tour · {stepNumber} of {chapterSteps.count}
                  </span>
                </p>
                <h3 className="mt-0.5 font-serif text-[15px] font-medium leading-snug tracking-[-0.01em] text-foreground">
                  {step.title}
                </h3>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Dismiss guide"
                onClick={() => dismissGuide()}
                className="-mr-2 -mt-1 size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>

            <p
              ref={bodyRef}
              data-testid="guide-body"
              className={cn(
                "mt-1 text-[13px] leading-relaxed text-muted-foreground",
                !bodyExpanded && "line-clamp-2",
              )}
            >
              {step.body}
            </p>
            {bodyClamped && (
              <button
                type="button"
                aria-expanded={bodyExpanded}
                data-testid="guide-more"
                onClick={() => setBodyExpanded((v) => !v)}
                className="-my-1 py-1 text-xs font-medium text-primary"
              >
                {bodyExpanded ? "Less" : "More"}
              </button>
            )}

            {checklistBlock}

            {!checklistBlock && celebration && (
              <div
                role="status"
                data-testid="guide-celebration"
                className="mt-2 flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
              >
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                <span>{celebration}</span>
              </div>
            )}

            {actionChip && <div className="mt-2">{actionChip}</div>}
            {secondaryButton && <div className="mt-2">{secondaryButton}</div>}

            <div className="mt-2.5 flex items-center justify-end gap-1.5">
              {canGoBack && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Back"
                  data-testid="guide-back"
                  onClick={handleBack}
                  className="size-9 rounded-lg"
                >
                  <ArrowLeft className="size-4" aria-hidden />
                </Button>
              )}
              <Button
                type="button"
                variant="default"
                size="sm"
                data-testid="guide-next"
                onClick={nextStep}
                className={cn("h-9 gap-1 rounded-lg px-3.5 text-[13px]", PRIMARY_INK_BTN_CLASS)}
              >
                <span>{nextButtonLabel}</span>
                {showNextArrow && <ArrowRight className="size-3.5" aria-hidden />}
              </Button>
            </div>
          </div>
        </section>
      </>
    );
  }

  // Short readable chapter label for desktop/tablet editorial header
  const chapterLabel = step.chapter.includes("·")
    ? step.chapter.split("·").slice(1).join("·").trim()
    : step.chapter;

  return (
    <>
      {spotlight}

      {/* Editorial Companion Card */}
      <section
        ref={cardRef}
        role="region"
        aria-label="Interactive guide"
        data-testid="guide-card"
        data-guide-track={activeTrack}
        data-guide-step={step.id}
        data-guide-vanishing={vanishing ? "true" : undefined}
        className={cn(
          "fixed z-[1050] w-[348px] max-w-[calc(100vw-2rem)] rounded-2xl animate-in fade-in-0 duration-150 motion-reduce:animate-none",
          CARD_SURFACE_CLASS,
          glideEnabled && !vanishing && "transition-[top,left] duration-200 ease-out motion-reduce:transition-none",
          vanishing && "pointer-events-none translate-y-1 opacity-0 transition-all duration-500 ease-out motion-reduce:transition-none",
        )}
        style={{ top: position.top, left: position.left }}
      >
        {/* Directional pointer caret when anchored to a target */}
        {position.mode === "anchored" && position.side && position.caretOffset !== undefined && (
          <GuideCaret side={position.side} offset={position.caretOffset} />
        )}

        {/* Inner wrapper keeps content crisp without colliding with outer directional carets */}
        <div className="p-4 pt-3.5">
          {/* Header: quiet editorial kicker + step counter + single close button */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium tracking-[0.02em] text-muted-foreground">
              <Compass className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="truncate uppercase">{chapterLabel}</span>
              <span aria-hidden className="text-border">
                ·
              </span>
              <span className="shrink-0 tabular-nums text-foreground/75">
                {stepNumber} / {chapterSteps.count}
              </span>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss guide"
              title="Dismiss"
              onClick={() => dismissGuide()}
              className="-mr-1.5 size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </div>

          {/* Inset hairline progress bar (keeps all 4 outer borders crisp for directional carets) */}
          <div
            className="mt-2 h-[2px] w-full overflow-hidden rounded-full bg-muted/85"
            aria-label={`Step ${stepNumber} of ${chapterSteps.count}`}
          >
            <div
              className="h-full rounded-full bg-foreground/80 transition-[width] duration-300 ease-out dark:bg-primary motion-reduce:transition-none"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Step content with subtle per-step micro-transition */}
          <div
            key={step.id}
            className="animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
          >
            <h3 className="mt-3 font-serif text-[1.125rem] font-medium leading-[1.25] tracking-[-0.015em] text-foreground">
              {step.title}
            </h3>
            <p className="mt-1.5 text-[13px] leading-[1.55] text-muted-foreground">{step.body}</p>

            {checklistBlock}
            {interactiveFeedback}
            {actionChip && <div className="mt-3">{actionChip}</div>}
            {secondaryButton && <div className="mt-3">{secondaryButton}</div>}
          </div>

          {/* Balanced footer: Skip on left, Back + Editorial Ink Next on right */}
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/65 pt-3">
            <div>
              {!isFinalStep && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => dismissGuide()}
                  className="-ml-2 h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  Skip
                </Button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {canGoBack && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="guide-back"
                  onClick={handleBack}
                  className="h-7.5 gap-1 rounded-lg px-2.5 text-xs"
                >
                  <ArrowLeft className="size-3" aria-hidden />
                  Back
                </Button>
              )}

              <Button
                type="button"
                variant="default"
                size="sm"
                data-testid="guide-next"
                onClick={nextStep}
                className={cn("h-7.5 gap-1 rounded-lg px-3 text-xs", PRIMARY_INK_BTN_CLASS)}
              >
                <span>{nextButtonLabel}</span>
                {showNextArrow && <ArrowRight className="size-3" aria-hidden />}
              </Button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/** Small rotated square pointer caret connecting an anchored guide card to its spotlighted target. */
function GuideCaret({
  side,
  offset,
}: {
  side: "top" | "bottom" | "left" | "right";
  offset: number;
}) {
  if (side === "bottom") {
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-[5px] size-2.5 -translate-x-1/2 rotate-45 border-t border-l border-border/85 bg-popover"
        style={{ left: offset }}
      />
    );
  }
  if (side === "top") {
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[5px] size-2.5 -translate-x-1/2 rotate-45 border-r border-b border-border/85 bg-popover"
        style={{ left: offset }}
      />
    );
  }
  if (side === "left") {
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-[5px] size-2.5 -translate-y-1/2 rotate-45 border-t border-r border-border/85 bg-popover"
        style={{ top: offset }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -left-[5px] size-2.5 -translate-y-1/2 rotate-45 border-b border-l border-border/85 bg-popover"
      style={{ top: offset }}
    />
  );
}

interface PauseAnchorBox {
  kind: "help" | "help-phone" | "floating";
  top: number;
  left: number;
  caretLeft?: number;
}

const PAUSE_CALLOUT_WIDTH = 304;

function measurePauseAnchor(): PauseAnchorBox | null {
  const candidates: Array<{ selector: string; kind: "help" | "help-phone" }> = [
    { selector: '[data-guide-anchor="help"]', kind: "help" },
    { selector: '[data-guide-anchor="help-phone"]', kind: "help-phone" },
  ];
  const vw = window.innerWidth;
  const width = Math.min(PAUSE_CALLOUT_WIDTH, vw - 24);
  for (const c of candidates) {
    const el = document.querySelector(c.selector);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const centerX = r.left + r.width / 2;
    const left = Math.max(12, Math.min(vw - 12 - width, Math.round(r.right - width)));
    const caretLeft = Math.max(18, Math.min(width - 18, Math.round(centerX - left)));
    return {
      kind: c.kind,
      top: Math.round(r.bottom + 10),
      left,
      caretLeft,
    };
  }
  return null;
}

/**
 * Compact editorial callout anchored directly beneath the active page's `?` Help button
 * (or phone menu button) whenever the tour is paused manually or auto-skipped off-script.
 * Briefly highlights the `?` icon so the user immediately learns where to restart or resume.
 */
function GuidePauseCallout({
  notice,
  canResume,
  onResume,
  onDismiss,
}: {
  notice: GuidePauseNotice;
  canResume: boolean;
  onResume: () => void;
  onDismiss: () => void;
}) {
  const [anchor, setAnchor] = useState<PauseAnchorBox | null>(() =>
    typeof window !== "undefined" ? measurePauseAnchor() : null,
  );
  const [ready, setReady] = useState<boolean>(() => Boolean(anchor) || !notice.crossedToViewer);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const remainingMsRef = useRef(PAUSE_CALLOUT_DURATION_MS);
  const timerStartedAtRef = useRef<number | null>(null);

  // Measure the ? help anchor; when transitioning straight into the Viewer, wait briefly for TopBar.
  useEffect(() => {
    const sync = () => {
      const measured = measurePauseAnchor();
      if (measured) {
        setAnchor(measured);
        setReady(true);
        return true;
      }
      return false;
    };

    if (sync()) {
      const onResize = () => {
        const next = measurePauseAnchor();
        if (next) setAnchor(next);
      };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        if (sync()) {
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    const fallbackTimer = window.setTimeout(() => {
      observer?.disconnect();
      observer = null;
      if (!sync()) {
        setAnchor({
          kind: "floating",
          top: 60,
          left: Math.max(12, window.innerWidth - 12 - Math.min(PAUSE_CALLOUT_WIDTH, window.innerWidth - 24)),
        });
        setReady(true);
      }
    }, notice.crossedToViewer ? 1600 : 120);

    const onResize = () => {
      const next = measurePauseAnchor();
      if (next) setAnchor(next);
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
      window.clearTimeout(fallbackTimer);
    };
  }, [notice.crossedToViewer, notice.id]);

  // Brief visual pulse on the ? button itself once the anchored callout appears.
  useEffect(() => {
    if (!ready || !anchor || anchor.kind === "floating") return;
    document.documentElement.dataset.guideHelpPulse = "true";
    const t = window.setTimeout(() => {
      delete document.documentElement.dataset.guideHelpPulse;
    }, 1500);
    return () => {
      window.clearTimeout(t);
      delete document.documentElement.dataset.guideHelpPulse;
    };
  }, [anchor, notice.id, ready]);

  // Auto-dismiss calmly after PAUSE_CALLOUT_DURATION_MS (pauses while hovered or focused;
  // fades out before unmounting unless reduced motion is preferred).
  useEffect(() => {
    if (!ready || hoverPaused || fadingOut) return;
    const delay = remainingMsRef.current;
    timerStartedAtRef.current = Date.now();
    const t = window.setTimeout(() => {
      timerStartedAtRef.current = null;
      const prefersReducedMotion = Boolean(
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
      );
      if (prefersReducedMotion) {
        onDismiss();
      } else {
        setFadingOut(true);
      }
    }, delay);
    return () => {
      window.clearTimeout(t);
      if (timerStartedAtRef.current !== null) {
        const elapsed = Date.now() - timerStartedAtRef.current;
        remainingMsRef.current = nextPauseCalloutRemainingMs(
          remainingMsRef.current,
          elapsed,
          PAUSE_CALLOUT_RESUME_GRACE_MS,
        );
        timerStartedAtRef.current = null;
      }
    };
  }, [fadingOut, hoverPaused, notice.id, onDismiss, ready]);

  // Complete unmount once the fade-out transition finishes.
  useEffect(() => {
    if (!fadingOut) return;
    const t = window.setTimeout(onDismiss, PAUSE_CALLOUT_FADE_MS);
    return () => window.clearTimeout(t);
  }, [fadingOut, onDismiss]);

  if (!ready || !anchor) return null;

  const subtitle =
    anchor.kind === "floating"
      ? "Restart anytime from ? in the library."
      : notice.crossedToViewer
        ? "Continue the reader tour anytime here."
        : anchor.kind === "help-phone"
          ? "Resume or restart anytime from this menu."
          : "Resume or restart anytime here.";

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label="Guide paused"
      data-testid="guide-pause-notice"
      data-guide-pause-reason={notice.reason}
      data-guide-pause-anchor={anchor.kind}
      data-guide-fading={fadingOut ? "true" : undefined}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHoverPaused(false);
        }
      }}
      className={cn(
        "fixed z-[1060] w-[304px] max-w-[calc(100vw-1.5rem)] rounded-2xl px-3.5 py-2.5",
        CARD_SURFACE_CLASS,
        fadingOut
          ? "pointer-events-none -translate-y-1 opacity-0 transition-[opacity,translate,transform] duration-[250ms] ease-out motion-reduce:transition-none"
          : "animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none",
      )}
      style={{ top: anchor.top, left: anchor.left }}
    >
      {anchor.caretLeft !== undefined && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-[5px] size-2.5 -translate-x-1/2 rotate-45 border-t border-l border-border/85 bg-popover"
          style={{ left: anchor.caretLeft }}
        />
      )}
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
        >
          <Compass className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold leading-tight text-foreground">Tour paused</p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canResume && (
            <Button
              type="button"
              size="sm"
              data-testid="guide-pause-resume"
              onClick={onResume}
              className={cn("h-7 gap-1 rounded-lg px-2.5 text-xs", PRIMARY_INK_BTN_CLASS)}
            >
              <RotateCcw className="size-3" aria-hidden />
              <span>Resume</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close pause notice"
            data-testid="guide-pause-close"
            onClick={onDismiss}
            className="-mr-1 size-7 rounded-full text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
    </section>
  );
}

const OFFER_COPY: Record<GuideTrackId, { title: string; detail: string }> = {
  demo: { title: "New here?", detail: "Take the tour" },
  "new-user-library": { title: "New here?", detail: "Take the tour" },
  "new-user-viewer": { title: "First paper?", detail: "Take the tour" },
};

/**
 * Phones: the small prompt shown in place of a tour that would start by itself. Start runs the
 * tour; × declines it (counted as dismissing, so it isn't offered again).
 */
function GuideOfferPrompt({
  track,
  onViewer,
  onAccept,
  onDecline,
}: {
  track: GuideTrackId;
  onViewer: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const copy = OFFER_COPY[track];
  return (
    <section
      role="region"
      aria-label="Interactive guide"
      data-testid="guide-offer"
      data-guide-track={track}
      className={cn(
        "fixed inset-x-3 z-[1050] flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none",
        CARD_SURFACE_CLASS,
        onViewer
          ? "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
          : "bottom-[max(0.75rem,env(safe-area-inset-bottom))]",
      )}
    >
      <Compass className="size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 truncate text-[13px]">
        <span className="font-medium text-foreground">{copy.title}</span>{" "}
        <span className="text-muted-foreground">{copy.detail}</span>
      </p>
      <Button
        type="button"
        size="sm"
        data-testid="guide-offer-start"
        onClick={onAccept}
        className={cn("h-9 shrink-0 rounded-full px-4 text-[13px]", PRIMARY_INK_BTN_CLASS)}
      >
        Start
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss guide offer"
        data-testid="guide-offer-dismiss"
        onClick={onDecline}
        className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </Button>
    </section>
  );
}
