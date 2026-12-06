import { useEffect, useState } from "react";
import type { GuidePlacement } from "./types";

export interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface SafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CardPositionResult {
  mode: "phone-dock" | "anchored" | "floating-corner";
  top: number;
  left: number;
  /** Phone dock only: the screen edge the card docks to, away from the spotlighted target. */
  edge?: "top" | "bottom";
  /** Anchored desktop/tablet cards: which side of the target the card sits on (drives pointer caret). */
  side?: "top" | "bottom" | "left" | "right";
  /** Pixel offset along the card edge pointing toward the target center. */
  caretOffset?: number;
}

const GAP = 14;
const PHONE_BREAKPOINT = 768;

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function rectsOverlap(
  a: { top: number; left: number; width: number; height: number },
  b: TargetRect,
  pad = 6,
): boolean {
  return !(
    a.left + a.width + pad <= b.left ||
    a.left - pad >= b.right ||
    a.top + a.height + pad <= b.top ||
    a.top - pad >= b.bottom
  );
}

/**
 * Pure, deterministic viewport-clamped positioning for the Guide companion card.
 * Anchors right beside the spotlighted target while guaranteeing:
 * - Never clips outside the viewport
 * - Never overlaps the top bar (`safeArea.top`)
 * - Never covers `avoidRect` (e.g. centered semantic search results below the search bar)
 * - Aligns near the top of tall side panels (AI / Notes) so internal height changes never nudge it.
 */
