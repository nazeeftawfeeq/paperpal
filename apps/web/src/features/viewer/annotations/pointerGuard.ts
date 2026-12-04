/**
 * Lightweight active-drag watchdog for mouse gestures (`InkTool`, `Eraser`).
 *
 * EmbedPDF's `createStageGestureController` listens on `window` for `pointerup` without calling
 * `setPointerCapture`. If a mouse drag leaves the browser window and releases outside (or window
 * focus blurs mid-drag), `pointerup` can be missed, leaving EmbedPDF stuck in `mode = "tool"`
 * until the next click's release.
 *
 * While a mouse drag is armed, this guard watches for `blur`, `visibilitychange` (hidden), or a
 * `pointermove` with `(buttons & 1) === 0` and dispatches one synthetic `pointerup` on `window`
 * with the tracked `pointerId` so EmbedPDF and the active tool both return cleanly to idle.
 * Zero move/blur listeners are attached at rest.
 */
export interface MouseDragGuard {
  arm: () => void;
  disarm: () => void;
  destroy: () => void;
}

export function createMouseDragGuard(): MouseDragGuard {
  let active = false;
  let recovering = false;
  let lastPointerId = 1;
  let lastX = 0;
  let lastY = 0;

  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    lastPointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
  };

  const synthUp = (pointerId: number, clientX: number, clientY: number) => {
    if (!active || recovering) return;
    recovering = true;
    disarm();
    try {
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          pointerId,
          pointerType: "mouse",
          clientX,
          clientY,
          button: 0,
          buttons: 0,
          bubbles: true,
        }),
      );
    } finally {
      recovering = false;
    }
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    lastPointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    if (typeof e.buttons === "number" && (e.buttons & 1) === 0) {
      synthUp(e.pointerId, e.clientX, e.clientY);
    }
  };

  const onBlur = () => synthUp(lastPointerId, lastX, lastY);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") synthUp(lastPointerId, lastX, lastY);
  };

  const disarm = () => {
    if (!active) return;
    active = false;
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibility);
  };

  const arm = () => {
    if (active) return;
    active = true;
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
  };

  window.addEventListener("pointerdown", onDown, { capture: true, passive: true });

  return {
    arm,
    disarm,
    destroy: () => {
      disarm();
      window.removeEventListener("pointerdown", onDown, true);
    },
  };
}
