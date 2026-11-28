/**
 * The document viewer (specs/viewer.md): EmbedPDF renders the PDF; this file loads the
 * document and lays out the top bar (floating, auto-hiding), the left rail, the pages, the
 * bottom pill, the right panel and the right icon rail that switches it.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { DocumentGate, Viewer, type OpenInput } from "@embedpdf/react/runtime";
import { Stage } from "@embedpdf/react/stage";
import { RenderLayer } from "@embedpdf/react/render";
import { SelectionLayer, SelectionMenu } from "@embedpdf/react/selection";
import { AnnotationLayer, AnnotationMenu, type AnnotationRenderer } from "@embedpdf/react/annotation";
import { LinkLayer } from "@embedpdf/react/link";
import { SearchLayer, useSearch } from "@embedpdf/react/search";

import { Toaster } from "../../components/ui/sonner";
import { TooltipProvider } from "../../components/ui/tooltip";
import { getDocument, getReadingState, type Document, type ReadingState } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useUser } from "../../contexts/UserContext";
import ShareModal from "../library/components/ShareModal";
import { ExportDialog } from "../export/ExportDialog";
import { useExports } from "../export/useExports";
import { engine, plugins } from "./engine/engine";
import { ViewerProvider, useViewer } from "./store";
import { AnnotationSync } from "./annotations/useAnnotationSync";
import { AnnotationPopover } from "./annotations/AnnotationPopover";
import { CommentPinRenderer } from "./annotations/CommentPin";
import { SelectionToolbar } from "./annotations/SelectionToolbar";
import { Eraser, EraserTrail } from "./annotations/Eraser";
import { ColorMeanings } from "./annotations/ColorMeanings";
import { ToolSettings } from "./annotations/ToolSettings";
import { BottomBar } from "./navigation/BottomBar";
import { FlashLayer } from "./navigation/FlashLayer";
import { LeftRail } from "./navigation/LeftRail";
import { PageSkeleton, PageTint, SkeletonLines } from "./navigation/PageLayers";
import { ReadingPosition } from "./navigation/ReadingPosition";
import { SearchPill } from "./navigation/SearchPanel";
import { ViewerCommands } from "./commands/ViewerCommands";
import { AutoHideBar, usePointerNearEdge } from "./shell/AutoHideBar";
import { TopBar } from "./shell/TopBar";
import { RightPanel } from "./shell/RightPanel";
import { RightRail } from "./shell/RightRail";
import { CitationsModal } from "../citations/CitationsModal";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="pp-ui tw:flex tw:h-dvh tw:flex-col tw:items-center tw:justify-center tw:gap-3 tw:bg-canvas tw:p-6 tw:text-center tw:text-sm tw:text-muted-foreground">
      {children}
    </div>
  );
}

/** While the PDF opens: two page-shaped cards with grey lines, where the pages will be. */
function OpeningPages() {
  return (
    <div
      aria-busy
      aria-label="Opening the PDF"
      className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:items-center tw:gap-4 tw:overflow-hidden tw:bg-canvas tw:px-1 tw:pt-16 tw:md:px-6"
    >
      {[0, 1].map((i) => (
        <div key={i} className="tw:relative tw:aspect-[8.5/11] tw:w-full tw:max-w-[816px] tw:shrink-0 tw:rounded-sm tw:bg-white tw:shadow-sm">
          <SkeletonLines lines={18} className="tw:animate-pulse" />
        </div>
      ))}
    </div>
  );
}

const annotationRenderers: AnnotationRenderer[] = [
  {
    id: "pp-comment-pin",
    for: (a) => a.subtype === "text" && !a.reply,
    component: CommentPinRenderer,
  },
];

function Pages() {
  const search = useSearch();
  const { focusMode, barHidden } = useViewer();
  // In focus mode the pill shows while the mouse is near the bottom edge.
  const nearBottom = usePointerNearEdge("bottom", 140);
  return (
    <div className="tw:relative tw:min-h-0 tw:min-w-0 tw:flex-1 tw:bg-canvas">
      <Stage
        // Inline: the Stage sets its own position, which a class can't override.
        style={{ position: "absolute", inset: 0 }}
        overlay={
          <>
            <SelectionMenu placement="top">
              <SelectionToolbar />
            </SelectionMenu>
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
            {/* Multiplied with the page so selected words stay black (engine.ts TEXT_SELECTION_COLOR). */}
            <div aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none", mixBlendMode: "multiply" }}>
              <SelectionLayer />
            </div>
            <AnnotationLayer renderers={annotationRenderers} />
            <LinkLayer />
            <FlashLayer />
            <EraserTrail />
          </>
        )}
      </Stage>
      <div
        className={cn(
          "tw:pointer-events-none tw:absolute tw:inset-x-0 tw:z-20 tw:flex tw:justify-center tw:transition-[top] tw:duration-200",
          barHidden ? "tw:top-2" : "tw:top-14",
        )}
      >
        <SearchPill />
      </div>
      <div
        className={cn(
          "tw:pointer-events-none tw:absolute tw:inset-x-0 tw:bottom-4 tw:hidden tw:justify-center tw:transition-opacity tw:duration-300 tw:md:flex",
          focusMode && !nearBottom && "tw:opacity-0 tw:focus-within:opacity-100",
        )}
      >
        <BottomBar />
      </div>
    </div>
  );
}

