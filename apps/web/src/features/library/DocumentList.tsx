import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Ellipsis,
  ExternalLink,
  FileDown,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  Globe,
  Info,
  Loader2,
  Pencil,
  RotateCw,
  Share2,
  TextQuote,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { Tip } from "../../components/ui/tooltip";
import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import type { Document, Folder, WebClip } from "../../lib/api";
import { cn } from "../../lib/utils";
import {
  formatRelativeDate,
  isItemOwner,
  isItemShared,
  processingStatusLabel,
  rowKey,
  rowsEqual,
} from "./libraryUtils";
import {
  isReadable,
  placeholderItemsForView,
  stepOf,
  type UploadItem,
} from "./uploads/queue";
import { StepBar } from "./uploads/UploadTray";
import type {
  FilterType,
  Row,
  SelectionItem,
  SortDirection,
  SortField,
  ViewMode,
} from "./types";

const ALL_FILTER_PILLS: ReadonlyArray<{ id: FilterType; label: string }> = [
  { id: "all", label: "All" },
  { id: "recent", label: "Recent" },
  { id: "documents", label: "PDFs" },
  { id: "shared", label: "Shared" },
  { id: "webclips", label: "Web Clips" },
];

export interface DocumentListProps {
  rows: Row[];
  loading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  viewMode: ViewMode;
  currentFolderId: number | null;
  filterType: FilterType;
  onFilterTypeChange: (next: FilterType) => void;
  filterQuery: string;
  onClearFilterQuery: () => void;
  sortField: SortField;
  sortDirection: SortDirection;
  onToggleSort: (field: SortField) => void;
  focusedRow: Row | null;
  onFocusRow: (row: Row | null) => void;
  onOpenRow: (row: Row) => void;
  onOpenDocId: (docId: number) => void;
  onInspectRow: (row: Row) => void;
  selectedItems: SelectionItem[];
  isSelected: (kind: SelectionItem["kind"], id: number) => boolean;
  onToggleSelect: (kind: SelectionItem["kind"], id: number, index?: number) => void;
  onSelectRange: (index: number) => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onRenameFolder: (folder: Folder) => void;
  onRenameDoc: (doc: Document) => void;
  onMoveFolder: (folder: Folder) => void;
  onMoveDoc: (doc: Document) => void;
  onBulkMove: () => void;
  onBulkDelete: () => void;
  onDeleteFolder: (folder: Folder) => void;
  onDeleteDoc: (doc: Document) => void;
  onDeleteWebClip: (clip: WebClip) => void;
  onRemoveShared: (kind: "folder" | "document", id: number, label: string) => void;
  onShare: (target: { kind: "folder" | "document"; id: number; name: string; readOnly: boolean }) => void;
  onCite: (doc: Document) => void;
  onExport: (doc: Document) => void;
  onRetryProcessing: (docId: number) => void;
  onCancelProcessing: (docId: number) => void;
  onDropFiles: (files: File[]) => void;
  onUploadClick: () => void;
  currentFolderLabel: string;
  isPhone: boolean;
}

function SortIcon({
  field,
  activeField,
  direction,
}: {
  field: SortField;
  activeField: SortField;
  direction: SortDirection;
}) {
  if (field !== activeField) {
    return <ArrowUpDown className="size-3 opacity-35" aria-hidden />;
  }
  return direction === "asc" ? (
    <ArrowUp className="size-3 text-primary" aria-hidden />
  ) : (
    <ArrowDown className="size-3 text-primary" aria-hidden />
  );
}

function visibleFilterPills(viewMode: ViewMode) {
  if (viewMode === "webclips") {
    return ALL_FILTER_PILLS.filter((p) => p.id === "all" || p.id === "recent");
  }
  if (viewMode === "shared-with-me") {
    return ALL_FILTER_PILLS.filter(
      (p) => p.id === "all" || p.id === "recent" || p.id === "documents",
    );
  }
  if (viewMode === "home") {
    return ALL_FILTER_PILLS.filter((p) => p.id !== "webclips");
  }
  return ALL_FILTER_PILLS;
}

