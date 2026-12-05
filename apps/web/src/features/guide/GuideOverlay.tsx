import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronUp,
  Compass,
  LogIn,
  Minus,
  Search,
  Sparkles,
  SunMedium,
  X,
} from "lucide-react";

import { Button } from "../../components/ui/button";
import { logout as apiLogout } from "../../lib/api";
import { cn } from "../../lib/utils";
import { isTypingTarget } from "../viewer/commands/keys";
import { getGuideActions, subscribeGuideEvents, useGuide } from "./GuideContext";
import { resolveTrackSteps, type GuideStepAction } from "./tracks";
import { DEMO_VIEWER_START_STEP, TRACK_STEP_COUNTS, type GuideTrackId } from "./types";
import { computeCardPosition, useGuideTarget } from "./useGuideTarget";

const CARD_FALLBACK_WIDTH = 344;
const CARD_FALLBACK_HEIGHT = 236;

const ACTION_CHIP_CLASS =
  "h-8 gap-1.5 border border-primary/25 bg-primary/[0.07] px-2.5 text-xs font-medium text-foreground hover:border-primary/40 hover:bg-primary/[0.12]";

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [role="listbox"]:not([data-state="closed"]), [data-slot="popover-content"][data-state="open"]';

export default function GuideOverlay() {
  const {
    activeTrack,
    stepIndex,
    overlayVisible,
    runtime,
    nextStep,
    prevStep,
    dismissGuide,
    completeGuide,
    offer,
    acceptOffer,
    declineOffer,
  } = useGuide();
  const location = useLocation();
  const onViewer = location.pathname.startsWith("/doc/");

  const steps = useMemo(
    () => (activeTrack ? resolveTrackSteps(activeTrack, runtime) : []),
    [activeTrack, runtime],
  );
  const step = steps[stepIndex] ?? null;

  const [celebration, setCelebration] = useState<string | null>(null);
  const [sepiaPreviewedFrom, setSepiaPreviewedFrom] = useState<"light" | "sepia" | "dark" | null>(
    null,
  );
  const [minimized, setMinimized] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [contentWaitExpired, setContentWaitExpired] = useState(false);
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

  // Un-minimize when transitioning between Library and Viewer chapters so Chapter 2 greets the user.
  useEffect(() => {
    setMinimized(false);
  }, [activeTrack, onViewer]);

  // Safety timeout so an unusually slow AI/Notes network call never hides the guide indefinitely.
  useEffect(() => {
    setContentWaitExpired(false);
    if (!overlayVisible || !step?.autoPanel || isPhone) return;
    if (onViewer && !runtime.viewerReady) return;
    const timer = window.setTimeout(() => setContentWaitExpired(true), 1500);
    return () => window.clearTimeout(timer);
  }, [isPhone, onViewer, overlayVisible, runtime.viewerReady, step?.autoPanel, step?.id, stepIndex]);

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
  const cardPending = !minimized && (!workspaceReady || target.waitingForPrimary || waitingForAutoPanelContent);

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

  // Reset per-step celebration & sepia toggle state only when switching steps (not when layout/avoidKey updates).
  useEffect(() => {
    setCelebration(null);
    setSepiaPreviewedFrom(null);
    setBodyExpanded(false);
  }, [step?.id, stepIndex]);

  // Whether the clamped phone body hides text (so More is worth showing).
  useLayoutEffect(() => {
    if (bodyExpanded) return;
    const el = bodyRef.current;
    setBodyClamped(Boolean(el && el.scrollHeight > el.clientHeight + 1));
  }, [bodyExpanded, step?.body, cardPending, minimized, overlayVisible, phoneSheetOpen, isPhone, target.viewport.width]);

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
  }, [stepKey, cardPending, celebration, sepiaPreviewedFrom, isPhone]);

  // Auto-open the matching Viewer right panel once DocumentGate is ready (zero missed races!).
  useEffect(() => {
    if (!overlayVisible || !step?.autoPanel || isPhone || !onViewer || !runtime.viewerReady) return;
    getGuideActions("viewer")?.openPanel(step.autoPanel);
  }, [overlayVisible, step?.autoPanel, isPhone, onViewer, runtime.viewerReady, step?.id, stepIndex]);

  // Phones: stepping on while the panel sheet is open shows the new beat's panel in the sheet, or
  // closes the sheet when the beat points at the page or the top bar.
  useEffect(() => {
    if (!overlayVisible || !phoneSheetOpenRef.current) return;
    const viewer = getGuideActions("viewer");
    if (step?.autoPanel) viewer?.openPanel(step.autoPanel);
    else viewer?.closePanel();
  }, [overlayVisible, step?.autoPanel, step?.id, stepIndex]);

  // Subscribe to reactive domain events for the active step.
  useEffect(() => {
    if (!overlayVisible || !step?.reactTo) return;
    const rule = step.reactTo;
    return subscribeGuideEvents((event, payload) => {
      if (event !== rule.event) return;
      if (rule.match && !rule.match(payload)) return;
      setCelebration(rule.message);
    });
  }, [overlayVisible, step?.reactTo, stepKey]);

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

  const handleAction = useCallback(
    async (action: GuideStepAction) => {
      switch (action.id) {
        case "demo-search": {
          getGuideActions("library")?.runDemoSearch();
          break;
        }
        case "open-flagship": {
          getGuideActions("library")?.openFlagshipPaper();
          break;
        }
        case "jump-reissue": {
          getGuideActions("viewer")?.openFlagshipDemoPaper?.();
          break;
        }
        case "toggle-sepia": {
          const viewer = getGuideActions("viewer");
          if (!viewer) return;
          if (sepiaPreviewedFrom !== null) {
            const restore = sepiaPreviewedFrom === "sepia" ? "light" : sepiaPreviewedFrom;
            viewer.setTheme(restore);
            setSepiaPreviewedFrom(null);
          } else {
            const current = viewer.getTheme();
            setSepiaPreviewedFrom(current);
            viewer.setTheme(current === "sepia" ? "light" : "sepia");
          }
          break;
        }
        case "open-panel-ai": {
          getGuideActions("viewer")?.openPanel("ai");
          break;
        }
        case "open-panel-annotations": {
          getGuideActions("viewer")?.openPanel("annotations");
          break;
        }
        case "open-panel-notes": {
          getGuideActions("viewer")?.openPanel("notes");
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
    return offer ? (
      <GuideOfferPrompt
        track={offer.track}
        onViewer={onViewer}
        onAccept={acceptOffer}
        onDecline={declineOffer}
      />
    ) : null;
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

  const sepiaActive =
    effectiveAction?.id === "toggle-sepia" &&
    (sepiaPreviewedFrom !== null || runtime.viewerTheme === "sepia");
  const actionLabel =
    effectiveAction?.id === "toggle-sepia" && sepiaActive
      ? effectiveAction.activeLabel || "Switch back"
      : effectiveAction?.label;

  // Wait cleanly until the underlying workspace & auto-opened panel content are loaded
  // so the card and spotlight appear once in their final spot instead of jumping while things load.
  if (cardPending) {
    return null;
  }

  const stepNumber = stepIndex - chapterSteps.start + 1;
  const nextButtonLabel = step.nextLabel ?? (isFinalStep ? "Done" : "Next");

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
        className="fixed inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] z-[1080] flex items-center gap-2 rounded-full border border-border bg-popover py-1 pr-1 pl-3 text-popover-foreground shadow-lg animate-in fade-in-0 duration-150 motion-reduce:animate-none"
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
          className="h-9 shrink-0 gap-1 rounded-full px-3.5 text-[13px]"
        >
          <span>{nextButtonLabel}</span>
          {!step.nextLabel && !isFinalStep && <ArrowRight className="size-3.5" aria-hidden />}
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

  if (minimized) {
    return (
      <section
        role="region"
        aria-label="Interactive guide"
        data-testid="guide-card"
        data-guide-track={activeTrack}
        data-guide-step={step.id}
        data-guide-minimized="true"
        className={cn(
          "fixed z-[1050] flex items-center gap-2 rounded-full border border-border bg-popover py-1.5 pr-1.5 pl-3 text-popover-foreground shadow-lg animate-in fade-in-0 duration-150 motion-reduce:animate-none",
          onViewer
            ? "bottom-[max(4.5rem,env(safe-area-inset-bottom))] left-4"
            : "right-4 bottom-[max(1rem,env(safe-area-inset-bottom))]",
        )}
      >
        <button
          type="button"
          onClick={() => setMinimized(false)}
          aria-label="Expand guide"
          className="inline-flex max-w-[220px] items-center gap-2 text-left text-xs font-medium text-foreground transition-colors hover:text-primary"
        >
          <Compass className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate">{step.title}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {stepIndex - chapterSteps.start + 1}/{chapterSteps.count}
          </span>
          <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss guide"
          onClick={() => dismissGuide()}
          className="size-6 rounded-full text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </section>
    );
  }

  // Non-blocking soft spotlight ring — fades cleanly in place (zero diagonal morphing, zero scroll listeners)
  const spotlight = target.rect ? (
    <div
      key={target.key ?? "spotlight"}
      aria-hidden="true"
      data-testid="guide-spotlight"
      data-guide-target={target.key ?? undefined}
      className="pointer-events-none fixed z-[1040] rounded-lg ring-2 ring-primary/85 shadow-[0_0_0_5px_color-mix(in_oklch,var(--primary)_16%,transparent)] animate-in fade-in-0 duration-150 motion-reduce:animate-none"
      style={{
        top: Math.max(2, target.rect.top - 4),
        left: Math.max(2, target.rect.left - 4),
        width: target.rect.width + 8,
        height: target.rect.height + 8,
      }}
    />
  ) : null;

  const progressDots = (
    <div className="flex items-center gap-1.5" aria-label={`Step ${stepNumber} of ${chapterSteps.count}`}>
      {Array.from({ length: chapterSteps.count }).map((_, i) => {
        const absoluteIdx = chapterSteps.start + i;
        const current = absoluteIdx === stepIndex;
        const completed = absoluteIdx < stepIndex;
        return (
          <span
            key={absoluteIdx}
            aria-hidden="true"
            className={cn(
              "h-1.5 rounded-full transition-all duration-200",
              current ? "w-4 bg-primary" : completed ? "w-1.5 bg-primary/45" : "w-1.5 bg-muted-foreground/30",
            )}
          />
        );
      })}
    </div>
  );

  const celebrationBadge = celebration ? (
    <div
      role="status"
      data-testid="guide-celebration"
      className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
    >
      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
      <span>{celebration}</span>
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
      className={cn("w-full justify-center gap-1.5 text-xs", isPhoneDock ? "h-9" : "h-8")}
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
          className={cn(
            "fixed inset-x-2 z-[1050] rounded-2xl border border-border bg-popover px-3.5 pt-2.5 pb-2.5 text-popover-foreground shadow-xl animate-in fade-in-0 duration-150 motion-reduce:animate-none",
            bodyExpanded && "max-h-[60dvh] overflow-y-auto",
            !dockTop &&
              (onViewer
                ? "bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
                : "bottom-[max(0.5rem,env(safe-area-inset-bottom))]"),
          )}
          style={dockTop ? { top: position.top } : undefined}
        >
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
            <div className="-mr-2 -mt-1 flex shrink-0 items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Minimize guide"
                onClick={() => setMinimized(true)}
                className="size-9 text-muted-foreground hover:text-foreground"
              >
                <Minus className="size-4" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Dismiss guide"
                onClick={() => dismissGuide()}
                className="size-9 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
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

          {celebrationBadge}

          {actionChip && <div className="mt-2">{actionChip}</div>}
          {secondaryButton && <div className="mt-2">{secondaryButton}</div>}

          <div className="mt-2.5 flex items-center justify-between gap-2">
            {progressDots}
            <div className="flex items-center gap-1.5">
              {canGoBack && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label="Back"
                  data-testid="guide-back"
                  onClick={prevStep}
                  className="size-9"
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
                className="h-9 gap-1 px-3.5 text-[13px]"
              >
                <span>{nextButtonLabel}</span>
                {!step.nextLabel && !isFinalStep && <ArrowRight className="size-3.5" aria-hidden />}
              </Button>
            </div>
          </div>
        </section>
      </>
    );
  }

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
        className="fixed z-[1050] w-[344px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl animate-in fade-in-0 duration-150 motion-reduce:animate-none"
        style={{ top: position.top, left: position.left }}
      >
        {/* Top row: chapter pill + minimize & close buttons */}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
            <Compass className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{step.chapter}</span>
          </span>

          <div className="-mr-1 flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Minimize guide"
              title="Minimize"
              onClick={() => setMinimized(true)}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <Minus className="size-3.5" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Dismiss guide"
              title="Dismiss"
              onClick={() => dismissGuide()}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>

        {/* Title & editorial copy */}
        <h3 className="mt-2 font-serif text-[1.0625rem] font-medium leading-snug tracking-[-0.01em] text-foreground">
          {step.title}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{step.body}</p>

        {celebrationBadge}
        {actionChip && <div className="mt-3">{actionChip}</div>}
        {secondaryButton && <div className="mt-3">{secondaryButton}</div>}

        {/* Footer: progress dots + Skip / Back / Next */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
          {progressDots}

          <div className="flex items-center gap-1.5">
            {!isFinalStep && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => dismissGuide()}
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                Skip
              </Button>
            )}

            {canGoBack && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="guide-back"
                onClick={prevStep}
                className="h-7 gap-1 px-2 text-xs"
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
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <span>{nextButtonLabel}</span>
              {!step.nextLabel && !isFinalStep && <ArrowRight className="size-3" aria-hidden />}
            </Button>
          </div>
        </div>
      </section>
    </>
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
        "fixed inset-x-3 z-[1050] flex items-center gap-2 rounded-full border border-border bg-popover py-1.5 pr-1.5 pl-3.5 text-popover-foreground shadow-lg animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none",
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
        className="h-9 shrink-0 rounded-full px-4 text-[13px]"
      >
        Start
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="No thanks"
        data-testid="guide-offer-dismiss"
        onClick={onDecline}
        className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </Button>
    </section>
  );
}