export function computeCardPosition(params: {
  targetRect: TargetRect | null;
  avoidRect?: TargetRect | null;
  fallbackCorner?: "bottom-left" | "bottom-right";
  cardWidth: number;
  cardHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  preferredPlacement: GuidePlacement;
  safeArea: SafeArea;
}): CardPositionResult {
  const {
    targetRect,
    avoidRect = null,
    fallbackCorner = "bottom-right",
    cardWidth,
    cardHeight,
    viewportWidth,
    viewportHeight,
    preferredPlacement,
    safeArea,
  } = params;

  if (viewportWidth < PHONE_BREAKPOINT) {
    // Dock at whichever edge leaves more unobstructed space around the spotlighted target
    // (bottom by default; switches to top under the header for lower controls like the tool pill).
    let dockTop = false;
    if (targetRect) {
      const spaceBelow = viewportHeight - safeArea.bottom - targetRect.bottom;
      const spaceAbove = targetRect.top - safeArea.top;
      dockTop = spaceAbove > spaceBelow && spaceBelow < cardHeight;
    }
    return {
      mode: "phone-dock",
      top: dockTop ? safeArea.top : 0,
      left: 0,
      edge: dockTop ? "top" : "bottom",
    };
  }

  const minLeft = safeArea.left;
  const maxLeft = Math.max(minLeft, viewportWidth - safeArea.right - cardWidth);
  const minTop = safeArea.top;
  const maxTop = Math.max(minTop, viewportHeight - safeArea.bottom - cardHeight);

  const cornerTop = maxTop;
  const cornerLeft = fallbackCorner === "bottom-left" ? minLeft : maxLeft;

  // No target or target fills most of the viewport: rest calmly in the fallback corner.
  if (
    !targetRect ||
    (targetRect.width > viewportWidth * 0.78 && targetRect.height > viewportHeight * 0.65)
  ) {
    return { mode: "floating-corner", top: cornerTop, left: cornerLeft };
  }

  const centerX = targetRect.left + targetRect.width / 2 - cardWidth / 2;
  // For tall side panels (like AI/Notes/Sidebar), anchor cleanly near their upper edge
  // instead of vertical center so dynamic content height inside the panel never shifts the card.
  const isTallTarget = targetRect.height > cardHeight + 100;
  const sideY = isTallTarget
    ? targetRect.top + 20
    : targetRect.top + targetRect.height / 2 - cardHeight / 2;

  const isClear = (box: { top: number; left: number; width: number; height: number }) => {
    if (rectsOverlap(box, targetRect)) return false;
    if (avoidRect && rectsOverlap(box, avoidRect)) return false;
    return true;
  };

  const candidateFor = (side: Exclude<GuidePlacement, "auto">) => {
    switch (side) {
      case "bottom":
        return {
          top: clamp(targetRect.bottom + GAP, minTop, maxTop),
          left: clamp(centerX, minLeft, maxLeft),
          fitsNaturally: targetRect.bottom + GAP + cardHeight <= viewportHeight - safeArea.bottom,
        };
      case "top":
        return {
          top: clamp(targetRect.top - GAP - cardHeight, minTop, maxTop),
          left: clamp(centerX, minLeft, maxLeft),
          fitsNaturally: targetRect.top - GAP - cardHeight >= minTop,
        };
      case "left":
        return {
          top: clamp(sideY, minTop, maxTop),
          left: clamp(targetRect.left - GAP - cardWidth, minLeft, maxLeft),
          fitsNaturally: targetRect.left - GAP - cardWidth >= minLeft,
        };
      case "right":
        return {
          top: clamp(sideY, minTop, maxTop),
          left: clamp(targetRect.right + GAP, minLeft, maxLeft),
          fitsNaturally: targetRect.right + GAP + cardWidth <= viewportWidth - safeArea.right,
        };
    }
  };

  const order: Exclude<GuidePlacement, "auto">[] =
    preferredPlacement === "auto"
      ? ["bottom", "right", "left", "top"]
      : preferredPlacement === "bottom"
        ? ["bottom", "right", "left", "top"]
        : preferredPlacement === "top"
          ? ["top", "bottom", "left", "right"]
          : preferredPlacement === "left"
            ? ["left", "right", "bottom", "top"]
            : ["right", "left", "bottom", "top"];

  const anchoredResult = (
    side: Exclude<GuidePlacement, "auto">,
    top: number,
    left: number,
  ): CardPositionResult => {
    const caretPad = 24;
    if (side === "bottom" || side === "top") {
      const targetCenterX = targetRect.left + targetRect.width / 2;
      const aligned = targetCenterX >= left - 8 && targetCenterX <= left + cardWidth + 8;
      return aligned
        ? {
            mode: "anchored",
            top,
            left,
            side,
            caretOffset: clamp(Math.round(targetCenterX - left), caretPad, Math.max(caretPad, cardWidth - caretPad)),
          }
        : { mode: "anchored", top, left };
    }
    const targetAnchorY = isTallTarget
      ? Math.min(targetRect.bottom - 36, Math.max(targetRect.top + 48, top + 40))
      : targetRect.top + targetRect.height / 2;
    const aligned = targetAnchorY >= top - 8 && targetAnchorY <= top + cardHeight + 8;
    return aligned
      ? {
          mode: "anchored",
          top,
          left,
          side,
          caretOffset: clamp(Math.round(targetAnchorY - top), caretPad, Math.max(caretPad, cardHeight - caretPad)),
        }
      : { mode: "anchored", top, left };
  };

  // Pass 1: natural fit that clears both target and avoidRect.
  for (const side of order) {
    const c = candidateFor(side);
    if (c.fitsNaturally && isClear({ top: c.top, left: c.left, width: cardWidth, height: cardHeight })) {
      return anchoredResult(side, c.top, c.left);
    }
  }

  // Pass 2: if avoidRect (e.g. centered semantic results) is active, try tucking neatly
  // to the right or left of avoidRect near the top (right beside the search bar / results).
  if (avoidRect) {
    const rightOfAvoid = {
      top: clamp(Math.max(targetRect.bottom + GAP, avoidRect.top), minTop, maxTop),
      left: avoidRect.right + GAP,
      width: cardWidth,
      height: cardHeight,
    };
    if (rightOfAvoid.left + cardWidth <= viewportWidth - safeArea.right && isClear(rightOfAvoid)) {
      return { mode: "anchored", top: rightOfAvoid.top, left: rightOfAvoid.left };
    }
    const leftOfAvoid = {
      top: clamp(Math.max(targetRect.bottom + GAP, avoidRect.top), minTop, maxTop),
      left: avoidRect.left - GAP - cardWidth,
      width: cardWidth,
      height: cardHeight,
    };
    if (leftOfAvoid.left >= minLeft && isClear(leftOfAvoid)) {
      return { mode: "anchored", top: leftOfAvoid.top, left: leftOfAvoid.left };
    }
    // Tighter screen where semantic results fill width: drop calmly to bottom-right corner
    // so the header & top match stay 100% visible.
    return { mode: "floating-corner", top: cornerTop, left: maxLeft };
  }

  // Pass 3: any clamped placement that clears the target.
  for (const side of order) {
    const c = candidateFor(side);
    if (isClear({ top: c.top, left: c.left, width: cardWidth, height: cardHeight })) {
      return anchoredResult(side, c.top, c.left);
    }
  }

  // Pass 4: calm corner opposite the target.
  const targetOnRight = targetRect.left + targetRect.width / 2 > viewportWidth / 2;
  return {
    mode: "floating-corner",
    top: cornerTop,
    left: targetOnRight ? minLeft : maxLeft,
  };
}

