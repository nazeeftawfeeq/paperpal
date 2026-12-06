/**
 * The document viewer (specs/viewer.md): EmbedPDF renders the PDF; this file loads the
 * document and lays out the unified top bar (static on desktop/tablet, floating & auto-hiding in
 * focus mode and on phones), the collapsible left sidebar, the pages, the bottom pill, and the
 * collapsible right workspace panel.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { DocumentGate, Viewer, type OpenInput } from "@embedpdf/react/runtime";
import { Stage, useStage } from "@embedpdf/react/stage";
import { RenderLayer } from "@embedpdf/react/render";
import { useInteraction } from "@embedpdf/react/interaction";
import { SelectionClipboard, SelectionHandles, SelectionLayer, SelectionMenu, useSelectionState } from "@embedpdf/react/selection";
import { AnnotationLayer, AnnotationMenu, type AnnotationRenderer } from "@embedpdf/react/annotation";
import { LinkLayer } from "@embedpdf/react/link";
import { SearchLayer, useSearch } from "@embedpdf/react/search";

import { Button } from "../../components/ui/button";
import { TooltipProvider } from "../../components/ui/tooltip";
import { getDocument, getReadingState, listAnnotations, type Annotation, type Document, type ReadingState } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useTheme } from "../../contexts/ThemeContext";
import { useUser } from "../../contexts/useUser";
import { usePageTitle } from "../../hooks/usePageTitle";
import { COARSE_POINTER_QUERY, useTouchSelectionMode } from "../../hooks/useTouchSelectionMode";
import ShareModal from "../library/components/ShareModal";
import { patchCachedLibraryDocument, readCachedLibraryIndex } from "../library/libraryCache";
import { cacheDocumentDetail, invalidateCachedDocument, readCachedDocument } from "../library/useDocumentDetail";
import { ExportDialog } from "../export/ExportDialog";
import { useExports } from "../export/useExports";
import { emitGuideEvent, registerGuideActions, useOptionalGuide } from "../guide/GuideContext";
import { canAnnotate } from "./annotations/sync";
import { effectiveStageDpr } from "./engine/dpr";
import { engine, PILL_ROOM, plugins, TOP_BAR_HEIGHT } from "./engine/engine";
import { ViewerProvider, useViewer } from "./store";
import { AnnotationSync } from "./annotations/useAnnotationSync";
import { AnnotationPopover } from "./annotations/AnnotationPopover";
import { CommentPinRenderer } from "./annotations/CommentPin";
import { InkLayer, InkRenderer, InkTool } from "./annotations/InkTool";
import { NativeTextSheet, type NativeTextSession } from "./annotations/NativeTextSheet";
import { SelectionToolbar } from "./annotations/SelectionToolbar";
import { TouchSelectionBar } from "./annotations/TouchSelectionBar";
import { useTouchSelectionActive, type CapturedSelection } from "./annotations/useSelectionActions";
import { Eraser, EraserRing } from "./annotations/Eraser";
import { ColorMeanings } from "./annotations/ColorMeanings";
import { TOOLS_WITH_OPTIONS } from "./annotations/palette";
import { ToolSettings } from "./annotations/ToolSettings";
import { BottomBar } from "./navigation/BottomBar";
import { FlashLayer } from "./navigation/FlashLayer";
import { LeftRail } from "./navigation/LeftRail";
import { PageSkeleton, PageTint, SkeletonLines } from "./navigation/PageLayers";
import { ReadingPosition } from "./navigation/ReadingPosition";
import { parsePageQueryParam, resolveViewerBackUrl } from "./navigation/viewerRoute";
import { SearchPill } from "./navigation/SearchPanel";
import { ViewerCommands } from "./commands/ViewerCommands";
import { AutoHideBar, usePointerNearEdge } from "./shell/AutoHideBar";
import { useViewport } from "./shell/layout";
import { TopBar } from "./shell/TopBar";
import { RightPanel } from "./shell/RightPanel";
import { CitationsModal } from "../citations/CitationsModal";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-canvas p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** While the PDF opens: two page-shaped cards with grey lines, where the pages will be. */
function OpeningPages() {
  const { isPhone } = useViewport();
  return (
    <div
      aria-busy
      aria-label="Opening the PDF"
      className={cn(
        "flex min-w-0 flex-1 flex-col items-center gap-4 overflow-hidden bg-canvas px-1 md:px-6",
        isPhone ? "pt-16" : "pt-4",
      )}
    >
      {[0, 1].map((i) => (
        <div key={i} className="relative aspect-[8.5/11] w-full max-w-[816px] shrink-0 rounded-sm bg-white shadow-sm">
          <SkeletonLines lines={18} className="animate-pulse" />
        </div>
      ))}
    </div>
  );
}

