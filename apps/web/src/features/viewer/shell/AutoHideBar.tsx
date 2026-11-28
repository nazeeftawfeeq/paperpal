/**
 * Auto-hides the top bar ONLY in Focus mode and on phones (< 768px) (specs/viewer.md Phase 7b):
 * - On desktop and tablet (>= 768px) outside focus mode, the top bar is static and `barHidden` is
 *   always `false` so reading never causes bar jitter or vertical panel jumps.
 * - On phones, scrolling down > 48 px hides the floating bar and scrolling up or returning near
 *   the top brings it back.
 * - In focus mode, the floating bar starts hidden and slides back when the mouse reaches the top
 *   edge, when scrolling up (touch), or while a menu/keyboard focus engages it.
 */
import { useEffect, useRef, useState } from "react";
import { useScrollMetrics } from "@embedpdf/react/stage";
import { useViewer } from "../store";
import { useViewport } from "./layout";

/** How far a scroll must go, one way, before the bar hides or comes back (screen px). */
const SCROLL_SLACK = 48;

/** The mouse is within `px` of the window's top or bottom edge (touch and pens don't count). */
// eslint-disable-next-line react-refresh/only-export-components
export function usePointerNearEdge(edge: "top" | "bottom", px: number) {
  const [near, setNear] = useState(false);
  useEffect(() => {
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
  }, [edge, px]);
  return near;
}

/**
 * The bar has the keyboard focus (a click leaves focus on a button, which mustn't pin the bar),
 * or one of its menus or popovers is open (a trigger with aria-expanded, or `data-pinned` on
 * the anchor of a popover that opens by itself, such as the export list).
 */
function useBarEngaged() {
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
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
    return () => {
      observer.disconnect();
      bar.removeEventListener("focusin", check);
      bar.removeEventListener("focusout", later);
    };
  }, []);
  return engaged;
}

export function AutoHideBar() {
  const { focusMode, setBarHidden } = useViewer();
  const { isPhone } = useViewport();
  const autoHide = focusMode || isPhone;
  const { scrollTop, scrollHeight } = useScrollMetrics();
  const nearTop = usePointerNearEdge("top", 64);
  const engaged = useBarEngaged();
  const [scrolledAway, setScrolledAway] = useState(false);
  const last = useRef({ top: scrollTop, height: scrollHeight, run: 0 });

  useEffect(() => {
    if (!autoHide) {
      last.current = { top: scrollTop, height: scrollHeight, run: 0 };
      return;
    }
    const prev = last.current;
    // A zoom, a rotation or a resize moves scrollTop without the reader scrolling.
    if (prev.height !== scrollHeight) {
      last.current = { top: scrollTop, height: scrollHeight, run: 0 };
      return;
    }
    const delta = scrollTop - prev.top;
    if (delta === 0) return;
    // How far the scroll has gone in its current direction.
    const run = Math.sign(delta) === Math.sign(prev.run) ? prev.run + delta : delta;
    if (scrollTop < 16 && !focusMode) setScrolledAway(false);
    else if (run > SCROLL_SLACK) setScrolledAway(true);
    else if (run < -SCROLL_SLACK) setScrolledAway(false);
    last.current = { top: scrollTop, height: scrollHeight, run };
  }, [autoHide, scrollTop, scrollHeight, focusMode]);

  // Focus mode starts with the bar away; leaving focus mode or returning to desktop resets it.
  useEffect(() => {
    setScrolledAway(focusMode);
  }, [focusMode, isPhone]);

  const hidden = autoHide && scrolledAway && !nearTop && !engaged;
  useEffect(() => setBarHidden(hidden), [hidden, setBarHidden]);
  useEffect(() => () => setBarHidden(false), [setBarHidden]);
  return null;
}
