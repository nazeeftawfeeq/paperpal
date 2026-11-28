import { useState } from "react";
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
  Quote,
  RotateCw,
  Share2,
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
    return <ArrowUpDown className="tw:size-3 tw:opacity-35" aria-hidden />;
  }
  return direction === "asc" ? (
    <ArrowUp className="tw:size-3 tw:text-primary" aria-hidden />
  ) : (
    <ArrowDown className="tw:size-3 tw:text-primary" aria-hidden />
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

export function DocumentList(props: DocumentListProps) {
  const { isDemo } = useUser();
  const [draggingOver, setDraggingOver] = useState(false);

  const pills = visibleFilterPills(props.viewMode);
  const allSelected = props.rows.length > 0 && props.selectedItems.length === props.rows.length;
  const someSelected = props.selectedItems.length > 0 && !allSelected;
  const canBulkMove = props.viewMode === "home" && !isDemo;

  const handleDragOver = (e: React.DragEvent) => {
    if (isDemo) return;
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
    if (isDemo) return;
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
          <Quote aria-hidden />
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
      className="tw:relative tw:flex tw:h-full tw:min-w-0 tw:flex-col tw:overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop overlay */}
      {draggingOver && (
        <div
          aria-live="polite"
          className="tw:pointer-events-none tw:absolute tw:inset-2 tw:z-30 tw:flex tw:flex-col tw:items-center tw:justify-center tw:gap-2 tw:rounded-xl tw:border-2 tw:border-dashed tw:border-primary tw:bg-background/90 tw:backdrop-blur-xs"
        >
          <Upload className="tw:size-7 tw:text-primary" aria-hidden />
          <p className="tw:text-sm tw:font-medium tw:text-foreground">
            Drop PDFs to upload into {props.currentFolderLabel}
          </p>
        </div>
      )}

      {/* Filter pills + item count */}
      <div className="tw:flex tw:shrink-0 tw:items-center tw:justify-between tw:gap-2 tw:border-b tw:border-border tw:px-3 tw:py-2 tw:sm:px-4">
        <div
          role="group"
          aria-label="Filter items"
          className="tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-0.5 tw:overflow-x-auto tw:sm:gap-1"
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
                  "pp-compact tw:shrink-0 tw:rounded-full tw:px-2 tw:py-1 tw:text-xs tw:font-medium tw:transition-colors tw:sm:px-2.5",
                  active
                    ? "tw:bg-foreground tw:text-background"
                    : "tw:text-muted-foreground tw:hover:bg-accent tw:hover:text-foreground",
                )}
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-2">
          <span className="tw:hidden tw:text-xs tw:tabular-nums tw:text-muted-foreground tw:sm:inline">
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
                className="pp-compact tw:h-7 tw:px-2 tw:text-xs tw:text-muted-foreground tw:sm:hidden"
              >
                <ArrowUpDown className="tw:size-3.5" aria-hidden />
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
        className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            props.onFocusRow(null);
            props.onClearSelection();
          }
        }}
      >
        {props.loading ? (
          <div className="tw:divide-y tw:divide-border" aria-busy aria-label="Loading library">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="tw:flex tw:items-center tw:gap-3 tw:px-4 tw:py-3">
                <Skeleton className="tw:size-4 tw:rounded" />
                <Skeleton className="tw:size-4 tw:rounded" />
                <Skeleton className="tw:h-4 tw:w-2/5" />
                <Skeleton className="tw:ml-auto tw:hidden tw:h-3.5 tw:w-28 tw:sm:block" />
                <Skeleton className="tw:hidden tw:h-3.5 tw:w-12 tw:md:block" />
              </div>
            ))}
          </div>
        ) : props.loadError ? (
          <div className="tw:mx-auto tw:max-w-sm tw:px-4 tw:py-16 tw:text-center">
            <AlertCircle className="tw:mx-auto tw:size-6 tw:text-destructive" aria-hidden />
            <p role="alert" className="tw:mt-2 tw:text-sm tw:text-foreground">
              {props.loadError}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={props.onRetryLoad}
              className="tw:mt-3"
            >
              <RotateCw className="tw:size-3.5" aria-hidden />
              Retry
            </Button>
          </div>
        ) : props.rows.length === 0 ? (
          <div className="tw:mx-auto tw:max-w-sm tw:px-4 tw:py-16 tw:text-center">
            {props.filterQuery.trim() || props.filterType !== "all" ? (
              <>
                <p className="tw:text-sm tw:font-medium tw:text-foreground">No matching items</p>
                <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">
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
                  className="tw:mt-4"
                >
                  Clear filters
                </Button>
              </>
            ) : props.viewMode === "shared-with-me" ? (
              <>
                <p className="tw:text-sm tw:font-medium tw:text-foreground">
                  Nothing shared with you yet
                </p>
                <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">
                  Papers and folders others share with your account will appear here.
                </p>
              </>
            ) : props.viewMode === "webclips" ? (
              <>
                <p className="tw:text-sm tw:font-medium tw:text-foreground">No web clips yet</p>
                <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">
                  Use the PaperPal Chrome extension to clip articles into your library.
                </p>
              </>
            ) : (
              <>
                <p className="tw:text-sm tw:font-medium tw:text-foreground">This folder is empty</p>
                <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">
                  {isDemo
                    ? "No items in this view."
                    : "Drop PDFs here or upload papers to start reading and annotating."}
                </p>
                {!isDemo && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={props.onUploadClick}
                    className="tw:mt-4"
                  >
                    <Upload className="tw:size-3.5" aria-hidden />
                    Upload PDFs
                  </Button>
                )}
              </>
            )}
          </div>
        ) : (
          <div role="table" aria-label="Library items" className="tw:min-w-0">
            {/* Sticky column header (hidden on phones) */}
            <div
              role="row"
              className="tw:sticky tw:top-0 tw:z-10 tw:hidden tw:items-center tw:gap-3 tw:border-b tw:border-border tw:bg-background/95 tw:px-4 tw:py-2 tw:text-[11px] tw:font-medium tw:tracking-wider tw:text-muted-foreground tw:uppercase tw:backdrop-blur-xs tw:sm:grid tw:sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,150px)_116px] tw:md:grid-cols-[20px_minmax(0,1fr)_minmax(0,170px)_60px_124px] tw:xl:grid-cols-[20px_minmax(0,1fr)_minmax(0,200px)_64px_92px_124px]"
            >
              <div role="columnheader" className="tw:flex tw:items-center tw:justify-center">
                <Checkbox
                  aria-label="Select all items"
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={props.onToggleSelectAll}
                />
              </div>
              <button
                type="button"
                role="columnheader"
                onClick={() => props.onToggleSort("title")}
                className="pp-compact tw:inline-flex tw:items-center tw:gap-1 tw:text-left tw:uppercase tw:hover:text-foreground"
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
                className="pp-compact tw:inline-flex tw:items-center tw:gap-1 tw:text-left tw:uppercase tw:hover:text-foreground"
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
                className="pp-compact tw:hidden tw:items-center tw:gap-1 tw:text-left tw:uppercase tw:hover:text-foreground tw:md:inline-flex"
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
                className="pp-compact tw:hidden tw:items-center tw:gap-1 tw:text-left tw:uppercase tw:hover:text-foreground tw:xl:inline-flex"
              >
                Added
                <SortIcon
                  field="date_added"
                  activeField={props.sortField}
                  direction={props.sortDirection}
                />
              </button>
              <div role="columnheader" className="tw:text-right">
                <span className="tw:sr-only">Actions</span>
              </div>
            </div>

            {/* Rows */}
            <div role="rowgroup" className="tw:divide-y tw:divide-border">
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
                          if ((e.target as HTMLElement).closest("button, a, [role=checkbox]")) {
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
                          if ((e.target as HTMLElement).closest("button, a, [role=checkbox]")) {
                            return;
                          }
                          props.onOpenRow(row);
                        }}
                        className={cn(
                          "tw:group tw:flex tw:cursor-pointer tw:items-center tw:gap-3 tw:px-3 tw:py-2.5 tw:transition-colors tw:sm:grid tw:sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,150px)_116px] tw:sm:px-4 tw:md:grid-cols-[20px_minmax(0,1fr)_minmax(0,170px)_60px_124px] tw:xl:grid-cols-[20px_minmax(0,1fr)_minmax(0,200px)_64px_92px_124px]",
                          selected
                            ? "tw:bg-primary/[0.08]"
                            : focused
                              ? "tw:bg-accent/70"
                              : "tw:hover:bg-accent/45",
                        )}
                      >
                        {/* Checkbox */}
                        <div
                          role="cell"
                          className={cn(
                            "tw:flex tw:shrink-0 tw:items-center tw:justify-center tw:transition-opacity",
                            selected || props.selectedItems.length > 0
                              ? "tw:opacity-100"
                              : "tw:opacity-70 tw:sm:opacity-0 tw:sm:group-hover:opacity-100 tw:sm:group-focus-within:opacity-100",
                          )}
                        >
                          <Checkbox
                            aria-label={`Select ${title}`}
                            checked={selected}
                            onCheckedChange={() => props.onToggleSelect(row.kind, id, idx)}
                          />
                        </div>

                        {/* Title + status/shared pills + mobile metadata */}
                        <div role="cell" className="tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-2.5">
                          <span className="tw:shrink-0">
                            {row.kind === "folder" ? (
                              <FolderIcon
                                className="tw:size-4 tw:text-amber-600/85 tw:dark:text-amber-400/85"
                                aria-hidden
                              />
                            ) : row.kind === "doc" ? (
                              <FileText className="tw:size-4 tw:text-muted-foreground" aria-hidden />
                            ) : (
                              <Globe className="tw:size-4 tw:text-muted-foreground" aria-hidden />
                            )}
                          </span>

                          <div className="tw:min-w-0 tw:flex-1">
                            <div className="tw:flex tw:items-center tw:gap-2">
                              <span className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
                                {title}
                              </span>

                              {shared && (
                                <Badge variant="secondary" className="tw:h-4.5 tw:px-1.5 tw:text-[10px]">
                                  Shared
                                </Badge>
                              )}

                              {isProcessing && row.kind === "doc" && (
                                <span className="tw:inline-flex tw:shrink-0 tw:items-center tw:gap-1 tw:rounded-full tw:border tw:border-primary/25 tw:bg-primary/10 tw:px-2 tw:py-0.5 tw:text-[11px] tw:font-medium tw:text-primary">
                                  <Loader2 className="tw:size-3 tw:animate-spin" aria-hidden />
                                  {processingStatusLabel(row.doc.processing_status)}
                                  {!isDemo && isItemOwner(row.doc) && (
                                    <button
                                      type="button"
                                      aria-label={`Cancel processing ${title}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onCancelProcessing(row.doc.id);
                                      }}
                                      className="pp-compact-icon tw:ml-0.5 tw:rounded-full tw:hover:bg-primary/20"
                                    >
                                      <X className="tw:size-2.5" aria-hidden />
                                    </button>
                                  )}
                                </span>
                              )}

                              {isFailed && row.kind === "doc" && (
                                <span className="tw:inline-flex tw:shrink-0 tw:items-center tw:gap-1 tw:rounded-full tw:border tw:border-destructive/30 tw:bg-destructive/10 tw:px-2 tw:py-0.5 tw:text-[11px] tw:font-medium tw:text-destructive">
                                  <AlertCircle className="tw:size-3" aria-hidden />
                                  Failed
                                  {isItemOwner(row.doc) && (
                                    <button
                                      type="button"
                                      aria-label={`Retry processing ${title}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        props.onRetryProcessing(row.doc.id);
                                      }}
                                      className="pp-compact tw:ml-1 tw:underline tw:hover:no-underline"
                                    >
                                      Retry
                                    </button>
                                  )}
                                </span>
                              )}
                            </div>

                            {/* Compact metadata subtitle on phones */}
                            <div className="tw:mt-0.5 tw:flex tw:items-center tw:gap-1.5 tw:truncate tw:text-xs tw:text-muted-foreground tw:sm:hidden">
                              {secondaryCol !== "—" ? (
                                <span className="tw:truncate">{secondaryCol}</span>
                              ) : (
                                <span className="tw:tabular-nums">{formatRelativeDate(createdIso)}</span>
                              )}
                              {row.kind === "doc" && row.doc.publication_year && (
                                <>
                                  <span aria-hidden>·</span>
                                  <span className="tw:shrink-0 tw:tabular-nums">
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
                          className="tw:hidden tw:truncate tw:text-xs tw:text-muted-foreground tw:sm:block"
                        >
                          {secondaryCol}
                        </div>

                        {/* Year */}
                        <div
                          role="cell"
                          className="tw:hidden tw:text-xs tw:tabular-nums tw:text-muted-foreground tw:md:block"
                        >
                          {yearCol}
                        </div>

                        {/* Date added */}
                        <div
                          role="cell"
                          className="tw:hidden tw:truncate tw:text-xs tw:tabular-nums tw:text-muted-foreground tw:xl:block"
                        >
                          {formatRelativeDate(createdIso)}
                        </div>

                        {/* Hover/focus inline quick actions + row menu */}
                        <div
                          role="cell"
                          className="tw:flex tw:shrink-0 tw:items-center tw:justify-end tw:gap-0.5"
                        >
                          {row.kind === "doc" && (
                            <div className="tw:hidden tw:items-center tw:gap-0.5 tw:opacity-0 tw:transition-opacity tw:group-hover:opacity-100 tw:group-focus-within:opacity-100 tw:sm:flex">
                              <Tip label="Open PDF">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Open ${title}`}
                                  onClick={() => props.onOpenRow(row)}
                                  className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
                                >
                                  <FileText className="tw:size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                              <Tip label="Cite">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Cite ${title}`}
                                  onClick={() => props.onCite(row.doc)}
                                  className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
                                >
                                  <Quote className="tw:size-3.5" aria-hidden />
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
                                  className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
                                >
                                  <Share2 className="tw:size-3.5" aria-hidden />
                                </Button>
                              </Tip>
                            </div>
                          )}

                          {row.kind === "webclip" && (
                            <div className="tw:hidden tw:items-center tw:gap-0.5 tw:opacity-0 tw:transition-opacity tw:group-hover:opacity-100 tw:group-focus-within:opacity-100 tw:sm:flex">
                              <Tip label="Open URL">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Open ${title}`}
                                  onClick={() => props.onOpenRow(row)}
                                  className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
                                >
                                  <ExternalLink className="tw:size-3.5" aria-hidden />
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
                                className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
                              >
                                <Ellipsis className="tw:size-4" aria-hidden />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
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
          className="tw:pointer-events-none tw:absolute tw:inset-x-0 tw:bottom-4 tw:z-20 tw:flex tw:justify-center tw:px-4"
        >
          <div className="tw:pointer-events-auto tw:flex tw:items-center tw:gap-2 tw:rounded-full tw:border tw:border-border tw:bg-popover tw:px-3.5 tw:py-1.5 tw:text-sm tw:shadow-lg">
            <span className="tw:text-xs tw:font-medium tw:tabular-nums tw:text-foreground">
              {props.selectedItems.length} selected
            </span>
            <span className="tw:h-3.5 tw:w-px tw:bg-border" aria-hidden />
            {canBulkMove && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={props.onBulkMove}
                className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
              >
                <FolderInput className="tw:size-3.5" aria-hidden />
                Move
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDemo}
              onClick={props.onBulkDelete}
              className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs tw:text-destructive tw:hover:bg-destructive/10 tw:hover:text-destructive"
            >
              <Trash2 className="tw:size-3.5" aria-hidden />
              {props.viewMode === "shared-with-me" ? "Remove" : "Delete"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Clear selection"
              onClick={props.onClearSelection}
              className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
            >
              <X className="tw:size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