/**
 * Keep the Stage's top and bottom padding aligned with the shell:
 * - Desktop/tablet: static top bar sits above the Stage (top: 16), floating BottomBar pill sits
 *   inside the Stage (bottom: PILL_ROOM even if side panels narrow the stage below 600 px).
 * - Phone: floating top bar overlaps the Stage (top: TOP_BAR_HEIGHT + 4), BottomBar is docked
 *   below the Stage (bottom: 8).
 */
function StagePaddingSync() {
  const stage = useStage();
  const { isPhone } = useViewport();
  useEffect(() => {
    const top = isPhone ? TOP_BAR_HEIGHT + 4 : 16;
    const bottomCompact = isPhone ? 8 : PILL_ROOM;
    stage.updateSettings({ padding: { top, right: 24, bottom: PILL_ROOM, left: 24 } });
    stage.setResponsiveRules([
      {
        name: "compact",
        when: { maxWidth: 600 },
        settings: { padding: { top, right: 4, bottom: bottomCompact, left: 4 } },
      },
    ]);
  }, [stage, isPhone]);
  return null;
}

/**
 * Cap the main `<Stage>` render DPR on coarse-pointer (touch) devices (specs/mobile-render-dpr.md).
 * Runs in `useEffect` (after `<Stage>`'s `useLayoutEffect` attaches `createStageSurface`) and
 * re-applies on a microtask after `dppx` media-query changes so our cap always wins over
 * EmbedPDF's raw `window.devicePixelRatio` listener while leaving fine-pointer desktops untouched.
 */
function StageDprCap() {
  const stage = useStage() as { setDevicePixelRatio?: (ratio: number) => void };
  useEffect(() => {
    if (typeof stage.setDevicePixelRatio !== "function") return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;

    let alive = true;
    const coarseMq = window.matchMedia(COARSE_POINTER_QUERY);
    const apply = () => {
      if (!alive) return;
      stage.setDevicePixelRatio?.(effectiveStageDpr(window.devicePixelRatio || 1, coarseMq.matches));
    };

    let dppxMq: MediaQueryList | null = null;
    const onDppxChange = () => {
      armDppx();
      queueMicrotask(apply);
    };
    const armDppx = () => {
      dppxMq?.removeEventListener("change", onDppxChange);
      dppxMq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dppxMq.addEventListener("change", onDppxChange);
    };

    apply();
    coarseMq.addEventListener("change", apply);
    armDppx();

    return () => {
      alive = false;
      coarseMq.removeEventListener("change", apply);
      dppxMq?.removeEventListener("change", onDppxChange);
    };
  }, [stage]);
  return null;
}

const annotationRenderers: AnnotationRenderer[] = [
  {
    id: "pp-comment-pin",
    for: (a) => a.subtype === "text" && !a.reply,
    component: CommentPinRenderer,
  },
  {
    id: "pp-ink",
    for: (a) => a.subtype === "ink",
    scale: false,
    component: InkRenderer,
  },
];

/**
 * Multiplies the selection highlight with the page only while a text selection is active or being
 * dragged, avoiding a permanent blend/isolation layer on every idle visible page (Phase 8).
 */
function BlendedSelectionLayer() {
  const active = useSelectionState((s) => s.hasSelection || s.isSelecting);
  return (
    <div
      aria-hidden
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        mixBlendMode: active ? "multiply" : undefined,
      }}
    >
      <SelectionLayer />
    </div>
  );
}

