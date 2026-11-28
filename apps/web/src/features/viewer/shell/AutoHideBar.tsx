/**
 * Auto-hides the top bar ONLY in Focus mode and on phones (< 768px) (specs/viewer.md Phase 7b, 8):
 * - On desktop and tablet (>= 768px) outside focus mode, the top bar is static and `barHidden` is
 *   always `false` so reading never causes bar jitter or vertical panel jumps.
 * - On phones, scrolling down > 48 px hides the floating bar and scrolling up or returning near
 *   the top brings it back.
 * - In focus mode, the floating bar starts hidden and slides back when the mouse reaches the top
 *   edge, when scrolling up (touch), or while a menu/keyboard focus engages it.
 *
 * Uses a ref-backed stage camera listener (`useStageEvent(onCameraChanged)`) instead of per-pixel
 * `useScrollMetrics()` state so scrolling triggers zero React re-renders until `hidden` flips.
 */
import { useEffect, useRef, useState } from "react";
import { useStage, useStageEvent, type ScrollMetrics, type StageCapability } from "@embedpdf/react/stage";
import { useViewer } from "../store";
import { useViewport } from "./layout";

/** How far a scroll must go, one way, before the bar hides or comes back (screen px). */
const SCROLL_SLACK = 48;

type HostStage = StageCapability & { getScrollMetrics?: () => ScrollMetrics };

function readScrollMetrics(stage: StageCapability): { scrollTop: number; scrollHeight: number } {
  const host = stage as HostStage;
  if (typeof host.getScrollMetrics === "function") {
    const m = host.getScrollMetrics();
    return { scrollTop: m.scrollTop, scrollHeight: m.scrollHeight };
  }
  const cam = stage.getCamera();
  return { scrollTop: Math.max(0, cam.y * cam.zoom), scrollHeight: Math.round(cam.zoom * 10000) };
}

/** The mouse is within `px` of the window's top or bottom edge (touch and pens don't count). */
// eslint-disable-next-line react-refresh/only-export-components
export function usePointerNearEdge(edge: "top" | "bottom", px: number, enabled = true) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setNear(false);
      return;
    }
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setNear(edge === "top" ? e.clientY <= px : e.clientY >= window.innerHeight - px));
    };
    const onLeave = () => setNear(false);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [edge, px, enabled]);
  return near;
}

/**
 * The bar has the keyboard focus (a click leaves focus on a button, which mustn't pin the bar),
 * or one of its menus or popovers is open (a trigger with aria-expanded, or `data-pinned` on
 * the anchor of a popover that opens by itself, such as the export list).
 */
function useBarEngaged(enabled: boolean) {
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setEngaged(false);
      return;
    }
    const bar = document.querySelector<HTMLElement>("[data-topbar]");
    if (!bar) return;
    const check = () => {
      const focused = document.activeElement;
      const keyboard = !!focused && bar.contains(focused) && focused.matches(":focus-visible");
      setEngaged(keyboard || !!bar.querySelector('[aria-expanded="true"], [data-pinned]'));
    };
    const later = () => requestAnimationFrame(check);
    const observer = new MutationObserver(check);
    observer.observe(bar, { subtree: true, attributes: true, attributeFilter: ["aria-expanded", "data-pinned"] });
    bar.addEventListener("focusin", check);
    bar.addEventListener("focusout", later);
    check();
    return () => {
      observer.disconnect();
      bar.removeEventListener("focusin", check);
      bar.removeEventListener("focusout", later);
    };
  }, [enabled]);
  return engaged;
}

export function AutoHideBar() {
  const { focusMode, setBarHidden } = useViewer();
  const { isPhone } = useViewport();
  const stage = useStage();
  const autoHide = focusMode || isPhone;
  // Mouse top-edge reveal only applies on non-phone focus mode (phones don't hover).
  const nearTop = usePointerNearEdge("top", 64, focusMode && !isPhone);
  const engaged = useBarEngaged(autoHide);
  const [scrolledAway, setScrolledAway] = useState(false);

  const stateRef = useRef({ autoHide, focusMode, scrolledAway });
  stateRef.current = { autoHide, focusMode, scrolledAway };
  const last = useRef({ top: 0, height: 0, run: 0, ready: false });

  useStageEvent(
    (s) => s.onCameraChanged,
    () => {
      const { autoHide: active, focusMode: inFocus, scrolledAway: currentlyAway } = stateRef.current;
      if (!active) return;
      const { scrollTop, scrollHeight } = readScrollMetrics(stage);
      const prev = last.current;
      // First sample or zoom/rotation/resize changes scrollHeight without the reader scrolling.
      if (!prev.ready || prev.height !== scrollHeight) {
        last.current = { top: scrollTop, height: scrollHeight, run: 0, ready: true };
        return;
      }
      const delta = scrollTop - prev.top;
      if (delta === 0) return;
      const run = Math.sign(delta) === Math.sign(prev.run) ? prev.run + delta : delta;
      let next = currentlyAway;
      if (scrollTop < 16 && !inFocus) next = false;
      else if (run > SCROLL_SLACK) next = true;
      else if (run < -SCROLL_SLACK) next = false;
      last.current = { top: scrollTop, height: scrollHeight, run, ready: true };
      if (next !== currentlyAway) {
        stateRef.current.scrolledAway = next;
        setScrolledAway(next);
      }
    },
  );

  // Focus mode starts with the bar away; leaving focus mode or switching viewport tier resets tracking.
  useEffect(() => {
    const { scrollTop, scrollHeight } = readScrollMetrics(stage);
    last.current = { top: scrollTop, height: scrollHeight, run: 0, ready: true };
    stateRef.current.scrolledAway = focusMode;
    setScrolledAway(focusMode);
  }, [focusMode, isPhone, stage]);

  const hidden = autoHide && scrolledAway && !nearTop && !engaged;
  useEffect(() => setBarHidden(hidden), [hidden, setBarHidden]);
  useEffect(() => () => setBarHidden(false), [setBarHidden]);
  return null;
}
