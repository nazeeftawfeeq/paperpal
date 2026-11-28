/**
 * Small accessibility helpers shared across the viewer (specs/viewer.md Phase 8):
 * - reduced-motion checks for stage and DOM scroll behaviour;
 * - WAI-ARIA arrow-key navigation inside custom `role="radiogroup"` toolbars (colour swatches,
 *   stroke widths, modes, markup styles, comment status filters).
 */
import type { KeyboardEvent } from "react";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function stageScrollBehavior(): "instant" | "smooth" {
  return prefersReducedMotion() ? "instant" : "smooth";
}

export function domScrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

/**
 * Arrow / Home / End navigation for custom `role="radiogroup"` containers whose children are
 * `<button role="radio">`. Moves focus and activates the newly focused radio button, wrapping
 * cleanly at both ends.
 */
export function handleRadioGroupKeyDown(e: KeyboardEvent<HTMLElement>): void {
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
  if (radios.length < 2) return;
  const active = document.activeElement as HTMLButtonElement | null;
  const current = active ? radios.indexOf(active) : radios.findIndex((r) => r.getAttribute("aria-checked") === "true");
  if (current === -1) return;

  let next = current;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (current + 1) % radios.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (current - 1 + radios.length) % radios.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = radios.length - 1;

  if (next === current) return;
  e.preventDefault();
  radios[next].focus();
  radios[next].click();
}
