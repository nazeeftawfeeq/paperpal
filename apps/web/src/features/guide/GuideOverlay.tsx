import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronUp,
  Compass,
  ExternalLink,
  LogIn,
  Minus,
  Puzzle,
  Search,
  Sparkles,
  SunMedium,
  X,
} from "lucide-react";

import { Button } from "../../components/ui/button";
import { logout as apiLogout } from "../../lib/api";
import { EXTENSION_RELEASES_URL } from "../../lib/links";
import { cn } from "../../lib/utils";
import { isTypingTarget } from "../viewer/commands/keys";
import { getGuideActions, subscribeGuideEvents, useGuide } from "./GuideContext";
import { resolveTrackSteps, type GuideStepAction } from "./tracks";
import { DEMO_VIEWER_START_STEP, TRACK_STEP_COUNTS } from "./types";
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
  } = useGuide();
  const location = useLocation();
  const navigate = useNavigate();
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

  const cardRef = useRef<HTMLElement | null>(null);
  const [cardSize, setCardSize] = useState({
    width: CARD_FALLBACK_WIDTH,
    height: CARD_FALLBACK_HEIGHT,
  });

  const avoidKey =
    !onViewer && runtime.librarySemanticShowing ? "semantic-results" : null;
  const workspaceReady = onViewer ? runtime.viewerReady : runtime.libraryLoaded;
  const stepKey = `${activeTrack ?? "none"}:${step?.id ?? "none"}:${stepIndex}:${workspaceReady ? "ready" : "loading"}:${avoidKey ?? ""}`;
  const target = useGuideTarget(step?.targets ?? [], stepKey, {
    deferFallback: Boolean(step?.autoPanel),
    avoidKey,
  });
  const isPhone = target.viewport.width < 768;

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
  }, [step?.id, stepIndex]);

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
        case "open-extension-download": {
          // Rendered as a real link (see below); kept here so every action id is handled.
          window.open(EXTENSION_RELEASES_URL, "_blank", "noopener,noreferrer");
          break;
        }
        case "open-connect-extension": {
          completeGuide();
          navigate("/connect-extension");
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
    [completeGuide, navigate, sepiaPreviewedFrom],
  );

  if (!overlayVisible || !activeTrack || !step) return null;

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
      case "open-extension-download":
      case "open-connect-extension":
        return <Puzzle className="size-3.5" aria-hidden />;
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

  return (
    <>
      {/* Non-blocking soft spotlight ring — fades cleanly in place (zero diagonal morphing, zero scroll listeners) */}
      {target.rect && (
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
      )}

      {/* Editorial Companion Card */}
      <section
        ref={cardRef}
        role="region"
        aria-label="Interactive guide"
        data-testid="guide-card"
        data-guide-track={activeTrack}
        data-guide-step={step.id}
        className={cn(
          "fixed z-[1050] rounded-xl border border-border bg-popover text-popover-foreground shadow-xl animate-in fade-in-0 duration-150 motion-reduce:animate-none",
          position.mode === "phone-dock"
            ? "inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[48dvh] overflow-y-auto p-3.5"
            : "w-[344px] max-w-[calc(100vw-2rem)] p-4",
        )}
        style={
          position.mode === "phone-dock"
            ? undefined
            : {
                top: position.top,
                left: position.left,
              }
        }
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

        {/* Reactive celebration badge */}
        {celebration && (
          <div
            role="status"
            data-testid="guide-celebration"
            className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
          >
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
            <span>{celebration}</span>
          </div>
        )}

        {/* Optional 1-click interactive chip */}
        {effectiveAction && actionLabel && (
          <div className="mt-3">
            {effectiveAction.id === "open-extension-download" ? (
              // A real link (middle-click, copy address, no popup blocker) that keeps the tour open here.
              <Button
                asChild
                variant="secondary"
                size="sm"
                className={ACTION_CHIP_CLASS}
              >
                <a
                  href={EXTENSION_RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`guide-action-${effectiveAction.id}`}
                >
                  {actionIcon(effectiveAction.id)}
                  <span>{actionLabel}</span>
                  <ExternalLink className="size-3 opacity-70" aria-hidden />
                  <span className="sr-only"> (opens GitHub Releases in a new tab)</span>
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid={`guide-action-${effectiveAction.id}`}
                onClick={() => void handleAction(effectiveAction)}
                className={ACTION_CHIP_CLASS}
              >
                {actionIcon(effectiveAction.id)}
                <span>{actionLabel}</span>
                {effectiveAction.id === "open-connect-extension" && (
                  <ArrowRight className="size-3 opacity-70" aria-hidden />
                )}
              </Button>
            )}
          </div>
        )}

        {/* Optional secondary CTA on closing beat */}
        {step.secondaryAction && (
          <div className="mt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={signingOut}
              data-testid={`guide-action-${step.secondaryAction.id}`}
              onClick={() => void handleAction(step.secondaryAction!)}
              className="h-8 w-full justify-center gap-1.5 text-xs"
            >
              {actionIcon(step.secondaryAction.id)}
              <span>{signingOut ? "Signing out…" : step.secondaryAction.label}</span>
            </Button>
          </div>
        )}

        {/* Footer: progress dots + Skip / Back / Next */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
          {/* Progress dots for the current chapter */}
          <div
            className="flex items-center gap-1.5"
            aria-label={`Step ${stepIndex - chapterSteps.start + 1} of ${chapterSteps.count}`}
          >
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
                    current
                      ? "w-4 bg-primary"
                      : completed
                        ? "w-1.5 bg-primary/45"
                        : "w-1.5 bg-muted-foreground/30",
                  )}
                />
              );
            })}
          </div>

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
              <span>{step.nextLabel ?? (isFinalStep ? "Done" : "Next")}</span>
              {!step.nextLabel && !isFinalStep && <ArrowRight className="size-3" aria-hidden />}
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
