/**
 * Unified annotation tooltip system
 * Creates consistent tooltips for badges, notes, and drawings
 * while maintaining their unique behaviors (timing, positioning)
 */

import type { RefObject, MutableRefObject } from "react";

export interface TooltipConfig {
  content: string; // e.g., "Sarah Kim • 2h ago"
  delay?: number; // Delay before showing (ms). Default: 0 (instant)
  positioning: "static" | "dynamic"; // Static: CSS positioning, Dynamic: viewport-aware
  selectedToolRef?: RefObject<string | null> | MutableRefObject<string | null>; // To check if eraser is active
  hoveringOverlayRef?: MutableRefObject<boolean>; // To prevent re-renders
}

/**
 * Creates a tooltip element for static positioning (badges/notes)
 * Uses CSS ::before pseudo-element for the tooltip
 */
export function createStaticTooltip(
  element: HTMLElement,
  config: TooltipConfig
): void {
  // Set data attribute for CSS ::before to display
  element.setAttribute("data-tooltip", config.content);

  // Add hover listeners if refs provided
  if (config.selectedToolRef && config.hoveringOverlayRef) {
    const onEnter = () => {
      if (config.selectedToolRef!.current !== "eraser") {
        config.hoveringOverlayRef!.current = true;
      }
    };
    const onLeave = () => {
      if (config.selectedToolRef!.current !== "eraser") {
        config.hoveringOverlayRef!.current = false;
      }
    };
    element.addEventListener("mouseenter", onEnter);
    element.addEventListener("mouseleave", onLeave);
  }
}

/**
 * Creates a tooltip element for dynamic positioning (drawings)
 * Uses an actual HTML div that follows the drawing stroke
 */
export function createDynamicTooltip(
  pageContainer: HTMLElement,
  config: TooltipConfig & {
    positionCalculator: () => { left: number; top: number };
    hitElement: HTMLElement | SVGElement; // Element to attach hover listeners to
    svg: SVGSVGElement; // For observers
    viewerEl: HTMLElement | null; // Viewport element for observers
  }
): HTMLDivElement {
  const tip = document.createElement("div");
  tip.className = "drawing-mini-tip";
  tip.textContent = config.content;
  pageContainer.appendChild(tip);

  // Position the tooltip
  const positionTip = () => {
    if (!tip.isConnected) return;
    const pos = config.positionCalculator();
    tip.style.left = `${pos.left}px`;
    tip.style.top = `${pos.top}px`;
  };

  // Show/hide with delay
  let showTimer: number | null = null;
  const showTip = () => {
    if (
      config.selectedToolRef &&
      config.selectedToolRef.current === "eraser"
    )
      return;
    positionTip();
    const delay = config.delay || 0;
    showTimer = window.setTimeout(() => (tip.style.opacity = "1"), delay);
  };
  const hideTip = () => {
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
    tip.style.opacity = "0";
  };

  // Hover listeners
  const onEnter = () => {
    if (
      config.selectedToolRef &&
      config.selectedToolRef.current !== "eraser"
    ) {
      config.hoveringOverlayRef!.current = true;
    }
    showTip();
  };
  const onLeave = () => {
    if (
      config.selectedToolRef &&
      config.selectedToolRef.current !== "eraser"
    ) {
      config.hoveringOverlayRef!.current = false;
    }
    hideTip();
  };

  config.hitElement.addEventListener("mouseenter", onEnter);
  config.hitElement.addEventListener("mouseleave", onLeave);

  // Clean up function to prevent memory leaks
  const cleanup = () => {
    config.hitElement.removeEventListener("mouseenter", onEnter);
    config.hitElement.removeEventListener("mouseleave", onLeave);
    if (showTimer) clearTimeout(showTimer);
  };

  // Set up observers for responsive positioning - with virtualization
  if (config.viewerEl) {
    let io: IntersectionObserver | null = null;
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;

    // Use IntersectionObserver to detect when annotation is visible
    io = new IntersectionObserver((entries) => {
      const isVisible = entries.some(e => e.isIntersecting);

      if (isVisible) {
        positionTip();
        // Create resize observer only when visible
        if (!ro) {
          ro = new ResizeObserver(() => positionTip());
          ro.observe(config.viewerEl!);
        }
      } else {
        // Disconnect resize observer when not visible
        if (ro) {
          ro.disconnect();
          ro = null;
        }
      }
    }, {
      root: config.viewerEl,
      threshold: [0, 0.1], // Trigger when at least 10% visible
      rootMargin: "100px" // Start observing slightly before entering viewport
    });
    io.observe(config.svg);

    // Mutation observer to clean up when removed
    mo = new MutationObserver(() => {
      if (!config.svg.isConnected || !tip.isConnected) {
        // ✅ FIX: Clean up ALL resources when removed
        cleanup();
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        if (mo) mo.disconnect();
        if (tip.isConnected) tip.remove();
        io = null;
        ro = null;
        mo = null;
      }
    });
    mo.observe(pageContainer, { childList: true, subtree: true });
  } else {
    // ✅ FIX: If no viewer element, still need cleanup tracking
    const checkRemoved = setInterval(() => {
      if (!config.hitElement.isConnected || !tip.isConnected) {
        cleanup();
        if (tip.isConnected) tip.remove();
        clearInterval(checkRemoved);
      }
    }, 1000);
  }

  return tip;
}

/**
 * Gets standard tooltip CSS styles
 * Ensures all tooltips have identical appearance
 */
export function getTooltipStyles(): string {
  return `
    /* Unified tooltip styling for badges and note buttons */
    .annotation-badge::before,
    .pdf-note-btn::before {
      content: attr(data-tooltip);
      position: absolute;
      bottom: calc(100% + 4px);
      left: 50%;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.9);
      color: #fff;
      padding: 4px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.15s ease 0.2s;
      z-index: 10000;
    }
    .annotation-badge:hover::before,
    .pdf-note-btn:hover::before {
      opacity: 1;
    }

    /* Dynamic HTML tooltip for drawings */
    .drawing-mini-tip {
      position: absolute;
      background: rgba(0, 0, 0, 0.9);
      color: #fff;
      padding: 4px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
      pointer-events: none;
      z-index: 10000;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
  `;
}
