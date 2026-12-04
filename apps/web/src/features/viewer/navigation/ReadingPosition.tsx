/**
 * Reopen a document where the user left it (`documents/<id>/reading-state/`): the page, the
 * spot on it, the zoom and the view rotation. It's restored once the pages are laid out, unless
 * the user already scrolled, zoomed or pressed a key, and saved a second after the view stops
 * moving, when the tab is hidden, and when the viewer closes.
 */
import { useCallback, useEffect, useRef } from "react";
import { useStage, useStageEvent, useStageState } from "@embedpdf/react/stage";

import { saveReadingState, saveReadingStateOnExit, type ReadingState, type ZoomModeName } from "../../../lib/api";
import { beginOptimisticDocPatch, patchCachedLibraryDocument } from "../../library/libraryCache";
import { useViewer } from "../store";
import { clampNumber as clamp, resolveInitialViewpoint } from "./viewerRoute";

const SAVE_AFTER_MS = 1000;
const round = (v: number, places = 4) => Math.round(v * 10 ** places) / 10 ** places;
const same = (a: ReadingState | null, b: ReadingState) =>
  !!a &&
  a.page_index === b.page_index &&
  a.zoom_mode === b.zoom_mode &&
  a.rotation === b.rotation &&
  Math.abs(a.zoom - b.zoom) < 1e-3 &&
  Math.abs(a.position_x - b.position_x) < 1e-3 &&
  Math.abs(a.position_y - b.position_y) < 1e-3;

