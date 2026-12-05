import { useRef, useState, type RefObject } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Compass,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderTree as FolderTreeIcon,
  FolderUp,
  Loader2,
  Puzzle,
  RotateCw,
  Rows2,
  Rows3,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { Tip } from "../../components/ui/tooltip";
import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import { useOptionalGuide } from "../guide/GuideContext";
import type { IndexDocument, IndexFolder, IndexWebClip } from "../../lib/api";
import { cn } from "../../lib/utils";
import { ContinueReadingStrip } from "./ContinueReadingStrip";
import { DocumentRow } from "./DocumentRow";
import { FolderRow } from "./FolderRow";
import {
  folderPathLabel,
  type FolderTrees,
  type HighlightRange,
  type LibraryRoute,
  type LibrarySort,
  type LibraryTypeFilter,
} from "./libraryIndex";
import { misdirectedRowClick, rowKey, type RowClick } from "./libraryUtils";
import type { LibraryDensity, LibraryRow } from "./types";
import { isReadable, stepOf, type UploadItem } from "./uploads/queue";
import { StepBar } from "./uploads/UploadTray";
import { WebClipRow } from "./WebClipRow";

// Controls inside a row that handle their own clicks (the rows ignore clicks on them too).
const ROW_CONTROL_SELECTOR = "button, a, [role=checkbox], [role=menuitem], [role=menu]";

export interface DocumentListProps {
  route: LibraryRoute;
  rows: readonly LibraryRow[];
  placeholders: readonly UploadItem[];
  trees: FolderTrees;
  loading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  continueReading: { items: IndexDocument[]; total: number } | null;
  sort: LibrarySort;
  onSortChange: (next: LibrarySort) => void;
  density: LibraryDensity;
  onDensityChange: (next: LibraryDensity) => void;
  includeSubfolders: boolean;
  hasSubfolders: boolean;
  onToggleSubfolders: () => void;
  typeFilter: LibraryTypeFilter;
  hasArticles: boolean;
  onTypeFilterChange: (next: LibraryTypeFilter) => void;
  retryableAttentionCount: number;
  onRetryAllAttention: () => void;
  // Unified global search state
  searchQuery: string;
  isSearching: boolean;
  searchFolderRanges?: ReadonlyMap<number, readonly HighlightRange[]>;
  searchDocRanges?: ReadonlyMap<
    number,
    { title: readonly HighlightRange[]; author: readonly HighlightRange[] }
  >;
  searchClipRanges?: ReadonlyMap<
    number,
    { title: readonly HighlightRange[]; author: readonly HighlightRange[] }
  >;
  scopeFolderName: string | null;
  inFolderScope: boolean;
  onToggleFolderScope: () => void;
  searchActiveIndex: number;
  onRunSemanticSearch: () => void;
  onClearSearch: () => void;
  // Selection & focus
  listContainerRef: RefObject<HTMLDivElement | null>;
  focusedKey: string | null;
  selectedKeys: ReadonlySet<string>;
  ownedSelectedCount: number;
  sharedSelectedCount: number;
  onFocusRow: (key: string | null) => void;
  onPreviewRow: (key: string) => void;
  onToggleSelect: (key: string, index?: number) => void;
  onSelectRange: (index: number) => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  // Row actions
  fromPath: string;
  onOpenFolder: (folderId: number) => void;
  onOpenDoc: (docId: number) => void;
  onOpenWebClip: (clipId: number) => void;
  onInspectFolder: (folder: IndexFolder) => void;
  onInspectDoc: (doc: IndexDocument) => void;
  onInspectWebClip: (clip: IndexWebClip) => void;
  onNewSubfolder: (folder: IndexFolder) => void;
  onRenameFolder: (folder: IndexFolder) => void;
  onRenameDoc: (doc: IndexDocument) => void;
  onRenameWebClip: (clip: IndexWebClip) => void;
  onMoveFolder: (folder: IndexFolder) => void;
  onMoveDoc: (doc: IndexDocument) => void;
  onMoveWebClip: (clip: IndexWebClip) => void;
  onBulkMove: () => void;
  onBulkDelete: () => void;
  onDeleteFolder: (folder: IndexFolder) => void;
  onDeleteDoc: (doc: IndexDocument) => void;
  onDeleteWebClip: (clip: IndexWebClip) => void;
  onRemoveShared: (kind: "folder" | "document" | "web_clip", id: number, label: string) => void;
  onShare: (target: { kind: "folder" | "document"; id: number; name: string; readOnly: boolean }) => void;
  onCite: (doc: IndexDocument) => void;
  onCiteWebClip: (clip: IndexWebClip) => void;
  onExport: (doc: IndexDocument) => void;
  onRetryProcessing: (docId: number) => void;
  onCancelProcessing: (docId: number) => void;
  onDropFiles: (files: File[]) => void;
  onUploadClick: () => void;
  /** Opens the Chrome extension popover (or Settings → Extension on phones). */
  onConnectExtension?: () => void;
  onUploadFolderClick?: () => void;
  isLibraryEmpty?: boolean;
  flagshipDocId?: number | null;
  currentFolderLabel: string;
  isPhone: boolean;
}