function Layout({ readingState }: { readingState: Promise<ReadingState | null> }) {
  const { doc, role, theme, focusMode, barHidden } = useViewer();
  const { exports, start, remove, cancel, download } = useExports();
  const [shareOpen, setShareOpen] = useState(false);
  const [citeOpen, setCiteOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [sharesVersion, setSharesVersion] = useState(0);
  const title = doc.extracted_title || doc.title;
  // Under the floating top bar while it shows: the rail and the right panel start below it.
  const belowBar = cn("tw:flex tw:h-full tw:shrink-0 tw:transition-[padding] tw:duration-200", !barHidden && "tw:pt-12");

  return (
    <TooltipProvider>
      <ColorMeanings>
        <div className="pp-ui tw:flex tw:h-dvh tw:flex-col tw:overflow-hidden tw:bg-canvas tw:text-foreground">
          <div className="tw:relative tw:flex tw:min-h-0 tw:flex-1">
            <TopBar
              onShare={() => setShareOpen(true)}
              onCite={() => setCiteOpen(true)}
              onExport={() => setExportOpen(true)}
              exports={exports}
              exportActions={{ onDownload: download, onCancel: (id) => void cancel(id), onRemove: (id) => void remove(id) }}
              exportsOpen={exportsOpen}
              onExportsOpenChange={setExportsOpen}
              sharesVersion={sharesVersion}
            />
            <DocumentGate
              fallback={<OpeningPages />}
              error={() => (
                <Centered>
                  <p>This PDF couldn't be opened.</p>
                  <Link to="/library" className="tw:text-primary tw:underline">
                    Back to the library
                  </Link>
                </Centered>
              )}
            >
              <AnnotationSync>
                <Eraser />
                <ToolSettings />
                <ReadingPosition saved={readingState} />
                <AutoHideBar />
                <ViewerCommands onShare={() => setShareOpen(true)} onCite={() => setCiteOpen(true)} onExport={() => setExportOpen(true)} />
                <div className={belowBar}>
                  <LeftRail />
                </div>
                <div className="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-1 tw:flex-col">
                  <Pages />
                  {/* Phones: the bar under the pages; focus mode puts it away with the top bar. */}
                  {!(focusMode && barHidden) && (
                    <div className="tw:md:hidden">
                      <BottomBar />
                    </div>
                  )}
                </div>
                <div className={belowBar}>
                  <RightPanel />
                  <RightRail />
                </div>
              </AnnotationSync>
            </DocumentGate>
          </div>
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
            onSharesChange={() => setSharesVersion((v) => v + 1)}
          />
        )}
        {citeOpen && <CitationsModal isOpen={citeOpen} onClose={() => setCiteOpen(false)} document={doc} />}
        <Toaster theme={theme === "dark" ? "dark" : "light"} />
      </ColorMeanings>
    </TooltipProvider>
  );
}

export default function ViewerPage() {
  const { id } = useParams();
  const documentId = Number(id);
  const { currentUser, isLoading: userLoading } = useUser();
  const [doc, setDoc] = useState<Document | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Asked for together with the document, so it's there by the time the pages are laid out.
  const readingState = useMemo(() => getReadingState(documentId).catch(() => null), [documentId]);

  useEffect(() => {
    let alive = true;
    setDoc(null);
    setError(null);
    getDocument(documentId)
      .then((d) => alive && setDoc(d))
      .catch((e) => {
        if (!alive) return;
        const status = (e as { response?: { status?: number } })?.response?.status;
        setError(status === 404 || status === 403 ? "This document doesn't exist or isn't shared with you." : "Couldn't load the document.");
      });
    return () => {
      alive = false;
    };
  }, [documentId]);

  const initialDocuments = useMemo(() => {
    if (!doc) return null;
    const source = async (): Promise<OpenInput> => {
      // `file` is absolute; `file_url` is relative on localhost, which the Vite dev server can't serve.
      const r = await fetch(doc.file);
      if (!r.ok) throw new Error(`PDF download failed (${r.status})`);
      return { kind: "bytes", id: `doc-${doc.id}`, bytes: new Uint8Array(await r.arrayBuffer()) };
    };
    return [{ name: doc.title, source }];
  }, [doc]);

  if (error) {
    return (
      <Centered>
        <p>{error}</p>
        <Link to="/library" className="tw:text-primary tw:underline">
          Back to the library
        </Link>
      </Centered>
    );
  }
  if (!doc || !initialDocuments || userLoading || !currentUser) {
    return (
      <Centered>
        <Loader2 className="tw:size-6 tw:animate-spin" />
      </Centered>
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
        <Layout readingState={readingState} />
      </Viewer>
    </ViewerProvider>
  );
}