function toTargetRect(el: Element): TargetRect | null {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  if (
    r.bottom <= 0 ||
    r.right <= 0 ||
    r.top >= window.innerHeight ||
    r.left >= window.innerWidth
  ) {
    return null;
  }
  return {
    top: Math.round(r.top),
    left: Math.round(r.left),
    width: Math.round(r.width),
    height: Math.round(r.height),
    right: Math.round(r.right),
    bottom: Math.round(r.bottom),
  };
}

function resolveTarget(
  targetKeys: readonly string[],
  allowFallback: boolean,
): { key: string; el: Element; rect: TargetRect } | null {
  const limit = allowFallback ? targetKeys.length : Math.min(1, targetKeys.length);
  for (let i = 0; i < limit; i++) {
    const key = targetKeys[i];
    const nodes = document.querySelectorAll(`[data-guide="${key}"]`);
    for (const el of nodes) {
      const rect = toTargetRect(el);
      if (rect) return { key, el, rect };
    }
  }
  return null;
}

function measureAvoidRect(avoidKey: string | null): TargetRect | null {
  if (!avoidKey) return null;
  const el = document.querySelector(`[data-guide="${avoidKey}"]`);
  return el ? toTargetRect(el) : null;
}

function measureHeaderBottom(): number {
  const header = document.querySelector<HTMLElement>("header");
  const r = header?.getBoundingClientRect();
  if (!r || r.height <= 0 || r.bottom <= 0) return 52;
  return Math.round(r.bottom);
}

function rectsAlmostEqual(a: TargetRect | null, b: TargetRect | null, eps = 3): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) <= eps &&
    Math.abs(a.left - b.left) <= eps &&
    Math.abs(a.width - b.width) <= eps &&
    Math.abs(a.height - b.height) <= eps
  );
}

export interface ResolvedGuideTarget {
  key: string | null;
  rect: TargetRect | null;
  avoidRect: TargetRect | null;
  /** True while briefly waiting for an auto-opening panel to mount so we never flash at a fallback spot. */
  waitingForPrimary: boolean;
  headerBottom: number;
  viewport: { width: number; height: number };
}

/**
 * Resolves the highest-priority visible `[data-guide="..."]` target and keeps its rect synced
 * via `ResizeObserver` + discrete window resize ONLY (zero scroll listeners, zero rAF loops).
 * When `deferFallback` is true (e.g. Viewer `autoPanel` beats), waits up to 360 ms for the primary
 * panel to mount before falling back — eliminating load-time jumping.
 */