function Pages({
  useTouchSelection,
  onOpenNativeText,
}: {
  useTouchSelection: boolean;
  onOpenNativeText: (selection: CapturedSelection) => void;
}) {
  const search = useSearch();
  const interaction = useInteraction();
  const { focusMode, barHidden, toolOptionsOpen, setToolOptionsOpen } = useViewer();
  const { isPhone } = useViewport();
  const touchSelectionActive = useTouchSelectionActive(useTouchSelection);
  const showTabletTouchBar = !isPhone && touchSelectionActive;
  // In focus mode the pill shows while the mouse is near the bottom edge.
  const nearBottom = usePointerNearEdge("bottom", 140, focusMode && !isPhone);
  const floatingBarVisible = (focusMode || isPhone) && !barHidden;
  return (
    <main aria-label="Document pages" data-testid="pdf-canvas" className="relative min-h-0 min-w-0 flex-1 bg-canvas">
      <div
        className="absolute inset-0"
        onPointerDown={() => {
          // Dismiss ToolOptions as soon as a pointer/touch gesture begins on the PDF stage
          // (SelectionToolbar, AnnotationPopover, and BottomBar/ToolOptions stop propagation or sit outside).
          if (!toolOptionsOpen) return;
          const activeTool = interaction.getActiveToolId();
          if (activeTool && TOOLS_WITH_OPTIONS.has(activeTool)) setToolOptionsOpen(false);
        }}
      >
        <Stage
          // Inline: the Stage sets its own position, which a class can't override.
          style={{ position: "absolute", inset: 0 }}
          overlay={
            <>
              {useTouchSelection ? (
                <SelectionHandles />
              ) : (
                <SelectionMenu placement="top">
                  <SelectionToolbar />
                </SelectionMenu>
              )}
              <AnnotationMenu placement="bottom">
                <AnnotationPopover />
              </AnnotationMenu>
            </>
          }
        >
          {() => (
            <>
              <RenderLayer />
              <PageTint />
              <PageSkeleton />
              <SearchLayer onHitClick={(hit) => search.goToHit(hit)} />
              <BlendedSelectionLayer />
              <InkLayer />
              <AnnotationLayer renderers={annotationRenderers} />
              <LinkLayer />
              <FlashLayer />
              <EraserRing />
            </>
          )}
        </Stage>
      </div>
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 z-20 flex justify-center transition-[top] duration-200",
          floatingBarVisible ? "top-14" : "top-2",
        )}
      >
        <SearchPill />
      </div>
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-4 z-10 hidden justify-center px-2 transition-opacity duration-300 md:flex",
          focusMode && !nearBottom && !showTabletTouchBar && "opacity-0 focus-within:opacity-100",
        )}
      >
        {showTabletTouchBar ? <TouchSelectionBar variant="tablet" onOpenNativeText={onOpenNativeText} /> : <BottomBar />}
      </div>
    </main>
  );
}

/**
 * Phone bottom chrome: BottomBar sits in flow below <Pages> (hidden in focus mode when bars hide),
 * while TouchSelectionBar overlays the bottom edge cleanly (0 px <Stage> height reflow) and shows
 * even in focus mode.
 */
function PhoneBottomArea({
  useTouchSelection,
  onOpenNativeText,
}: {
  useTouchSelection: boolean;
  onOpenNativeText: (selection: CapturedSelection) => void;
}) {
  const { focusMode, barHidden } = useViewer();
  const { isPhone } = useViewport();
  const touchSelectionActive = useTouchSelectionActive(useTouchSelection);
  const showPhoneTouchBar = isPhone && touchSelectionActive;
  return (
    <>
      {!(focusMode && barHidden) && (
        <div
          className={cn("md:hidden", showPhoneTouchBar && "invisible pointer-events-none")}
          aria-hidden={showPhoneTouchBar || undefined}
        >
          <BottomBar />
        </div>
      )}
      {showPhoneTouchBar && (
        <div className="md:hidden">
          <TouchSelectionBar variant="phone" onOpenNativeText={onOpenNativeText} />
        </div>
      )}
    </>
  );
}

/** Signals to the interactive guide once DocumentGate has opened the PDF and mounted the workspace. */
function ViewerGuideReady() {
  const guide = useOptionalGuide();
  const updateRuntime = guide?.updateRuntime;
  useEffect(() => {
    if (!updateRuntime) return;
    updateRuntime({ viewerReady: true });
    return () => updateRuntime({ viewerReady: false });
  }, [updateRuntime]);
  return null;
}