type SortGroup = "added" | "title" | "author" | "year" | "read";

function sortGroupOf(sort: LibrarySort): { group: SortGroup; desc: boolean } {
  switch (sort) {
    case "-added":
      return { group: "added", desc: true };
    case "added":
      return { group: "added", desc: false };
    case "title":
      return { group: "title", desc: false };
    case "-title":
      return { group: "title", desc: true };
    case "author":
      return { group: "author", desc: false };
    case "-author":
      return { group: "author", desc: true };
    case "year":
      return { group: "year", desc: false };
    case "-year":
      return { group: "year", desc: true };
    case "-read":
      return { group: "read", desc: true };
  }
}

function nextSortForGroup(current: LibrarySort, target: SortGroup): LibrarySort {
  const cur = sortGroupOf(current);
  if (target === "read") return "-read";
  if (cur.group === target) {
    switch (target) {
      case "added":
        return cur.desc ? "added" : "-added";
      case "title":
        return cur.desc ? "title" : "-title";
      case "author":
        return cur.desc ? "author" : "-author";
      case "year":
        return cur.desc ? "year" : "-year";
    }
  }
  switch (target) {
    case "added":
      return "-added";
    case "year":
      return "-year";
    case "title":
      return "title";
    case "author":
      return "author";
  }
}

function sortLabel(sort: LibrarySort): string {
  switch (sort) {
    case "-added":
    case "added":
      return "Date added";
    case "title":
    case "-title":
      return "Title";
    case "author":
    case "-author":
      return "Author";
    case "year":
    case "-year":
      return "Year";
    case "-read":
      return "Last read";
  }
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
      className="bg-muted/20"
    >
      <div className="grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5 @[680px]/library:grid-cols-[20px_minmax(0,1fr)_180px_116px] @[680px]/library:px-6">
        <div role="cell" className="size-5 shrink-0" aria-hidden />

        <div role="cell" className="flex min-w-0 items-center gap-2.5">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-foreground" title={item.fileName}>
              {item.title}
            </div>
            <div className="mt-1 @[680px]/library:hidden">
              <StepBar item={item} className="mt-0 max-w-44" />
              <div className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
                {label}
              </div>
            </div>
          </div>
        </div>

        <div role="cell" className="hidden min-w-0 @[680px]/library:block">
          <div className="truncate text-xs tabular-nums text-muted-foreground" title={label}>
            {label}
          </div>
          <StepBar item={item} className="mt-1 max-w-40" />
        </div>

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
    </div>
  );
}