export function useGuideTarget(
  targetKeys: readonly string[],
  stepKey: string,
  options?: { deferFallback?: boolean; avoidKey?: string | null },
): ResolvedGuideTarget {
  const targetSignature = targetKeys.join(",");
  const deferFallback = Boolean(options?.deferFallback);
  const avoidKey = options?.avoidKey ?? null;

  const [state, setState] = useState<ResolvedGuideTarget>(() => ({
    key: null,
    rect: null,
    avoidRect: typeof document !== "undefined" ? measureAvoidRect(avoidKey) : null,
    waitingForPrimary: deferFallback && targetKeys.length > 0,
    headerBottom: typeof document !== "undefined" ? measureHeaderBottom() : 52,
    viewport: {
      width: typeof window !== "undefined" ? window.innerWidth : 1280,
      height: typeof window !== "undefined" ? window.innerHeight : 800,
    },
  }));

  useEffect(() => {
    const keys = targetSignature ? targetSignature.split(",") : [];
    let observedEl: Element | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let allowFallback = !deferFallback || keys.length <= 1;
    let fallbackTimer: number | null = null;
    let settleTimer: number | null = null;
    let mutationStopTimer: number | null = null;
    let mutationDebounceTimer: number | null = null;

    const detachResize = () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
      observedEl = null;
    };

    const measure = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      const headerBottom = measureHeaderBottom();
      const avoidRect = measureAvoidRect(avoidKey);

      if (keys.length === 0) {
        detachResize();
        setState((prev) =>
          prev.key === null &&
          prev.rect === null &&
          !prev.waitingForPrimary &&
          rectsAlmostEqual(prev.avoidRect, avoidRect) &&
          prev.headerBottom === headerBottom &&
          prev.viewport.width === vp.width &&
          prev.viewport.height === vp.height
            ? prev
            : { key: null, rect: null, avoidRect, waitingForPrimary: false, headerBottom, viewport: vp },
        );
        return true;
      }

      const found = resolveTarget(keys, allowFallback);
      const stillWaiting = !found && !allowFallback;

      if (!found) {
        detachResize();
        setState((prev) =>
          prev.key === null &&
          prev.rect === null &&
          prev.waitingForPrimary === stillWaiting &&
          rectsAlmostEqual(prev.avoidRect, avoidRect) &&
          prev.headerBottom === headerBottom &&
          prev.viewport.width === vp.width &&
          prev.viewport.height === vp.height
            ? prev
            : {
                key: null,
                rect: null,
                avoidRect,
                waitingForPrimary: stillWaiting,
                headerBottom,
                viewport: vp,
              },
        );
        return false;
      }

      if (observedEl !== found.el) {
        detachResize();
        observedEl = found.el;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            const nextRect = observedEl ? toTargetRect(observedEl) : null;
            const nextAvoid = measureAvoidRect(avoidKey);
            setState((prev) => {
              if (
                rectsAlmostEqual(prev.rect, nextRect) &&
                rectsAlmostEqual(prev.avoidRect, nextAvoid)
              ) {
                return prev;
              }
              return {
                ...prev,
                rect: nextRect,
                avoidRect: nextAvoid,
                headerBottom: measureHeaderBottom(),
              };
            });
          });
          resizeObserver.observe(found.el);
        }
      }

      setState((prev) => {
        if (
          prev.key === found.key &&
          !prev.waitingForPrimary &&
          rectsAlmostEqual(prev.rect, found.rect) &&
          rectsAlmostEqual(prev.avoidRect, avoidRect) &&
          prev.headerBottom === headerBottom &&
          prev.viewport.width === vp.width &&
          prev.viewport.height === vp.height
        ) {
          return prev;
        }
        return {
          key: found.key,
          rect: found.rect,
          avoidRect,
          waitingForPrimary: false,
          headerBottom,
          viewport: vp,
        };
      });

      return found.key === keys[0] && (!avoidKey || avoidRect !== null);
    };

    const gotAll = measure();

    if (!allowFallback) {
      fallbackTimer = window.setTimeout(() => {
        allowFallback = true;
        measure();
      }, 360);
    }

    settleTimer = window.setTimeout(() => {
      measure();
    }, 220);

    if (!gotAll && (keys.length > 0 || avoidKey) && typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(() => {
        if (mutationDebounceTimer !== null) return;
        mutationDebounceTimer = window.setTimeout(() => {
          mutationDebounceTimer = null;
          if (measure()) {
            mutationObserver?.disconnect();
            mutationObserver = null;
          }
        }, 70);
      });
      mutationObserver.observe(document.body, { childList: true, subtree: true });
      mutationStopTimer = window.setTimeout(() => {
        mutationObserver?.disconnect();
        mutationObserver = null;
      }, 2200);
    }

    const onResize = () => measure();
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      detachResize();
      mutationObserver?.disconnect();
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (mutationStopTimer !== null) window.clearTimeout(mutationStopTimer);
      if (mutationDebounceTimer !== null) window.clearTimeout(mutationDebounceTimer);
    };
  }, [avoidKey, deferFallback, targetSignature, stepKey]);

  return state;
}