function PlaceholderRow({
  item,
  onOpen,
  onCancel,
}: {
  item: UploadItem;
  onOpen: () => void;
  onCancel: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const step = stepOf(item);
  const readable = isReadable(item);
  const label =
    item.phase === "uploading"
      ? item.size > 0
        ? step.label
        : `${step.label}…`
      : item.phase === "processing" && readable
        ? `${step.label} · Ready to read`
        : `${step.label}…`;

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await onCancel();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div
      role="row"
      data-testid="upload-placeholder-row"
      data-phase={item.phase}
      data-doc-id={item.docId ?? undefined}
      className="flex items-center gap-3 bg-muted/20 px-3 py-2.5 sm:grid sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,150px)_116px] sm:px-4 md:grid-cols-[20px_minmax(0,1fr)_minmax(0,170px)_60px_124px] xl:grid-cols-[20px_minmax(0,1fr)_minmax(0,200px)_64px_92px_124px]"
    >
      {/* Non-selectable spacer */}
      <div role="cell" className="hidden size-5 shrink-0 sm:block" aria-hidden />

      {/* Title (+ inline step & bar on phones) */}
      <div role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="shrink-0">
          <FileText className="size-4 text-muted-foreground" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-foreground" title={item.fileName}>
            {item.title}
          </div>
          <div className="mt-1 sm:hidden">
            <StepBar item={item} className="mt-0 max-w-44" />
            <div className="mt-1 truncate text-xs tabular-nums text-muted-foreground">{label}</div>
          </div>
        </div>
      </div>

      {/* Step label + small four-segment bar across the middle metadata columns */}
      <div
        role="cell"
        className="hidden min-w-0 sm:col-span-1 sm:block md:col-span-2 xl:col-span-3"
      >
        <div className="truncate text-xs tabular-nums text-muted-foreground" title={label}>
          {label}
        </div>
        <StepBar item={item} className="mt-1 max-w-40" />
      </div>

      {/* Open (once readable) + Cancel */}
      <div role="cell" className="flex shrink-0 items-center justify-end gap-1">
        {readable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpen}
            className="h-7 px-2 text-xs text-primary"
          >
            <ExternalLink className="size-3" aria-hidden />
            Open
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={cancelling}
          onClick={() => void handleCancel()}
          aria-label={`Cancel ${item.title}`}
          title="Cancel"
          className="size-7 text-muted-foreground hover:text-foreground"
        >
          {cancelling ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <X className="size-3.5" aria-hidden />
          )}
        </Button>
      </div>
    </div>
  );
}

