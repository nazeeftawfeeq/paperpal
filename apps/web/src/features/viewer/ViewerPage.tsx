/**
 * The document viewer (specs/viewer.md): EmbedPDF renders the PDF; this file loads the
 * document and lays out the top bar, the pages, the bottom pill and the right panel.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { DocumentGate, Viewer, type OpenInput } from "@embedpdf/react/runtime";
import { Stage } from "@embedpdf/react/stage";
import { RenderLayer } from "@embedpdf/react/render";
import { SelectionLayer, SelectionMenu } from "@embedpdf/react/selection";
import { AnnotationLayer, AnnotationMenu } from "@embedpdf/react/annotation";
import { LinkLayer } from "@embedpdf/react/link";

import { Toaster } from "../../components/ui/sonner";
import { TooltipProvider } from "../../components/ui/tooltip";
import { getDocument, type Document } from "../../lib/api";
import { useUser } from "../../contexts/UserContext";
import ShareModal from "../library/components/ShareModal";
import { ExportDialog } from "../export/ExportDialog";
import { useExports } from "../export/useExports";
import { engine, plugins } from "./engine/engine";
import { ViewerProvider, useViewer } from "./store";
import { AnnotationSync } from "./annotations/useAnnotationSync";
import { AnnotationPopover } from "./annotations/AnnotationPopover";
import { SelectionToolbar } from "./annotations/SelectionToolbar";
import { Eraser } from "./annotations/Eraser";
import { ToolSettings } from "./annotations/ToolSettings";
import { useToolShortcuts } from "./annotations/useToolShortcuts";
import { BottomBar } from "./navigation/BottomBar";
import { FlashLayer } from "./navigation/FlashLayer";
import { TopBar } from "./shell/TopBar";
import { RightPanel } from "./shell/RightPanel";
import { CitationsModal } from "../citations/CitationsModal";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="pp-ui tw:flex tw:h-dvh tw:flex-col tw:items-center tw:justify-center tw:gap-3 tw:bg-canvas tw:p-6 tw:text-center tw:text-sm tw:text-muted-foreground">
      {children}
    </div>
  );
}

function Pages() {
  useToolShortcuts();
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
            {/* Multiplied with the page so selected words stay black (engine.ts TEXT_SELECTION_COLOR). */}
            <div aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none", mixBlendMode: "multiply" }}>
              <SelectionLayer />
            </div>
            <AnnotationLayer />
            <LinkLayer />
            <FlashLayer />
          </>
        )}
      </Stage>
      <div className="tw:pointer-events-none tw:absolute tw:inset-x-0 tw:bottom-4 tw:hidden tw:justify-center tw:md:flex">
        <BottomBar />
      </div>
    </div>
  );
}

function Layout() {
  const { doc, role, theme } = useViewer();
  const { exports, start, remove, cancel, download } = useExports();
  const [shareOpen, setShareOpen] = useState(false);
  const [citeOpen, setCiteOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [sharesVersion, setSharesVersion] = useState(0);
  const title = doc.extracted_title || doc.title;

  return (
    <TooltipProvider>
      <div className="pp-ui tw:flex tw:h-dvh tw:flex-col tw:overflow-hidden tw:bg-canvas tw:text-foreground">
        <TopBar
          onShare={() => setShareOpen(true)}
          onCite={() => setCiteOpen(true)}
          onExport={() => setExportOpen(true)}
          exports={exports}
          exportActions={{ onDownload: download, onCancel: (id) => void cancel(id), onRemove: (id) => void remove(id) }}
          sharesVersion={sharesVersion}
        />
        <div className="tw:flex tw:min-h-0 tw:flex-1">
          <DocumentGate
            fallback={
              <Centered>
                <Loader2 className="tw:size-6 tw:animate-spin" /> Opening the PDF…
              </Centered>
            }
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
              <div className="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-1 tw:flex-col">
                <Pages />
                <div className="tw:md:hidden">
                  <BottomBar />
                </div>
              </div>
              <RightPanel />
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
      <Toaster theme={theme} />
    </TooltipProvider>
  );
}

export default function ViewerPage() {
  const { id } = useParams();
  const documentId = Number(id);
  const { currentUser, isLoading: userLoading } = useUser();
  const [doc, setDoc] = useState<Document | null>(null);
  const [error, setError] = useState<string | null>(null);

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
        <Layout />
      </Viewer>
    </ViewerProvider>
  );
}
