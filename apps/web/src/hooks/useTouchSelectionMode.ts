/**
 * Smart touch-vs-mouse selection modality detection (specs/touch-selection.md D2).
 *
 * Baseline comes from `(pointer: coarse)` (true on phones and touch tablets), refined live by a
 * passive capture `pointerdown` listener so hybrid hardware adapts immediately:
 * - Phones & touch tablets: touch mode on load and on every touch gesture.
 * - iPad with trackpad/mouse: switches to desktop floating menu on mouse drag, and right back to
 *   handles + docked bar on finger touch.
 * - Touchscreen laptops: starts in desktop mode, switches to touch mode on touch, and back on mouse.
 * - Stylus (`pen`): preserves the device's baseline (keeps touch handles on coarse tablets).
 */
import { useEffect, useState, type RefObject } from "react";

export type PointerModality = "touch" | "mouse" | "pen" | null;

export const COARSE_POINTER_QUERY = "(pointer: coarse)";

export function normalizePointerType(pointerType: string | null | undefined): PointerModality {
  if (pointerType === "touch" || pointerType === "mouse" || pointerType === "pen") {
    return pointerType;
  }
  return null;
}

/** Pure modality resolver: touch always wins; mouse always opts out; pen/initial follow coarse-pointer baseline. */
export function resolveTouchSelectionMode(isCoarsePointer: boolean, lastPointerType: PointerModality): boolean {
  return lastPointerType === "touch" || (lastPointerType !== "mouse" && isCoarsePointer);
}

function readCoarsePointer(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(COARSE_POINTER_QUERY).matches
    : false;
}

export function useTouchSelectionMode(rootRef?: RefObject<HTMLElement | null>): boolean {
  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(readCoarsePointer);
  const [lastPointerType, setLastPointerType] = useState<PointerModality>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(COARSE_POINTER_QUERY);
    const update = () => setIsCoarsePointer(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const target: EventTarget = rootRef?.current ?? document;
    const onPointerDown = (event: Event) => {
      const next = normalizePointerType((event as PointerEvent).pointerType);
      if (next) {
        setLastPointerType((prev) => (prev === next ? prev : next));
      }
    };
    target.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    return () => target.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [rootRef]);

  return resolveTouchSelectionMode(isCoarsePointer, lastPointerType);
}