export function DocumentList(props: DocumentListProps) {
  const { isDemo } = useUser();
  const { usage } = useUsage();
  const uploadQueue = useUploadQueue();
  const [draggingOver, setDraggingOver] = useState(false);

  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const pills = visibleFilterPills(props.viewMode);
  const allSelected = props.rows.length > 0 && props.selectedItems.length === props.rows.length;
  const someSelected = props.selectedItems.length > 0 && !allSelected;
  const canBulkMove = props.viewMode === "home" && !isDemo;

  const existingDocIds = useMemo(() => {
    const ids = new Set<number>();
    for (const r of props.rows) {
      if (r.kind === "doc") ids.add(r.doc.id);
    }
    return ids;
  }, [props.rows]);

  const placeholders = useMemo(
    () =>
      placeholderItemsForView(uploadQueue.items, {
        viewMode: props.viewMode,
        currentFolderId: props.currentFolderId,
        existingDocIds,
        filterType: props.filterType,
        filterQuery: props.filterQuery,
      }),
    [
      uploadQueue.items,
      props.viewMode,
      props.currentFolderId,
      existingDocIds,
      props.filterType,
      props.filterQuery,
    ],
  );

  const handleDragOver = (e: React.DragEvent) => {
    if (uploadsBlocked) return;
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!draggingOver) setDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    if (uploadsBlocked) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length) props.onDropFiles(files);
  };

  const renderMenuItems = (row: Row, asContext: boolean) => {
    const Item = asContext ? ContextMenuItem : DropdownMenuItem;
    const Sep = asContext ? ContextMenuSeparator : DropdownMenuSeparator;

    if (row.kind === "folder") {
      const f = row.folder;
      const owned = isItemOwner(f);
      return (
        <>
          <Item onSelect={() => props.onOpenRow(row)}>
            <FolderIcon aria-hidden />
            Open folder
          </Item>
          {owned && (
            <>
              <Sep />
              <Item disabled={isDemo} onSelect={() => props.onRenameFolder(f)}>
                <Pencil aria-hidden />
                Rename
              </Item>
              <Item disabled={isDemo} onSelect={() => props.onMoveFolder(f)}>
                <FolderInput aria-hidden />
                Move
              </Item>
              <Item
                disabled={isDemo}
                onSelect={() =>
                  props.onShare({ kind: "folder", id: f.id, name: f.name, readOnly: false })
                }
              >
                <Share2 aria-hidden />
                Share
              </Item>
              <Sep />
              <Item
                variant="destructive"
                disabled={isDemo}
                onSelect={() => props.onDeleteFolder(f)}
              >
                <Trash2 aria-hidden />
                Delete
              </Item>
            </>
          )}
          {!owned && (
            <>
              <Item
                onSelect={() =>
                  props.onShare({ kind: "folder", id: f.id, name: f.name, readOnly: true })
                }
              >
                <Share2 aria-hidden />
                Shared with
              </Item>
              <Sep />
              <Item
                variant="destructive"
                disabled={isDemo}
                onSelect={() => props.onRemoveShared("folder", f.id, f.name)}
              >
                <Trash2 aria-hidden />
                Remove from shared
              </Item>
            </>
          )}
        </>
      );
    }

    if (row.kind === "webclip") {
      const clip = row.clip;
      return (
        <>
          <Item onSelect={() => props.onOpenRow(row)}>
            <ExternalLink aria-hidden />
            Open URL
          </Item>
          <Item onSelect={() => props.onInspectRow(row)}>
            <Info aria-hidden />
            Details
          </Item>
          <Sep />
          <Item
            variant="destructive"
            disabled={isDemo}
            onSelect={() => props.onDeleteWebClip(clip)}
          >
            <Trash2 aria-hidden />
            Delete
          </Item>
        </>
      );
    }

    const doc = row.doc;
    const owned = isItemOwner(doc);
    const label = doc.extracted_title || doc.title;
    return (
      <>
        <Item onSelect={() => props.onOpenRow(row)}>
          <FileText aria-hidden />
          Open PDF
        </Item>
        <Item onSelect={() => props.onInspectRow(row)}>
          <Info aria-hidden />
          Details
        </Item>
        <Sep />
        <Item onSelect={() => props.onCite(doc)}>
          <TextQuote aria-hidden />
          Cite
        </Item>
        <Item onSelect={() => props.onExport(doc)}>
          <FileDown aria-hidden />
          Export PDF
        </Item>
        <Item
          disabled={owned && isDemo}
          onSelect={() =>
            props.onShare({ kind: "document", id: doc.id, name: label, readOnly: !owned })
          }
        >
          <Share2 aria-hidden />
          {owned ? "Share" : "Shared with"}
        </Item>
        {owned && (
          <>
            <Sep />
            <Item disabled={isDemo} onSelect={() => props.onRenameDoc(doc)}>
              <Pencil aria-hidden />
              Rename
            </Item>
            <Item disabled={isDemo} onSelect={() => props.onMoveDoc(doc)}>
              <FolderInput aria-hidden />
              Move
            </Item>
          </>
        )}
        <Sep />
        {owned ? (
          <Item
            variant="destructive"
            disabled={isDemo}
            onSelect={() => props.onDeleteDoc(doc)}
          >
            <Trash2 aria-hidden />
            Delete
          </Item>
        ) : (
          <Item
            variant="destructive"
            disabled={isDemo}
            onSelect={() => props.onRemoveShared("document", doc.id, label)}
          >
            <Trash2 aria-hidden />
            Remove from shared
          </Item>
        )}
      </>
    );
  };

  return (
    <div
      className="relative flex h-full min-w-0 flex-col overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop overlay */}
      {draggingOver && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-background/90 backdrop-blur-xs"
        >
          <Upload className="size-7 text-primary" aria-hidden />
          <p className="text-sm font-medium text-foreground">
            Drop PDFs to upload into {props.currentFolderLabel}
          </p>
        </div>
      )}

      {/* Filter pills + item count */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        <div
          role="group"
          aria-label="Filter items"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto sm:gap-1"
        >
          {pills.map((pill) => {
            const active = props.filterType === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => props.onFilterTypeChange(pill.id)}
                className={cn(
                  " shrink-0 rounded-full px-2 py-1 text-xs font-medium transition-colors sm:px-2.5",
                  active
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
            {props.loading
              ? ""
              : `${props.rows.length} ${props.rows.length === 1 ? "item" : "items"}`}
          </span>

          {/* Compact sort menu on phones where table column headers are hidden */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Sort items"
                className="h-7 px-2 text-xs text-muted-foreground sm:hidden"
              >
                <ArrowUpDown className="size-3.5" aria-hidden />
                Sort
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => props.onToggleSort("title")}>
                Title
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => props.onToggleSort("author")}>
                Author
              </DropdownMenuItem>
              {props.viewMode !== "webclips" && (
                <DropdownMenuItem onSelect={() => props.onToggleSort("year")}>
                  Year
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => props.onToggleSort("date_added")}>
                Date added
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Scrollable hairline-divided list */}
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            props.onFocusRow(null);
            props.onClearSelection();
          }
        }}
      >
        {props.loading ? (
          <div className="divide-y divide-border" aria-busy aria-label="Loading library">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-4 rounded" />
                <Skeleton className="size-4 rounded" />
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="ml-auto hidden h-3.5 w-28 sm:block" />
                <Skeleton className="hidden h-3.5 w-12 md:block" />
              </div>
            ))}
          </div>
        ) : props.loadError ? (
          <div className="mx-auto max-w-sm px-4 py-16 text-center">
            <AlertCircle className="mx-auto size-6 text-destructive" aria-hidden />
            <p role="alert" className="mt-2 text-sm text-foreground">
              {props.loadError}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={props.onRetryLoad}
              className="mt-3"
            >
              <RotateCw className="size-3.5" aria-hidden />
              Retry
            </Button>
          </div>
        ) : props.rows.length === 0 && placeholders.length === 0 ? (
          <div className="mx-auto max-w-sm px-4 py-16 text-center">
            {props.filterQuery.trim() || props.filterType !== "all" ? (
              <>
                <p className="text-sm font-medium text-foreground">No matching items</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Try clearing your filter or switching to Semantic search.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    props.onClearFilterQuery();
                    props.onFilterTypeChange("all");
                  }}
                  className="mt-4"
                >
                  Clear filters
                </Button>
              </>
            ) : props.viewMode === "shared-with-me" ? (
              <>
                <p className="text-sm font-medium text-foreground">
                  Nothing shared with you yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Papers and folders others share with your account will appear here.
                </p>
              </>
            ) : props.viewMode === "webclips" ? (
              <>
                <p className="text-sm font-medium text-foreground">No web clips yet</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use the PaperPal Chrome extension to clip articles into your library.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-foreground">This folder is empty</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {isDemo
                    ? "No items in this view."
                    : uploadsBlocked
                      ? usage?.uploads.message || "Uploads are currently paused."
                      : "Drop PDFs here or upload papers to start reading and annotating."}
                </p>
                {!uploadsBlocked && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={props.onUploadClick}
                    className="mt-4"
                  >
                    <Upload className="size-3.5" aria-hidden />
                    Upload PDFs
                  </Button>
                )}
              </>
            )}
          </div>
        ) : (
          <div role="table" aria-label="Library items" className="min-w-0">
            {/* Sticky column header (hidden on phones) */}
            <div
              role="row"
              className="sticky top-0 z-10 hidden items-center gap-3 border-b border-border bg-background/95 px-4 py-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase backdrop-blur-xs sm:grid sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,150px)_116px] md:grid-cols-[20px_minmax(0,1fr)_minmax(0,170px)_60px_124px] xl:grid-cols-[20px_minmax(0,1fr)_minmax(0,200px)_64px_92px_124px]"
            >
              <div role="columnheader" className="flex items-center justify-center">
                <Checkbox
                  aria-label="Select all items"
                  disabled={props.rows.length === 0}
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={props.onToggleSelectAll}
                />
              </div>
              <button
                type="button"
                role="columnheader"
                onClick={() => props.onToggleSort("title")}
                className="inline-flex items-center gap-1 text-left uppercase hover:text-foreground"
              >
                Title
                <SortIcon
                  field="title"
                  activeField={props.sortField}
                  direction={props.sortDirection}
                />
              </button>
              <button
                type="button"
                role="columnheader"
                onClick={() =>
                  props.onToggleSort(props.viewMode === "webclips" ? "domain" : "author")
                }
                className="inline-flex items-center gap-1 text-left uppercase hover:text-foreground"
              >
                {props.viewMode === "webclips" ? "Source" : "Author"}
                <SortIcon
                  field={props.viewMode === "webclips" ? "domain" : "author"}
                  activeField={props.sortField}
                  direction={props.sortDirection}
                />
              </button>
              <button
                type="button"
                role="columnheader"
                onClick={() => props.onToggleSort("year")}
                className="hidden items-center gap-1 text-left uppercase hover:text-foreground md:inline-flex"
              >
                Year
                <SortIcon
                  field="year"
                  activeField={props.sortField}
                  direction={props.sortDirection}
                />
              </button>
              <button
                type="button"
                role="columnheader"
                onClick={() => props.onToggleSort("date_added")}
                className="hidden items-center gap-1 text-left uppercase hover:text-foreground xl:inline-flex"
              >
                Added
                <SortIcon
                  field="date_added"
                  activeField={props.sortField}
                  direction={props.sortDirection}
                />
              </button>
              <div role="columnheader" className="text-right">
                <span className="sr-only">Actions</span>
              </div>
            </div>

            {/* Rows */}
            <div role="rowgroup" className="divide-y divide-border">
              {placeholders.map((item) => (
                <PlaceholderRow
                  key={`upload:${item.key}`}
                  item={item}
                  onOpen={() => item.docId !== null && props.onOpenDocId(item.docId)}
                  onCancel={() => void uploadQueue.cancel(item.key)}
                />
              ))}
              {props.rows.map((row, idx) => {
                const key = rowKey(row);
                const id =
                  row.kind === "folder"
                    ? row.folder.id
                    : row.kind === "doc"
                      ? row.doc.id
                      : row.clip.id;
                const selected = props.isSelected(row.kind, id);
                const focused = rowsEqual(props.focusedRow, row);

                const title =
                  row.kind === "folder"
                    ? row.folder.name
                    : row.kind === "doc"
                      ? row.doc.extracted_title || row.doc.title
                      : row.clip.title || row.clip.domain;

                const secondaryCol =
                  row.kind === "folder"
                    ? `${row.folder.documents_count + row.folder.children_count} ${
                        row.folder.documents_count + row.folder.children_count === 1
                          ? "item"
                          : "items"
                      }`
                    : row.kind === "doc"
                      ? row.doc.author || "—"
                      : row.clip.domain || row.clip.author || "—";

                const yearCol =
                  row.kind === "doc" && row.doc.publication_year
                    ? String(row.doc.publication_year)
                    : "—";

                const createdIso =
                  row.kind === "folder"
                    ? row.folder.created_at
                    : row.kind === "doc"
                      ? row.doc.created_at
                      : row.clip.created_at;

                const shared = row.kind !== "webclip" && isItemShared(row.kind === "folder" ? row.folder : row.doc);
                const docStatus = row.kind === "doc" ? row.doc.processing_status : undefined;
                const isProcessing = Boolean(
                  docStatus && docStatus !== "completed" && docStatus !== "failed",
                );
                const isFailed = docStatus === "failed";

                return (
                  <ContextMenu key={key}>
                    <ContextMenuTrigger asChild>
                      <div
                        role="row"
                        data-row-key={key}
                        data-focused={focused ? "true" : undefined}
                        aria-selected={selected || focused}
                        onClick={(e) => {
                          if (!e.currentTarget.contains(e.target as Node)) {
                            return;
                          }
                          if (
                            (e.target as HTMLElement).closest(
                              "button, a, [role=checkbox], [role=menuitem], [role=menu]",
                            )
                          ) {
                            return;
                          }
                          if (e.shiftKey) {
                            props.onSelectRange(idx);
                            return;
                          }
                          if (e.ctrlKey || e.metaKey || props.selectedItems.length > 0) {
                            props.onToggleSelect(row.kind, id, idx);
                            return;
                          }
                          if (props.isPhone && row.kind === "folder") {
                            props.onOpenRow(row);
                            return;
                          }
                          props.onFocusRow(row);
                          if (row.kind !== "folder") {
                            props.onInspectRow(row);
                          }
                        }}
                        onDoubleClick={(e) => {
                          if (!e.currentTarget.contains(e.target as Node)) {
                            return;
                          }
                          if (
                            (e.target as HTMLElement).closest(
                              "button, a, [role=checkbox], [role=menuitem], [role=menu]",
                            )
                          ) {
                            return;
                          }
                          props.onOpenRow(row);
                        }}
                        className={cn(
                          "group flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors sm:grid sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,150px)_116px] sm:px-4 md:grid-cols-[20px_minmax(0,1fr)_minmax(0,170px)_60px_124px] xl:grid-cols-[20px_minmax(0,1fr)_minmax(0,200px)_64px_92px_124px]",
                          selected
                            ? "bg-primary/[0.08]"
                            : focused
                              ? "bg-accent/70"
                              : "hover:bg-accent/45",
                        )}
                      >
                        {/* Checkbox */}
                        <div
                          role="cell"
                          className={cn(
                            "flex shrink-0 items-center justify-center transition-opacity",
                            selected || props.selectedItems.length > 0
                              ? "opacity-100"
                              : "opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
                          )}
                        >
                          <Checkbox
                            aria-label={`Select ${title}`}
                            checked={selected}
                            onCheckedChange={() => props.onToggleSelect(row.kind, id, idx)}
                          />
                        </div>

                        {/* Title + status/shared pills + mobile metadata */}
                        <div role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="shrink-0">
                            {row.kind === "folder" ? (
                              <FolderIcon
                                className="size-4 text-amber-600/85 dark:text-amber-400/85"
                                aria-hidden
                              />
                            ) : row.kind === "doc" ? (
                              <FileText className="size-4 text-muted-foreground" aria-hidden />
                            ) : (
                              <Globe className="size-4 text-muted-foreground" aria-hidden />
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-foreground">
                                {title}
                              </span>

                              {shared && (
                                <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                                  Shared
                                </Badge>
                              )}

                              {isProcessing && row.kind === "doc" && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                                  <Loader2 className="size-3 animate-spin" aria-hidden />
                                  {processingStatusLabel(row.doc.processing_status)}
                                  {!isDemo && isItemOwner(row.doc) && (
                                    <button
                                      type="button"
                                      aria-label={`Cancel processing ${title}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onCancelProcessing(row.doc.id);
                                      }}
                                      className="ml-0.5 rounded-full hover:bg-primary/20"
                                    >
                                      <X className="size-2.5" aria-hidden />
                                    </button>
                                  )}
                                </span>
                              )}

                              {isFailed && row.kind === "doc" && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
                                  <AlertCircle className="size-3" aria-hidden />
                                  Failed
                                  {isItemOwner(row.doc) && (
                                    <button
                                      type="button"
                                      aria-label={`Retry processing ${title}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onRetryProcessing(row.doc.id);
                                      }}
                                      className="ml-1 underline hover:no-underline"
                                    >
                                      Retry
                                    </button>
                                  )}
                                </span>
                              )}
                            </div>

                            {/* Compact metadata subtitle on phones */}
                            <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground sm:hidden">
                              {secondaryCol !== "—" ? (
                                <span className="truncate">{secondaryCol}</span>
                              ) : (
                                <span className="tabular-nums">{formatRelativeDate(createdIso)}</span>
                              )}
                              {row.kind === "doc" && row.doc.publication_year && (
                                <>
                                  <span aria-hidden>·</span>
                                  <span className="shrink-0 tabular-nums">
                                    {row.doc.publication_year}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Author / Source / Item count */}
                        <div
                          role="cell"
                          className="hidden truncate text-xs text-muted-foreground sm:block"
                        >
                          {secondaryCol}
                        </div>

                        {/* Year */}
                        <div
                          role="cell"
                          className="hidden text-xs tabular-nums text-muted-foreground md:block"
                        >
                          {yearCol}
                        </div>

                        {/* Date added */}
                        <div
                          role="cell"
                          className="hidden truncate text-xs tabular-nums text-muted-foreground xl:block"
                        >
                          {formatRelativeDate(createdIso)}
                        </div>

                        {/* Hover/focus inline quick actions + row menu */}
                        <div
                          role="cell"
                          className="flex shrink-0 items-center justify-end gap-0.5"
                        >
                          {row.kind === "doc" && (
                            <div className="hidden items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 sm:flex">
                              <Tip label="Open PDF">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Open ${title}`}
                                  onClick={() => props.onOpenRow(row)}
                                  className="size-7 text-muted-foreground hover:text-foreground"
                                >
                                  <FileText className="size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                              <Tip label="Cite">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Cite ${title}`}
                                  onClick={() => props.onCite(row.doc)}
                                  className="size-7 text-muted-foreground hover:text-foreground"
                                >
                                  <TextQuote className="size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                              <Tip
                                label={
                                  isItemOwner(row.doc)
                                    ? isDemo
                                      ? "Sharing is disabled in demo"
                                      : "Share"
                                    : "Shared with"
                                }
                              >
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled={isItemOwner(row.doc) && isDemo}
                                  aria-label={`Share ${title}`}
                                  onClick={() =>
                                    props.onShare({
                                      kind: "document",
                                      id: row.doc.id,
                                      name: title,
                                      readOnly: !isItemOwner(row.doc),
                                    })
                                  }
                                  className="size-7 text-muted-foreground hover:text-foreground"
                                >
                                  <Share2 className="size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                            </div>
                          )}

                          {row.kind === "webclip" && (
                            <div className="hidden items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 sm:flex">
                              <Tip label="Open URL">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Open ${title}`}
                                  onClick={() => props.onOpenRow(row)}
                                  className="size-7 text-muted-foreground hover:text-foreground"
                                >
                                  <ExternalLink className="size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                            </div>
                          )}

                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`More actions for ${title}`}
                                className="size-7 text-muted-foreground hover:text-foreground"
                              >
                                <Ellipsis className="size-4" aria-hidden />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              {renderMenuItems(row, false)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent>{renderMenuItems(row, true)}</ContextMenuContent>
                  </ContextMenu>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Floating bottom Bulk Action Bar */}
      {props.selectedItems.length > 0 && (
        <div
          role="toolbar"
          aria-label="Bulk actions"
          data-testid="bulk-action-bar"
          className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4"
        >
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-popover px-3.5 py-1.5 text-sm shadow-lg">
            <span className="text-xs font-medium tabular-nums text-foreground">
              {props.selectedItems.length} selected
            </span>
            <span className="h-3.5 w-px bg-border" aria-hidden />
            {canBulkMove && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={props.onBulkMove}
                className="h-7 px-2.5 text-xs"
              >
                <FolderInput className="size-3.5" aria-hidden />
                Move
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDemo}
              onClick={props.onBulkDelete}
              className="h-7 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
              {props.viewMode === "shared-with-me" ? "Remove" : "Delete"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Clear selection"
              onClick={props.onClearSelection}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