export function ReadingPosition({
  saved,
  initialPageIndex,
  onInitialPageApplied,
}: {
  saved: Promise<ReadingState | null>;
  initialPageIndex?: number;
  onInitialPageApplied?: () => void;
}) {
  const stage = useStage();
  const { doc, me } = useViewer();
  const pageCount = useStageState((s) => s.pageCount);
  // Saving starts once the saved state has been applied (or there was none).
  const ready = useRef(false);
  const lastSaved = useRef<ReadingState | null>(null);
  const lastPatchedPage = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const userMoved = useRef(false);
  const saveLater = useRef<() => void>(() => undefined);
  const syncPageNow = useRef<() => void>(() => undefined);
  const onInitialPageAppliedRef = useRef(onInitialPageApplied);
  useEffect(() => {
    onInitialPageAppliedRef.current = onInitialPageApplied;
  }, [onInitialPageApplied]);

  const current = useCallback((): ReadingState => {
    const { anchor } = stage.getViewpoint();
    const mode = stage.getZoomMode();
    const zoomMode: ZoomModeName = mode === "automatic" || mode === "fit-width" || mode === "fit-page" ? mode : "custom";
    return {
      page_index: clamp(anchor.pageIndex, 0, Math.max(0, stage.getPageCount() - 1)),
      position_x: round(clamp(anchor.fractionX, 0, 1)),
      position_y: round(clamp(anchor.fractionY, 0, 1)),
      zoom: round(clamp(stage.getZoomLevel(), 0.05, 64)),
      zoom_mode: zoomMode,
      rotation: stage.getViewRotation(),
    };
  }, [stage]);

  // Until the saved state is applied, any scroll, zoom or key press of the user's wins over it.
  useEffect(() => {
    const moved = () => {
      if (!ready.current) userMoved.current = true;
    };
    const events = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, moved, { capture: true, passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, moved, { capture: true }));
  }, []);

  // Restore, once there are pages and the view has a size.
  useEffect(() => {
    if (pageCount === 0 || ready.current) return;
    let alive = true;
    let frame = 0;
    saved.then((state) => {
      const apply = (tries: number) => {
        if (!alive || ready.current) return;
        const { width, height } = stage.getViewportSize();
        if ((width === 0 || height === 0) && tries > 0) {
          frame = window.requestAnimationFrame(() => apply(tries - 1));
          return;
        }
        ready.current = true;
        // Development / E2E only: the e2e tests wait for this before moving the view themselves.
        if (import.meta.env.DEV || import.meta.env.VITE_E2E === "1") {
          (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored = true;
        }
        const target = resolveInitialViewpoint({
          saved: state,
          initialPageIndex,
          pageCount,
          isCompact: stage.matchesRule("compact"),
        });
        if (!target || userMoved.current) {
          if (initialPageIndex !== undefined) onInitialPageAppliedRef.current?.();
          // Nothing to restore, or the user got there first: keep where they are (moves made
          // before now weren't saved).
          if (userMoved.current) {
            syncPageNow.current();
            saveLater.current();
          }
          return;
        }
        // Restoring an already-saved spot shouldn't bump `last_read_at` in the cache unless
        // the user actually moves; a deep link (?page=N) does update the cache immediately.
        if (!target.fromDeepLink) lastPatchedPage.current = target.pageIndex;
        if (stage.getViewRotation() !== target.rotation) stage.setViewRotation(target.rotation);
        stage.goToPage(target.pageIndex, {
          behavior: "instant",
          viewpoint: {
            anchor: { pageIndex: target.pageIndex, fractionX: target.fractionX, fractionY: target.fractionY },
            zoom: target.zoom,
          },
        });
        if (target.fromDeepLink) {
          onInitialPageAppliedRef.current?.();
        } else {
          lastSaved.current = state;
        }
      };
      apply(120);
    });
    return () => {
      alive = false;
      window.cancelAnimationFrame(frame);
      if (import.meta.env.DEV || import.meta.env.VITE_E2E === "1") {
        delete (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored;
      }
    };
  }, [saved, stage, pageCount, initialPageIndex]);

  const syncCachedPage = useCallback(() => {
    const count = stage.getPageCount();
    if (count === 0) return;
    const pageIndex = clamp(stage.getViewpoint().anchor.pageIndex, 0, count - 1);
    if (lastPatchedPage.current === pageIndex) return;
    lastPatchedPage.current = pageIndex;
    patchCachedLibraryDocument(me.id, doc.id, {
      last_read_page: pageIndex + 1,
      last_read_at: new Date().toISOString(),
    });
  }, [doc.id, me.id, stage]);

  const save = useCallback(
    (onExit = false) => {
      window.clearTimeout(timer.current);
      if (!ready.current || stage.getPageCount() === 0) return;
      const state = current();
      if (same(lastSaved.current, state)) return;
      lastSaved.current = state;
      lastPatchedPage.current = state.page_index;
      const optimisticPatch = {
        last_read_page: state.page_index + 1,
        last_read_at: new Date().toISOString(),
      };
      if (onExit) {
        patchCachedLibraryDocument(me.id, doc.id, optimisticPatch);
        saveReadingStateOnExit(doc.id, state);
        return;
      }
      const overlay = beginOptimisticDocPatch(me.id, doc.id, optimisticPatch);
      saveReadingState(doc.id, state)
        .then((savedState) => {
          overlay.settle({
            last_read_page: savedState.page_index + 1,
            ...(savedState.updated_at ? { last_read_at: savedState.updated_at } : {}),
          });
        })
        .catch(() => {
          overlay.rollback();
          // Try again with the next change.
          lastSaved.current = null;
        });
    },
    [current, doc.id, me.id, stage],
  );
  const saveSoon = useCallback(() => {
    if (!ready.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(), SAVE_AFTER_MS);
  }, [save]);

  const onCameraChanged = useCallback(() => {
    if (!ready.current) return;
    syncCachedPage();
    saveSoon();
  }, [saveSoon, syncCachedPage]);

  useEffect(() => {
    saveLater.current = saveSoon;
    syncPageNow.current = syncCachedPage;
  }, [saveSoon, syncCachedPage]);

  useStageEvent((s) => s.onCameraChanged, onCameraChanged);
  useStageEvent((s) => s.onSettingsChanged, saveSoon);

  // Leaving: the tab goes to the background or closes, or the viewer unmounts (back to the library).
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") save(true);
    };
    const onPageHide = () => save(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      save();
    };
  }, [save]);

  return null;
}