function Layout({
  readingState,
  initialAnnotations,
  initialPageIndex,
  onInitialPageApplied,
  onDocumentUpdated,
  backUrl,
}: {
  readingState: Promise<ReadingState | null>;
  initialAnnotations: Promise<Annotation[]>;
  initialPageIndex?: number;
  onInitialPageApplied: () => void;
  onDocumentUpdated: (updated: Document) => void;
  backUrl: string;
}) {
  const { doc, me, role, theme, setTheme, focusMode, setFocusMode, openPanel, panelOpen, setPanelOpen } = useViewer();
  const { theme: appTheme } = useTheme();
  const { isPhone } = useViewport();
  const navigate = useNavigate();
  const location = useLocation();
  const guide = useOptionalGuide();
  const viewerRootRef = useRef<HTMLDivElement>(null);
  const useTouchSelection = useTouchSelectionMode(viewerRootRef);
  const { exports, start, remove, cancel, download } = useExports();
  const [shareOpen, setShareOpen] = useState(false);
  const [citeOpen, setCiteOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [sharesVersion, setSharesVersion] = useState(0);
  const [nativeTextSession, setNativeTextSession] = useState<NativeTextSession | null>(null);
  const nativeTextSeqRef = useRef(0);
  const openNativeText = useCallback((selection: CapturedSelection) => {
    nativeTextSeqRef.current += 1;
    setNativeTextSession({ id: nativeTextSeqRef.current, selection });
  }, []);
  const title = doc.extracted_title || doc.title;

  // Interactive guide integration: report current document & theme, and expose 1-click actions.
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const appThemeRef = useRef(appTheme);
  appThemeRef.current = appTheme;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const guideUpdateRuntime = guide?.updateRuntime;
  useEffect(() => {
    if (!guideUpdateRuntime) return;
    guideUpdateRuntime({ viewerHasConversation: null, viewerNotesLoaded: false });
  }, [doc.id, guideUpdateRuntime]);

  useEffect(() => {
    if (!guideUpdateRuntime) return;
    guideUpdateRuntime({
      viewerDocId: doc.id,
      viewerDocTitle: title,
      viewerDocFile: doc.file ?? null,
      viewerProcessingStatus: doc.processing_status ?? null,
      viewerTheme: theme,
      viewerFocusMode: focusMode,
      viewerCanAnnotate: canAnnotate(role),
    });
  }, [doc.file, doc.id, doc.processing_status, focusMode, guideUpdateRuntime, role, theme, title]);

  // On phones the panel is a sheet over everything: the guide shows a slim bar above it instead.
  const phoneSheetOpen = isPhone && panelOpen;
  useEffect(() => {
    if (!guideUpdateRuntime) return;
    guideUpdateRuntime({ viewerPhoneSheetOpen: phoneSheetOpen });
    return () => guideUpdateRuntime({ viewerPhoneSheetOpen: false });
  }, [guideUpdateRuntime, phoneSheetOpen]);

  const flagshipDocId = guide?.runtime.flagshipDocId ?? null;
  useEffect(() => {
    return registerGuideActions("viewer", {
      openPanel,
      closePanel: () => setPanelOpen(false),
      getTheme: () => themeRef.current,
      getAppTheme: () => appThemeRef.current,
      setTheme,
      getFocusMode: () => focusModeRef.current,
      setFocusMode,
      openExportDialog: () => {
        emitGuideEvent("export-opened");
        setExportOpen(true);
      },
      openFlagshipDemoPaper: () => {
        const cachedReissue = readCachedLibraryIndex(me.id)?.documents.find((d) =>
          /reissue market/i.test(d.extracted_title || d.title),
        )?.id;
        const targetId = flagshipDocId ?? cachedReissue ?? null;
        if (!targetId || targetId === doc.id) return false;
        navigate(`/doc/${targetId}`, { state: location.state });
        return true;
      },
    });
  }, [doc.id, flagshipDocId, location.state, me.id, navigate, openPanel, setFocusMode, setPanelOpen, setTheme]);

  const topBarProps = {
    onShare: () => {
      emitGuideEvent("offscript-action", { source: "share" });
      setShareOpen(true);
    },
    onCite: () => {
      emitGuideEvent("offscript-action", { source: "cite" });
      setCiteOpen(true);
    },
    onExport: () => {
      emitGuideEvent("export-opened");
      setExportOpen(true);
    },
    exports,
    exportActions: { onDownload: download, onCancel: (id: string) => void cancel(id), onRemove: (id: string) => void remove(id) },
    exportsOpen,
    onExportsOpenChange: setExportsOpen,
    sharesVersion,
  };

  return (
    <TooltipProvider>
      <ColorMeanings>
        <div
          ref={viewerRootRef}
          data-viewer-root
          className="flex h-dvh flex-col overflow-hidden bg-canvas text-foreground"
        >
          <DocumentGate
            fallback={
              <div className="relative flex min-h-0 flex-1 flex-col">
                <TopBar {...topBarProps} />
                <OpeningPages />
              </div>
            }
            error={() => (
              <Centered>
                <p>This PDF couldn't be opened.</p>
                <div className="flex items-center gap-3">
                  <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                    Reload
                  </Button>
                  <Link to={backUrl} className="text-primary underline">
                    Back to the library
                  </Link>
                </div>
              </Centered>
            )}
          >
            <AnnotationSync initialLoad={initialAnnotations}>
              <InkTool />
              <Eraser />
              <ToolSettings />
              <SelectionClipboard />
              <ReadingPosition
                saved={readingState}
                initialPageIndex={initialPageIndex}
                onInitialPageApplied={onInitialPageApplied}
              />
              <AutoHideBar />
              <StagePaddingSync />
              <StageDprCap />
              <ViewerGuideReady />
              <ViewerCommands onShare={() => setShareOpen(true)} onCite={() => setCiteOpen(true)} onExport={() => setExportOpen(true)} />
              <div className="relative flex min-h-0 flex-1 flex-col">
                <TopBar {...topBarProps} />
                <div className="relative flex min-h-0 flex-1">
                  <LeftRail />
                  <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                    <Pages useTouchSelection={useTouchSelection} onOpenNativeText={openNativeText} />
                    <PhoneBottomArea useTouchSelection={useTouchSelection} onOpenNativeText={openNativeText} />
                  </div>
                  <RightPanel />
                </div>
              </div>
              <NativeTextSheet session={nativeTextSession} onClose={() => setNativeTextSession(null)} />
            </AnnotationSync>
          </DocumentGate>
        </div>

        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          documentTitle={title}
          pageCount={doc.page_count || undefined}
          canSeeOthers={role === "owner" ? !!doc.is_shared : true}
          onExport={async (options) => {
            await start(doc.id, title, options);
            // The list lives under ⋯ now, so show it: the reader sees the export run.
            setExportsOpen(true);
          }}
        />
        {shareOpen && (
          <ShareModal
            kind="document"
            targetId={doc.id}
            targetName={title}
            isOpen={shareOpen}
            onClose={() => setShareOpen(false)}
            readOnly={role !== "owner"}
            onSharesChange={() => {
              invalidateCachedDocument(doc.id);
              setSharesVersion((v) => v + 1);
            }}
          />
        )}
        {citeOpen && (
          <CitationsModal
            isOpen={citeOpen}
            onClose={() => setCiteOpen(false)}
            document={doc}
            onDocumentUpdated={onDocumentUpdated}
          />
        )}
      </ColorMeanings>
    </TooltipProvider>
  );
}

export default function ViewerPage() {
  const { id } = useParams();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const documentId = Number(id);
  const { currentUser, isLoading: userLoading } = useUser();
  const [retryTick, setRetryTick] = useState(0);
  const indexDoc = useMemo(
    () => readCachedLibraryIndex(currentUser?.id)?.documents.find((d) => d.id === documentId) ?? null,
    [currentUser?.id, documentId],
  );
  const cachedOnMount = useMemo(
    () => (retryTick === 0 ? readCachedDocument(documentId, indexDoc) : null),
    [documentId, indexDoc, retryTick],
  );
  const [doc, setDoc] = useState<Document | null>(cachedOnMount);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);
  // Asked for together with the document, so both are ready by the time PDFium lays out the pages.
  const readingState = useMemo(() => {
    void retryTick;
    return getReadingState(documentId).catch(() => null);
  }, [documentId, retryTick]);
  const initialAnnotations = useMemo(() => {
    void retryTick;
    const req = listAnnotations(documentId);
    // Avoid unhandled rejection if ViewerPage unmounts or errors before <AnnotationSync> consumes it.
    req.catch(() => undefined);
    return req;
  }, [documentId, retryTick]);
  const initialPageIndex = useMemo(() => parsePageQueryParam(searchParams.get("page")), [searchParams]);
  const handleInitialPageApplied = useCallback(() => {
    if (!searchParams.has("page")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("page");
    // Preserve location.state so Back keeps its library return URL after stripping ?page=.
    setSearchParams(next, { replace: true, state: location.state });
  }, [location.state, searchParams, setSearchParams]);
  const backUrl = resolveViewerBackUrl(doc, location.state);

  useEffect(() => {
    if (cachedOnMount) {
      setDoc(cachedOnMount);
      setError(null);
      return;
    }
    let alive = true;
    setDoc(null);
    setError(null);
    getDocument(documentId)
      .then((d) => {
        if (!alive) return;
        cacheDocumentDetail(d);
        setDoc(d);
      })
      .catch((e) => {
        if (!alive) return;
        const status = (e as { response?: { status?: number } })?.response?.status;
        const denied = status === 404 || status === 403;
        setError({
          message: denied ? "This document doesn't exist or isn't shared with you." : "Couldn't load the document.",
          retryable: !denied,
        });
      });
    return () => {
      alive = false;
    };
  }, [documentId, retryTick, cachedOnMount]);

  const docId = doc?.id;
  const docFile = doc?.file;
  const docTitle = doc?.title;
  const fromCache = Boolean(cachedOnMount && doc?.id === cachedOnMount.id);
  const previewTitle = doc
    ? doc.extracted_title || doc.title
    : indexDoc
      ? indexDoc.extracted_title || indexDoc.title
      : null;
  usePageTitle(previewTitle);
  const initialDocuments = useMemo(() => {
    if (!docId || !docFile || !docTitle) return null;
    const source = async (): Promise<OpenInput> => {
      // `file` is absolute; `file_url` is relative on localhost, which the Vite dev server can't serve.
      const r = await fetch(docFile);
      if (r.ok) return { kind: "bytes", id: `doc-${docId}`, bytes: new Uint8Array(await r.arrayBuffer()) };
      // A cached R2 presigned URL may have expired; fetch a fresh URL once and retry.
      if (fromCache && (r.status === 400 || r.status === 403)) {
        const fresh = await getDocument(docId);
        cacheDocumentDetail(fresh);
        const retry = await fetch(fresh.file);
        if (retry.ok) return { kind: "bytes", id: `doc-${docId}`, bytes: new Uint8Array(await retry.arrayBuffer()) };
        throw new Error(`PDF download failed (${retry.status})`);
      }
      throw new Error(`PDF download failed (${r.status})`);
    };
    return [{ name: docTitle, source }];
  }, [docId, docFile, docTitle, fromCache]);

  const currentUserId = currentUser?.id ?? null;
  const handleDocumentUpdated = useCallback(
    (updated: Document) => {
      setDoc(updated);
      cacheDocumentDetail(updated);
      if (currentUserId !== null) {
        patchCachedLibraryDocument(currentUserId, updated.id, {
          extracted_title: updated.extracted_title ?? "",
          author: updated.author ?? "",
          publication_year: updated.publication_year ?? null,
          journal: updated.journal ?? "",
          doi: updated.doi ?? "",
          updated_at: updated.updated_at,
        });
      }
    },
    [currentUserId],
  );

  if (error) {
    return (
      <Centered>
        <p role="alert">{error.message}</p>
        <div className="flex items-center gap-3">
          {error.retryable && (
            <Button size="sm" variant="outline" onClick={() => setRetryTick((n) => n + 1)}>
              Retry
            </Button>
          )}
          <Link to={backUrl} className="text-primary underline">
            Back to the library
          </Link>
        </div>
      </Centered>
    );
  }
  if (!doc || !initialDocuments || userLoading || !currentUser) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-foreground">
        <header data-topbar className="relative z-30 flex h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-2">
          <Button variant="ghost" size="icon-sm" className="pp-top-btn" asChild>
            <Link to={backUrl} aria-label="Back to library">
              <ArrowLeft />
            </Link>
          </Button>
          {previewTitle && (
            <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold" title={previewTitle}>
              {previewTitle}
            </h1>
          )}
        </header>
        <OpeningPages />
      </div>
    );
  }

  return (
    <ViewerProvider key={doc.id} doc={doc} me={currentUser}>
      <Viewer
        engine={engine}
        plugins={plugins}
        initialDocuments={initialDocuments}
        identity={{ userId: String(currentUser.id), displayName: currentUser.first_name || currentUser.username }}
        renderError={() => <Centered>The PDF engine couldn't start. Reload the page to try again.</Centered>}
      >
        <Layout
          readingState={readingState}
          initialAnnotations={initialAnnotations}
          initialPageIndex={initialPageIndex}
          onInitialPageApplied={handleInitialPageApplied}
          onDocumentUpdated={handleDocumentUpdated}
          backUrl={backUrl}
        />
      </Viewer>
    </ViewerProvider>
  );
}