export function DocumentList(props: DocumentListProps) {
  const { isDemo } = useUser();
  const { usage } = useUsage();
  const uploadQueue = useUploadQueue();
  const guide = useOptionalGuide();
  const [draggingOver, setDraggingOver] = useState(false);

  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const aiPaused = Boolean(usage && !usage.ai.enabled);

  const selectedCount = props.selectedKeys.size;
  const allSelected = props.rows.length > 0 && selectedCount === props.rows.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const showLocation =
    props.isSearching ||
    props.includeSubfolders ||
    props.route.kind === "recent" ||
    props.route.kind === "reading" ||
    props.route.kind === "attention";

  const showSubfoldersToggle =
    !props.isSearching &&
    (props.route.kind === "library" || props.route.kind === "folder") &&
    props.hasSubfolders;

  const showRetryAll =
    !props.isSearching &&
    props.route.kind === "attention" &&
    props.retryableAttentionCount > 0 &&
    !isDemo;

  const canBulkMove = props.ownedSelectedCount > 0 && !isDemo;
  const bulkRemoveOnly =
    props.ownedSelectedCount === 0 && props.sharedSelectedCount > 0;

  const activeSort = sortGroupOf(props.sort);

  // A double-click opens the row its first click landed on, even if the rows reflowed in between
  // (the first click can dock the inspector). The rows' own handlers do the rest.
  const firstRowClickRef = useRef<RowClick | null>(null);
  const rowKeyOf = (target: EventTarget | null): string | null => {
    const el = target as HTMLElement | null;
    if (!el?.closest || el.closest(ROW_CONTROL_SELECTOR)) return null;
    return el.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null;
  };
  const handleRowClickCapture = (e: React.MouseEvent) => {
    const key = rowKeyOf(e.target);
    if (!key) return;
    if (e.detail <= 1) {
      firstRowClickRef.current = { key, at: e.timeStamp };
    } else if (misdirectedRowClick(firstRowClickRef.current, key, e.timeStamp)) {
      e.stopPropagation(); // don't preview the neighbour
    }
  };
  const handleRowDoubleClickCapture = (e: React.MouseEvent) => {
    const key = rowKeyOf(e.target);
    const intended = key ? misdirectedRowClick(firstRowClickRef.current, key, e.timeStamp) : null;
    if (!intended) return;
    e.stopPropagation();
    const [kind, rawId] = intended.split(":");
    const id = Number(rawId);
    if (kind === "doc") props.onOpenDoc(id);
    else if (kind === "folder") props.onOpenFolder(id);
    else if (kind === "webclip") props.onOpenWebClip(id);
  };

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

  const sortOptions: ReadonlyArray<{ group: SortGroup; label: string }> = [
    ...(props.route.kind === "reading"
      ? [{ group: "read" as const, label: "Last read" }]
      : []),
    { group: "added", label: "Date added" },
    { group: "title", label: "Title" },
    { group: "author", label: "Author" },
    { group: "year", label: "Year" },
  ];

  const semanticRowButton = (
    <button
      id="search-option-semantic"
      type="button"
      role="option"
      data-testid="semantic-search-row"
      aria-selected={props.searchActiveIndex === 0}
      aria-disabled={aiPaused}
      disabled={aiPaused}
      onClick={() => {
        if (!aiPaused) props.onRunSemanticSearch();
      }}
      className={cn(
        "w-full border-b border-border text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55",
        props.searchActiveIndex === 0 ? "bg-accent/80" : "bg-muted/25 hover:bg-accent/55",
      )}
    >
      <div className="flex w-full items-center justify-between gap-3 px-3 py-2.5 @[680px]/library:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-sm text-foreground">
            <span className="text-muted-foreground">Search passages by meaning: </span>
            <span className="font-medium">&ldquo;{props.searchQuery.trim()}&rdquo;</span>
          </span>
          {props.inFolderScope && props.scopeFolderName && (
            <Badge variant="outline" className="hidden h-5 shrink-0 px-1.5 text-[10px] sm:inline-flex">
              in {props.scopeFolderName}
            </Badge>
          )}
        </div>
        {aiPaused ? (
          <Badge variant="outline" className="shrink-0 text-[10px] text-muted-foreground">
            AI paused
          </Badge>
        ) : (
          <kbd
            aria-hidden
            className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded border border-border bg-background px-1.5 text-[11px] font-medium text-muted-foreground"
          >
            <CornerDownLeft className="size-3" />
          </kbd>
        )}
      </div>
    </button>
  );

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

      {/* Scrollable container: Continue Reading strip + unified sticky header + rows */}
      <div
        ref={props.listContainerRef}
        className="min-h-0 flex-1 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            props.onFocusRow(null);
            props.onClearSelection();
          }
        }}
      >
        {/* Automatic root Continue Reading strip */}
        {!props.loading && !props.isSearching && props.continueReading && (
          <ContinueReadingStrip
            items={props.continueReading.items}
            total={props.continueReading.total}
            fromPath={props.fromPath}
          />
        )}

        {/* Unified list header bar */}
        <div className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-xs">
          <div className="flex w-full items-center justify-between gap-2 px-3 py-2 @[680px]/library:px-6">
            {/* Left: Select all + count + optional search folder scope chip */}
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className={cn(
                  "flex w-5 shrink-0 items-center justify-center transition-opacity",
                  !allSelected && !someSelected && "opacity-45 hover:opacity-100 focus-within:opacity-100",
                )}
              >
                <Checkbox
                  aria-label="Select all items"
                  disabled={props.rows.length === 0}
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={props.onToggleSelectAll}
                />
              </div>

              {!props.loading && (
                <span className="truncate text-xs tabular-nums text-muted-foreground">
                  {props.isSearching
                    ? `${props.rows.length} ${props.rows.length === 1 ? "match" : "matches"}`
                    : `${props.rows.length} ${props.rows.length === 1 ? "item" : "items"}`}
                </span>
              )}

              {props.isSearching && props.scopeFolderName && (
                <button
                  type="button"
                  aria-pressed={props.inFolderScope}
                  onClick={props.onToggleFolderScope}
                  className={cn(
                    "inline-flex max-w-[190px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                    props.inFolderScope
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <FolderIcon className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">Only in {props.scopeFolderName}</span>
                  {props.inFolderScope && <X className="size-2.5 shrink-0" aria-hidden />}
                </button>
              )}

              {!props.loading && props.hasArticles && (
                <div
                  role="group"
                  aria-label="Filter by item type"
                  data-testid="type-filter-pill"
                  className="inline-flex shrink-0 items-center rounded-full border border-border bg-muted/40 p-0.5 text-[11px]"
                >
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "papers", label: "Papers" },
                      { id: "articles", label: "Articles" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={props.typeFilter === opt.id}
                      onClick={() => props.onTypeFilterChange(opt.id)}
                      className={cn(
                        "rounded-full px-2 py-0.5 font-medium transition-colors",
                        props.typeFilter === opt.id
                          ? "bg-background text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Subfolders toggle, Retry all (Attention), Sort dropdown, Density toggle */}
            <div className="flex shrink-0 items-center gap-1">
              {showSubfoldersToggle && (
                <Button
                  type="button"
                  variant={props.includeSubfolders ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={props.includeSubfolders}
                  onClick={props.onToggleSubfolders}
                  className={cn(
                    "h-7 gap-1.5 px-2 text-xs",
                    props.includeSubfolders
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <FolderTreeIcon className="size-3.5" aria-hidden />
                  <span className="hidden @[440px]/library:inline">Subfolders</span>
                </Button>
              )}

              {showRetryAll && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={props.onRetryAllAttention}
                  className="h-7 gap-1.5 px-2.5 text-xs"
                >
                  <RotateCw className="size-3" aria-hidden />
                  Retry all
                </Button>
              )}

              {!props.isSearching && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Sort items"
                      className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <ArrowUpDown className="size-3.5" aria-hidden />
                      <span className="hidden @[420px]/library:inline">
                        {sortLabel(props.sort)}
                      </span>
                      <span className="@[420px]/library:hidden">Sort</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    {sortOptions.map((opt) => {
                      const isActive = activeSort.group === opt.group;
                      return (
                        <DropdownMenuItem
                          key={opt.group}
                          onSelect={() =>
                            props.onSortChange(nextSortForGroup(props.sort, opt.group))
                          }
                          className="justify-between"
                        >
                          <span className={cn(isActive && "font-medium text-foreground")}>
                            {opt.label}
                          </span>
                          {isActive &&
                            (activeSort.desc ? (
                              <ArrowDown className="size-3.5 text-primary" aria-hidden />
                            ) : (
                              <ArrowUp className="size-3.5 text-primary" aria-hidden />
                            ))}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <Tip
                label={
                  props.density === "compact"
                    ? "Switch to comfortable rows"
                    : "Switch to compact rows"
                }
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={
                    props.density === "compact"
                      ? "Switch to comfortable rows"
                      : "Switch to compact rows"
                  }
                  aria-pressed={props.density === "compact"}
                  onClick={() =>
                    props.onDensityChange(
                      props.density === "compact" ? "comfortable" : "compact",
                    )
                  }
                  className="size-7 text-muted-foreground hover:text-foreground"
                >
                  {props.density === "compact" ? (
                    <Rows2 className="size-3.5" aria-hidden />
                  ) : (
                    <Rows3 className="size-3.5" aria-hidden />
                  )}
                </Button>
              </Tip>
            </div>
          </div>
        </div>

        {/* Main body */}
        {props.loading ? (
          <div className="divide-y divide-border" aria-busy aria-label="Loading library">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="flex w-full items-center gap-3 px-3 py-3 @[680px]/library:px-6"
              >
                <Skeleton className="size-4 rounded" />
                <Skeleton className="size-4 rounded" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-2/5" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
                <Skeleton className="hidden h-3.5 w-12 @[680px]/library:block" />
                <Skeleton className="hidden h-3.5 w-16 @[680px]/library:block" />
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
        ) : (
          <div
            role="table"
            aria-label="Library items"
            data-guide="library-list"
            className={cn("min-w-0", selectedCount > 0 && "pb-16")}
          >
            {/* Pinned Semantic Search Row #0 during global search */}
            {props.isSearching &&
              (aiPaused ? (
                <Tip label={usage?.ai.message || "AI is paused right now"}>
                  <div>{semanticRowButton}</div>
                </Tip>
              ) : (
                semanticRowButton
              ))}

            {props.rows.length === 0 && props.placeholders.length === 0 ? (
              <div
                className={cn(
                  "mx-auto px-4 text-center",
                  !props.isSearching && props.route.kind === "library" && !isDemo && props.isLibraryEmpty
                    ? "max-w-lg py-12"
                    : "max-w-sm py-16",
                )}
              >
                {props.isSearching ? (
                  <>
                    <p className="text-sm font-medium text-foreground">
                      No matching titles or metadata
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {aiPaused
                        ? "Try a different keyword or clear your search."
                        : "Press Enter to search passages by meaning, or clear your search."}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {props.inFolderScope && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={props.onToggleFolderScope}
                        >
                          Search entire library
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={props.onClearSearch}
                      >
                        Clear search
                      </Button>
                    </div>
                  </>
                ) : props.route.kind === "shared" ? (
                  <>
                    <p className="text-sm font-medium text-foreground">
                      Nothing shared with you yet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Papers, articles, and folders others share with your account will appear here.
                    </p>
                  </>
                ) : props.route.kind === "recent" ? (
                  <>
                    <p className="text-sm font-medium text-foreground">No recently added items</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Papers and articles added or shared in the last 30 days will appear here.
                    </p>
                  </>
                ) : props.route.kind === "reading" ? (
                  <>
                    <p className="text-sm font-medium text-foreground">No papers in progress</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Open a paper and start reading — your reading position will appear here.
                    </p>
                  </>
                ) : props.route.kind === "attention" ? (
                  <>
                    <p className="text-sm font-medium text-foreground">Everything looks good</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      No failed, stuck, or AI-skipped items need attention right now.
                    </p>
                  </>
                ) : props.typeFilter !== "all" ? (
                  <>
                    <p className="text-sm font-medium text-foreground">
                      No {props.typeFilter === "articles" ? "articles" : "papers"} here
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => props.onTypeFilterChange("all")}
                      className="mt-3"
                    >
                      Show all items
                    </Button>
                  </>
                ) : props.route.kind === "library" && !isDemo && props.isLibraryEmpty ? (
                  <div
                    data-testid="empty-library-welcome"
                    className="mx-auto max-w-md rounded-2xl border border-dashed border-border/90 bg-muted/25 px-6 py-9 text-center"
                  >
                    <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <BookOpen className="size-5" aria-hidden />
                    </div>
                    <h2 className="mt-4 font-serif text-xl font-normal tracking-[-0.015em] text-foreground">
                      Your reading desk is ready
                    </h2>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      {uploadsBlocked
                        ? usage?.uploads.message || "Uploads are currently paused."
                        : "Drop PDFs anywhere on this page or upload a folder — PaperPal runs local OCR on scans, summarizes, and indexes every page for search."}
                    </p>
                    {!uploadsBlocked && (
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          data-guide="empty-upload"
                          onClick={props.onUploadClick}
                        >
                          <Upload className="size-3.5" aria-hidden />
                          Upload PDFs
                        </Button>
                        {props.onUploadFolderClick && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={props.onUploadFolderClick}
                          >
                            <FolderUp className="size-3.5" aria-hidden />
                            Upload folder
                          </Button>
                        )}
                      </div>
                    )}
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-border/70 pt-4 text-xs text-muted-foreground">
                      {props.onConnectExtension && (
                        <button
                          type="button"
                          onClick={props.onConnectExtension}
                          className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
                        >
                          <Puzzle className="size-3.5" aria-hidden />
                          Connect Chrome Extension
                        </button>
                      )}
                      {guide && guide.activeTrack === null && (
                        <button
                          type="button"
                          onClick={() => guide.startGuide("library")}
                          className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
                        >
                          <Compass className="size-3.5" aria-hidden />
                          Take a quick tour
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-sm font-medium text-foreground">
                      {props.route.kind === "library"
                        ? "Your library is empty"
                        : "This folder is empty"}
                    </p>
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
              <div
                role="rowgroup"
                className="divide-y divide-border/80"
                onClickCapture={handleRowClickCapture}
                onDoubleClickCapture={handleRowDoubleClickCapture}
              >
                {props.placeholders.map((item) => (
                  <PlaceholderRow
                    key={`upload:${item.key}`}
                    item={item}
                    onOpen={() => item.docId !== null && props.onOpenDoc(item.docId)}
                    onCancel={() => void uploadQueue.cancel(item.key)}
                  />
                ))}

                {props.rows.map((row, idx) => {
                  const key = rowKey(row);
                  const selected = props.selectedKeys.has(key);
                  const focused = props.focusedKey === key;
                  const searchActive =
                    props.isSearching && props.searchActiveIndex === idx + 1;
                  const optionId = props.isSearching ? `search-option-${idx + 1}` : undefined;

                  if (row.kind === "folder") {
                    const node = props.trees.nodeById.get(row.folder.id);
                    const parentPath =
                      props.isSearching && row.folder.parent !== null
                        ? folderPathLabel(row.folder.parent, props.trees.byId)
                        : undefined;
                    return (
                      <FolderRow
                        key={key}
                        folder={row.folder}
                        rowIndex={idx}
                        selected={selected}
                        focused={focused}
                        searchActive={searchActive}
                        optionId={optionId}
                        hasSelection={selectedCount > 0}
                        density={props.density}
                        isPhone={props.isPhone}
                        isDemo={isDemo}
                        subfoldersCount={node?.children.length ?? 0}
                        directDocCount={node?.directDocCount ?? 0}
                        totalDocCount={node?.totalDocCount ?? 0}
                        parentPathLabel={parentPath}
                        nameRanges={props.searchFolderRanges?.get(row.folder.id)}
                        onFocusRow={props.onFocusRow}
                        onPreviewRow={props.onPreviewRow}
                        onOpenFolder={props.onOpenFolder}
                        onInspectFolder={props.onInspectFolder}
                        onToggleSelect={props.onToggleSelect}
                        onSelectRange={props.onSelectRange}
                        onNewSubfolder={props.onNewSubfolder}
                        onRename={props.onRenameFolder}
                        onMove={props.onMoveFolder}
                        onShare={props.onShare}
                        onDelete={props.onDeleteFolder}
                        onRemoveShared={props.onRemoveShared}
                      />
                    );
                  }

                  if (row.kind === "webclip") {
                    const clipRanges = props.searchClipRanges?.get(row.clip.id);
                    const clipLocationLabel = showLocation
                      ? folderPathLabel(
                          row.clip.folder,
                          props.trees.byId,
                          row.clip.my_role === "owner" ? "My Library" : "Shared with me",
                        )
                      : "";
                    return (
                      <WebClipRow
                        key={key}
                        clip={row.clip}
                        rowIndex={idx}
                        selected={selected}
                        focused={focused}
                        searchActive={searchActive}
                        optionId={optionId}
                        hasSelection={selectedCount > 0}
                        density={props.density}
                        isPhone={props.isPhone}
                        isDemo={isDemo}
                        fromPath={props.fromPath}
                        showLocation={showLocation}
                        locationLabel={clipLocationLabel}
                        titleRanges={clipRanges?.title}
                        authorRanges={clipRanges?.author}
                        onFocusRow={props.onFocusRow}
                        onPreviewRow={props.onPreviewRow}
                        onOpenClip={props.onOpenWebClip}
                        onInspectClip={props.onInspectWebClip}
                        onToggleSelect={props.onToggleSelect}
                        onSelectRange={props.onSelectRange}
                        onCite={props.onCiteWebClip}
                        onRename={props.onRenameWebClip}
                        onMove={props.onMoveWebClip}
                        onDelete={props.onDeleteWebClip}
                        onRemoveShared={props.onRemoveShared}
                      />
                    );
                  }

                  const docRanges = props.searchDocRanges?.get(row.doc.id);
                  const locationLabel = showLocation
                    ? folderPathLabel(
                        row.doc.folder,
                        props.trees.byId,
                        row.doc.my_role === "owner" ? "My Library" : "Shared with me",
                      )
                    : "";

                  return (
                    <DocumentRow
                      key={key}
                      doc={row.doc}
                      rowIndex={idx}
                      selected={selected}
                      focused={focused}
                      searchActive={searchActive}
                      optionId={optionId}
                      hasSelection={selectedCount > 0}
                      density={props.density}
                      isPhone={props.isPhone}
                      isDemo={isDemo}
                      fromPath={props.fromPath}
                      showLocation={showLocation}
                      locationLabel={locationLabel}
                      showLastReadDate={props.route.kind === "reading" || props.sort === "-read"}
                      showAiSkippedBadge={props.route.kind === "attention"}
                      isFlagship={props.flagshipDocId === row.doc.id}
                      titleRanges={docRanges?.title}
                      authorRanges={docRanges?.author}
                      onFocusRow={props.onFocusRow}
                      onPreviewRow={props.onPreviewRow}
                      onOpenDoc={props.onOpenDoc}
                      onInspectDoc={props.onInspectDoc}
                      onToggleSelect={props.onToggleSelect}
                      onSelectRange={props.onSelectRange}
                      onCite={props.onCite}
                      onExport={props.onExport}
                      onShare={props.onShare}
                      onRename={props.onRenameDoc}
                      onMove={props.onMoveDoc}
                      onDelete={props.onDeleteDoc}
                      onRemoveShared={props.onRemoveShared}
                      onRetryProcessing={props.onRetryProcessing}
                      onCancelProcessing={props.onCancelProcessing}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating bottom Bulk Action Bar (works across every view) */}
      {selectedCount > 0 && (
        <div
          role="toolbar"
          aria-label="Bulk actions"
          data-testid="bulk-action-bar"
          className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4"
        >
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-popover px-3.5 py-1.5 text-sm shadow-lg">
            <span className="text-xs font-medium tabular-nums text-foreground">
              {selectedCount} selected
            </span>
            <span className="h-3.5 w-px bg-border" aria-hidden />
            {canBulkMove &&
              (props.sharedSelectedCount > 0 ? (
                <Tip
                  label={`Moves ${props.ownedSelectedCount} owned ${
                    props.ownedSelectedCount === 1 ? "item" : "items"
                  } (shared items stay in Shared with me)`}
                >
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
                </Tip>
              ) : (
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
              ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDemo}
              onClick={props.onBulkDelete}
              className="h-7 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
              {bulkRemoveOnly ? "Remove" : "Delete"}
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
