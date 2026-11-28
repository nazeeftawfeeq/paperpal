import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { useViewport, type ViewportTier } from "../../hooks/useViewport";
import type { Document } from "../../lib/api";
import { useExports, type ExportOptions } from "../export/useExports";
import { DocumentList } from "./DocumentList";
import { InspectorPanel } from "./InspectorPanel";
import { LibraryCommandPalette } from "./LibraryCommandPalette";
import { LibraryDialogs, useLibraryDialogState } from "./LibraryDialogs";
import { LibrarySidebar } from "./LibrarySidebar";
import { LibraryTopBar } from "./LibraryTopBar";
import { SemanticSearchResults } from "./SearchBar";
import { VIEW_LABELS } from "./libraryUtils";
import type { Row } from "./types";
import { useLibraryData } from "./useLibraryData";

export default function LibraryPage() {
  const navigate = useNavigate();
  const viewport = useViewport();
  const data = useLibraryData();
  const dialogs = useLibraryDialogState();
  const exportsState = useExports();

  const [sidebarOpen, setSidebarOpen] = useState(() => !viewport.isOverlay);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [uploadsOpen, setUploadsOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const prevTierRef = useRef<ViewportTier>(viewport.tier);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const prev = prevTierRef.current;
    if (prev === viewport.tier) return;
    prevTierRef.current = viewport.tier;
    if (viewport.isOverlay) {
      setSidebarOpen(false);
      setInspectorOpen(false);
    } else if (prev === "phone" || prev === "tablet-narrow") {
      setSidebarOpen(true);
      setInspectorOpen(false);
    } else if (!viewport.canDockBoth) {
      setSidebarOpen((open) => (inspectorOpen ? false : open));
    }
  }, [viewport.tier, viewport.isOverlay, viewport.canDockBoth, inspectorOpen]);

  const setSidebar = useCallback((next: boolean) => {
    setSidebarOpen(next);
    if (next && !viewport.canDockBoth) setInspectorOpen(false);
  }, [viewport.canDockBoth]);

  const setInspector = useCallback((next: boolean) => {
    setInspectorOpen(next);
    if (next && !viewport.canDockBoth) setSidebarOpen(false);
  }, [viewport.canDockBoth]);

  const handleInspectRow = useCallback((row: Row) => {
    data.focusRow(row);
    setInspector(true);
  }, [data, setInspector]);

  const handleEscape = useCallback(() => {
    if (data.selectedItems.length > 0) data.clearSelection();
    else if (data.showingSemantic) data.clearSemanticSearch();
    else if (inspectorOpen) setInspectorOpen(false);
  }, [data, inspectorOpen]);

  const handleStartExport = useCallback(async (doc: Document, options: ExportOptions) => {
    await exportsState.start(doc.id, doc.extracted_title || doc.title, options);
    setExportsOpen(true);
    toast.success("Export started");
  }, [exportsState]);

  const folderLabel = data.crumbs[data.crumbs.length - 1]?.name || VIEW_LABELS[data.viewMode];

  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:overflow-hidden tw:bg-background tw:text-foreground">
      <input
        ref={filesInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="tw:hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (await data.uploadFiles(files)) setUploadsOpen(true);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is a non-standard directory picker attribute
        webkitdirectory=""
        className="tw:hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (await data.uploadFolderFiles(files)) setUploadsOpen(true);
        }}
      />

      <LibraryTopBar
        data={data}
        isPhone={viewport.isPhone}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebar(!sidebarOpen)}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspector(!inspectorOpen)}
        onOpenPalette={() => setPaletteOpen(true)}
        searchInputRef={searchInputRef}
      />

      <div className="tw:flex tw:min-h-0 tw:flex-1 tw:overflow-hidden">
        <LibrarySidebar
          open={sidebarOpen}
          isOverlay={viewport.isOverlay}
          isPhone={viewport.isPhone}
          onOpenChange={setSidebar}
          viewMode={data.viewMode}
          currentFolderId={data.currentFolderId}
          onSelectView={data.switchView}
          onSelectFolder={(id) => data.openFolder(id, "home")}
          folderTree={data.folderTree}
          expandedFolders={data.expandedFolders}
          loadingTreeIds={data.loadingTreeIds}
          onToggleFolderExpand={data.toggleFolderExpanded}
          onUploadFilesClick={() => filesInputRef.current?.click()}
          onUploadFolderClick={() => folderInputRef.current?.click()}
          onNewFolderClick={() => dialogs.setCreateFolderOpen(true)}
          uploading={data.uploading}
          uploads={data.uploads}
          uploadsOpen={uploadsOpen}
          onUploadsOpenChange={setUploadsOpen}
          onRemoveUpload={data.removeUpload}
          onRetryUpload={(id) => void data.retryUploadById(id)}
          onCancelUpload={(id) => void data.cancelUploadById(id)}
          exports={exportsState.exports}
          exportsOpen={exportsOpen}
          onExportsOpenChange={setExportsOpen}
          onDownloadExport={exportsState.download}
          onCancelExport={(id) => void exportsState.cancel(id)}
          onRemoveExport={(id) => void exportsState.remove(id)}
        />

        <main className="tw:min-w-0 tw:flex-1 tw:overflow-hidden tw:bg-background">
          {data.showingSemantic ? (
            <SemanticSearchResults
              query={data.submittedSemanticQuery}
              results={data.semanticResults}
              loading={data.semanticLoading}
              error={data.semanticError}
              folderScopeLabel={data.crumbs[data.crumbs.length - 1]?.name ?? null}
              onBack={data.clearSemanticSearch}
              onRetry={() => void data.runSemanticSearch(data.submittedSemanticQuery)}
              onOpenDocument={data.openDocument}
            />
          ) : (
            <DocumentList
              rows={data.rows} loading={data.loading} loadError={data.loadError}
              onRetryLoad={() => void data.load()} viewMode={data.viewMode}
              filterType={data.filterType} onFilterTypeChange={data.setFilterType}
              filterQuery={data.filterQuery} onClearFilterQuery={() => data.setFilterQuery("")}
              sortField={data.sortField} sortDirection={data.sortDirection} onToggleSort={data.toggleSort}
              focusedRow={data.focusedRow} onFocusRow={data.focusRow}
              onOpenRow={data.openRow} onInspectRow={handleInspectRow}
              selectedItems={data.selectedItems} isSelected={data.isSelected}
              onToggleSelect={data.toggleSelect} onSelectRange={data.selectRange}
              onToggleSelectAll={data.toggleSelectAll} onClearSelection={data.clearSelection}
              onRenameFolder={dialogs.setRenameFolderTarget} onRenameDoc={dialogs.setRenameDocTarget}
              onMoveFolder={dialogs.setMoveFolderTarget} onMoveDoc={dialogs.setMoveDocTarget}
              onBulkMove={() => dialogs.setMoveBulkOpen(true)} onBulkDelete={data.requestBulkDelete}
              onDeleteFolder={data.requestDeleteFolder} onDeleteDoc={data.requestDeleteDocument}
              onDeleteWebClip={data.requestDeleteWebClip} onRemoveShared={data.requestRemoveFromShared}
              onShare={dialogs.setShareTarget} onCite={dialogs.setCiteDoc} onExport={dialogs.setExportDoc}
              onRetryProcessing={(id) => void data.retryUploadById(id)}
              onCancelProcessing={(id) => void data.cancelUploadById(id)}
              onDropFiles={(files) => void data.uploadFiles(files)}
              onUploadClick={() => filesInputRef.current?.click()}
              currentFolderLabel={folderLabel} isPhone={viewport.isPhone}
            />
          )}
        </main>

        <InspectorPanel
          open={inspectorOpen} isOverlay={viewport.isOverlay} isPhone={viewport.isPhone}
          onOpenChange={setInspector} doc={data.selectedDoc} webclip={data.selectedWebClip}
          onOpenDocument={data.openDocument} onCite={dialogs.setCiteDoc} onExport={dialogs.setExportDoc}
          onShare={dialogs.setShareTarget} onDeleteDoc={data.requestDeleteDocument}
          onRemoveSharedDoc={(doc) => data.requestRemoveFromShared("document", doc.id, doc.extracted_title || doc.title)}
          onDeleteWebClip={data.requestDeleteWebClip} onRetriedDocument={data.trackRetriedDocument}
          onRetryProcessing={(id) => void data.retryUploadById(id)}
          onCancelProcessing={(id) => void data.cancelUploadById(id)}
          sharesVersion={dialogs.sharesVersion}
        />
      </div>

      <LibraryDialogs data={data} dialogs={dialogs} onStartExport={handleStartExport} />

      <LibraryCommandPalette
        open={paletteOpen} onOpenChange={setPaletteOpen} folders={data.allTreeFolders}
        onSwitchView={data.switchView} onOpenFolder={(id) => data.openFolder(id, "home")}
        onUploadFiles={() => filesInputRef.current?.click()} onUploadFolder={() => folderInputRef.current?.click()}
        onNewFolder={() => dialogs.setCreateFolderOpen(true)}
        onSemanticSearch={(q) => void data.runSemanticSearch(q)}
        onFocusSearch={() => searchInputRef.current?.focus()}
        onToggleSidebar={() => setSidebar(!sidebarOpen)} onToggleInspector={() => setInspector(!inspectorOpen)}
        onConnectExtension={() => navigate("/connect-extension")}
        focusedRow={data.focusedRow} onMoveFocus={data.moveFocus}
        onOpenFocusedRow={() => data.focusedRow && data.openRow(data.focusedRow)} onEscape={handleEscape}
      />
    </div>
  );
}
