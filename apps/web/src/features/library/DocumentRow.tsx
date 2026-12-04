import { memo, useState } from "react";
import { useMouseCloseNoRefocus } from "./useMouseCloseNoRefocus";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Ellipsis,
  FileText,
  Folder as FolderIcon,
  Highlighter,
  Info,
  Loader2,
  NotebookPen,
  Share2,
  TextQuote,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import type { IndexDocument } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HighlightedText } from "./HighlightedText";
import { displayTitle, type HighlightRange } from "./libraryIndex";
import {
  formatRelativeDate,
  formatShortAuthors,
  formatShortRelativeTime,
  isItemOwner,
  isItemShared,
  processingStatusLabel,
} from "./libraryUtils";
import { DocumentRowMenuItems } from "./RowMenuItems";
import { useLibraryDnd } from "./useLibraryDnd";
import type { LibraryDensity } from "./types";

export interface DocumentRowProps {
  doc: IndexDocument;
  rowIndex: number;
  selected: boolean;
  focused: boolean;
  searchActive?: boolean;
  optionId?: string;
  hasSelection: boolean;
  density: LibraryDensity;
  isPhone: boolean;
  isDemo: boolean;
  fromPath: string;
  /** True in cross-folder views (Recent, Reading, Attention, Subfolders, Search). */
  showLocation: boolean;
  locationLabel: string;
  /** Show relative `last_read_at` instead of `created_at` in the right date column (Continue reading). */
  showLastReadDate?: boolean;
  showAiSkippedBadge?: boolean;
  isFlagship?: boolean;
  titleRanges?: readonly HighlightRange[];
  authorRanges?: readonly HighlightRange[];
  onFocusRow: (key: string) => void;
  onPreviewRow: (key: string) => void;
  onOpenDoc: (docId: number) => void;
  onInspectDoc: (doc: IndexDocument) => void;
  onToggleSelect: (key: string, index: number) => void;
  onSelectRange: (index: number) => void;
  onCite: (doc: IndexDocument) => void;
  onExport: (doc: IndexDocument) => void;
  onShare: (target: { kind: "document"; id: number; name: string; readOnly: boolean }) => void;
  onRename: (doc: IndexDocument) => void;
  onMove: (doc: IndexDocument) => void;
  onDelete: (doc: IndexDocument) => void;
  onRemoveShared: (kind: "document", id: number, label: string) => void;
  onRetryProcessing: (docId: number) => void;
  onCancelProcessing: (docId: number) => void;
}

export const DocumentRow = memo(function DocumentRow({
  doc,
  rowIndex,
  selected,
  focused,
  searchActive = false,
  optionId,
  hasSelection,
  density,
  isPhone,
  isDemo,
  fromPath,
  showLocation,
  locationLabel,
  showLastReadDate = false,
  showAiSkippedBadge = false,
  isFlagship = false,
  titleRanges,
  authorRanges,
  onFocusRow,
  onPreviewRow,
  onOpenDoc,
  onInspectDoc,
  onToggleSelect,
  onSelectRange,
  onCite,
  onExport,
  onShare,
  onRename,
  onMove,
  onDelete,
  onRemoveShared,
  onRetryProcessing,
  onCancelProcessing,
}: DocumentRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuFocus = useMouseCloseNoRefocus();
  const key = `doc:${doc.id}`;
  const title = displayTitle(doc);
  const owned = isItemOwner(doc);
  const shared = isItemShared(doc);
  const dnd = useLibraryDnd();
  const canDrag = Boolean(dnd?.enabled && owned && !isPhone);
  const isDragSource = Boolean(dnd?.active?.docs.includes(doc.id));

  const isProcessing =
    doc.processing_status !== "completed" && doc.processing_status !== "failed";
  const isFailed = doc.processing_status === "failed";
  const isAiSkipped = doc.processing_status === "completed" && doc.ai_skipped;

  const hasReadingProgress = doc.last_read_page !== null && doc.last_read_page > 0;
  const readPct =
    hasReadingProgress && doc.page_count > 0
      ? Math.min(100, Math.max(4, Math.round(((doc.last_read_page ?? 0) / doc.page_count) * 100)))
      : 0;
  const progressText = hasReadingProgress
    ? doc.page_count > 0
      ? `p. ${doc.last_read_page}/${doc.page_count}`
      : `p. ${doc.last_read_page}`
    : "";

  const hasLine2Content = Boolean(
    doc.author ||
      (!owned && doc.owner_name) ||
      (showLocation && locationLabel) ||
      doc.journal ||
      doc.publication_year ||
      hasReadingProgress ||
      doc.annotation_count > 0 ||
      doc.has_note ||
      (isFailed && doc.processing_error),
  );

  const hasAuthorHighlight = Boolean(authorRanges && authorRanges.length > 0);
  const shortAuthor = doc.author ? formatShortAuthors(doc.author) : "";

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          id={optionId}
          role="row"
          data-row-key={key}
          data-focused={focused || searchActive ? "true" : undefined}
          aria-selected={selected || focused || searchActive}
          draggable={canDrag || undefined}
          onDragStart={canDrag ? (e) => dnd?.startRowDrag(key, e) : undefined}
          onDragEnd={canDrag ? () => dnd?.endDrag() : undefined}
          onClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (
              (e.target as HTMLElement).closest(
                "button, a, [role=checkbox], [role=menuitem], [role=menu]",
              )
            ) {
              return;
            }
            if (e.shiftKey) {
              onSelectRange(rowIndex);
              return;
            }
            if (e.ctrlKey || e.metaKey || hasSelection) {
              onToggleSelect(key, rowIndex);
              return;
            }
            if (isPhone) {
              onOpenDoc(doc.id);
              return;
            }
            onFocusRow(key);
            onPreviewRow(key);
          }}
          onDoubleClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (
              (e.target as HTMLElement).closest(
                "button, a, [role=checkbox], [role=menuitem], [role=menu]",
              )
            ) {
              return;
            }
            onOpenDoc(doc.id);
          }}
          className={cn(
            "group cursor-pointer transition-[background-color,opacity]",
            isDragSource && "opacity-50",
            selected
              ? "bg-primary/[0.08]"
              : focused || searchActive
                ? "bg-accent/70"
                : "hover:bg-accent/45",
          )}
        >
          <div
            className={cn(
              "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 px-3 @[680px]/library:grid-cols-[20px_minmax(0,1fr)_56px_116px] @[680px]/library:px-6 @[900px]/library:grid-cols-[20px_minmax(320px,1fr)_170px_156px_56px_116px] @[1200px]/library:grid-cols-[20px_minmax(420px,1fr)_220px_176px_60px_124px]",
              density === "compact" ? "py-1.5" : "py-2.5",
            )}
          >
            {/* Checkbox */}
            <div
              role="cell"
              className={cn(
                "flex shrink-0 items-center justify-center transition-opacity",
                selected || hasSelection
                  ? "opacity-100"
                  : "opacity-70 @[680px]/library:opacity-0 @[680px]/library:group-hover:opacity-100 @[680px]/library:group-has-[:focus-visible]:opacity-100",
              )}
            >
              <Checkbox
                aria-label={`Select ${title}`}
                checked={selected}
                onCheckedChange={() => onToggleSelect(key, rowIndex)}
              />
            </div>

            {/* Left editorial track: Line 1 (Title + exceptional badges) + Line 2 (Authors + folded metadata) */}
            <div role="cell" className="flex min-w-0 items-start gap-2.5">
              <FileText
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                {/* Line 1 */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link
                    to={`/doc/${doc.id}`}
                    state={{ from: fromPath }}
                    data-guide={isFlagship ? "flagship-paper" : undefined}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "min-w-0 text-sm font-medium leading-snug text-foreground transition-colors hover:text-primary",
                      density === "compact"
                        ? "truncate"
                        : "line-clamp-2 @[680px]/library:line-clamp-1",
                    )}
                    title={title}
                  >
                    <HighlightedText text={title} ranges={titleRanges} />
                  </Link>

                  {shared && (
                    <Badge variant="secondary" className="h-4.5 shrink-0 px-1.5 text-[10px]">
                      Shared
                    </Badge>
                  )}

                  {isProcessing && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      <Loader2 className="size-3 animate-spin" aria-hidden />
                      {processingStatusLabel(doc.processing_status)}
                      {!isDemo && owned && (
                        <button
                          type="button"
                          aria-label={`Cancel processing ${title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onCancelProcessing(doc.id);
                          }}
                          className="ml-0.5 rounded-full hover:bg-primary/20"
                        >
                          <X className="size-2.5" aria-hidden />
                        </button>
                      )}
                    </span>
                  )}

                  {isFailed && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
                      <AlertCircle className="size-3" aria-hidden />
                      Failed
                      {owned && !isDemo && (
                        <button
                          type="button"
                          aria-label={`Retry processing ${title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRetryProcessing(doc.id);
                          }}
                          className="ml-1 underline hover:no-underline"
                        >
                          Retry
                        </button>
                      )}
                    </span>
                  )}

                  {isAiSkipped && showAiSkippedBadge && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      AI skipped
                      {owned && !isDemo && (
                        <button
                          type="button"
                          aria-label={`Retry AI for ${title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRetryProcessing(doc.id);
                          }}
                          className="ml-1 underline hover:no-underline"
                        >
                          Retry
                        </button>
                      )}
                    </span>
                  )}
                </div>

                {/* Line 2 (Comfortable mode only) */}
                {density === "comfortable" && hasLine2Content && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                    {doc.author && (
                      <span
                        title={doc.author}
                        className="max-w-full truncate @[680px]/library:max-w-[360px] @[900px]/library:max-w-[520px]"
                      >
                        {hasAuthorHighlight ? (
                          <HighlightedText text={doc.author} ranges={authorRanges} />
                        ) : (
                          shortAuthor
                        )}
                      </span>
                    )}

                    {!owned && doc.owner_name && (
                      <span className="truncate text-muted-foreground/85">
                        by {doc.owner_name}
                      </span>
                    )}

                    {/* Folded Venue / Location when < 900px */}
                    {showLocation && locationLabel ? (
                      <span className="inline-flex max-w-[180px] items-center gap-1 truncate @[900px]/library:hidden">
                        <FolderIcon className="size-3 shrink-0 opacity-75" aria-hidden />
                        <span className="truncate">{locationLabel}</span>
                      </span>
                    ) : doc.journal ? (
                      <span className="max-w-[180px] truncate @[900px]/library:hidden">
                        {doc.journal}
                      </span>
                    ) : null}

                    {/* Folded Year when < 680px */}
                    {doc.publication_year !== null && (
                      <span className="shrink-0 tabular-nums @[680px]/library:hidden">
                        {doc.publication_year}
                      </span>
                    )}

                    {/* Folded Progress & Study cues when < 900px */}
                    {hasReadingProgress && (
                      <span className="shrink-0 tabular-nums @[900px]/library:hidden">
                        {progressText}
                      </span>
                    )}
                    {doc.annotation_count > 0 && (
                      <span
                        className="inline-flex shrink-0 items-center gap-0.5 tabular-nums @[900px]/library:hidden"
                        title={`${doc.annotation_count} ${doc.annotation_count === 1 ? "annotation" : "annotations"}`}
                      >
                        <Highlighter className="size-3 opacity-75" aria-hidden />
                        {doc.annotation_count}
                      </span>
                    )}
                    {doc.has_note && (
                      <span
                        className="inline-flex shrink-0 items-center gap-0.5 @[900px]/library:hidden"
                        title="Has private notes"
                      >
                        <NotebookPen className="size-3 opacity-75" aria-hidden />
                        Note
                      </span>
                    )}

                    {isFailed && doc.processing_error && (
                      <span className="max-w-[260px] truncate text-destructive">
                        {doc.processing_error}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Wide Col 3: Venue or Location (150px, >= 900px container) */}
            <div
              role="cell"
              className="hidden min-w-0 items-center @[900px]/library:flex"
            >
              {showLocation && locationLabel ? (
                doc.folder !== null ? (
                  <Link
                    to={`/library/f/${doc.folder}`}
                    onClick={(e) => e.stopPropagation()}
                    title={locationLabel}
                    className="inline-flex max-w-full items-center gap-1 rounded bg-muted/65 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <FolderIcon className="size-3 shrink-0 opacity-75" aria-hidden />
                    <span className="truncate">{locationLabel}</span>
                  </Link>
                ) : (
                  <span
                    title={locationLabel}
                    className="inline-flex max-w-full items-center gap-1 rounded bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <FolderIcon className="size-3 shrink-0 opacity-65" aria-hidden />
                    <span className="truncate">{locationLabel}</span>
                  </span>
                )
              ) : doc.journal ? (
                <span
                  title={doc.journal}
                  className="truncate text-xs text-muted-foreground"
                >
                  {doc.journal}
                </span>
              ) : null}
            </div>

            {/* Wide Col 4: Progress & Study Marks (156px / 176px, >= 900px container) */}
            <div
              role="cell"
              className="hidden min-w-0 items-center gap-2.5 @[900px]/library:flex"
            >
              {hasReadingProgress && (
                <div
                  className="flex min-w-0 items-center gap-2"
                  title={
                    doc.page_count > 0
                      ? `Page ${doc.last_read_page} of ${doc.page_count}`
                      : `Page ${doc.last_read_page}`
                  }
                >
                  {doc.page_count > 0 && (
                    <span
                      aria-hidden
                      className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-foreground/10"
                    >
                      <span
                        className="block h-full rounded-full bg-primary/85"
                        style={{ width: `${readPct}%` }}
                      />
                    </span>
                  )}
                  <span className="truncate text-xs tabular-nums text-muted-foreground">
                    {progressText}
                  </span>
                </div>
              )}

              {(doc.annotation_count > 0 || doc.has_note) && (
                <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  {doc.annotation_count > 0 && (
                    <span
                      className="inline-flex items-center gap-0.5 tabular-nums"
                      title={`${doc.annotation_count} ${doc.annotation_count === 1 ? "annotation" : "annotations"}`}
                    >
                      <Highlighter className="size-3.5 opacity-80" aria-hidden />
                      {doc.annotation_count}
                    </span>
                  )}
                  {doc.has_note && (
                    <span
                      className="inline-flex items-center"
                      title="Has private notes"
                      aria-label="Has private notes"
                    >
                      <NotebookPen className="size-3.5 opacity-80" aria-hidden />
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Medium/Wide Col 5: Year (52px, >= 680px container) */}
            <div
              role="cell"
              className="hidden text-right text-xs tabular-nums text-muted-foreground @[680px]/library:block"
            >
              {doc.publication_year ?? ""}
            </div>

            {/* Col 6: Added date at rest / Hover Quick Actions (116px) */}
            <div role="cell" className="relative flex items-center justify-end">
              {!isPhone && (
                <span
                  title={showLastReadDate && doc.last_read_at ? "Last read" : "Date added"}
                  className={cn(
                    "truncate text-xs tabular-nums text-muted-foreground transition-opacity",
                    menuOpen
                      ? "opacity-0"
                      : "group-hover:opacity-0 group-has-[:focus-visible]:opacity-0",
                  )}
                >
                  {showLastReadDate && doc.last_read_at
                    ? formatShortRelativeTime(doc.last_read_at)
                    : formatRelativeDate(doc.created_at)}
                </span>
              )}

              <div
                className={cn(
                  "flex items-center justify-end gap-0.5",
                  !isPhone && "absolute right-0 transition-opacity",
                  !isPhone &&
                    (menuOpen
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100"),
                )}
              >
                {!isPhone && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Details"
                      aria-label={`Details for ${title}`}
                      onClick={() => onInspectDoc(doc)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <Info className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Cite"
                      aria-label={`Cite ${title}`}
                      onClick={() => onCite(doc)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <TextQuote className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={owned && isDemo}
                      title={
                        owned
                          ? isDemo
                            ? "Sharing is disabled in demo"
                            : "Share"
                          : "Shared with"
                      }
                      aria-label={`Share ${title}`}
                      onClick={() =>
                        onShare({
                          kind: "document",
                          id: doc.id,
                          name: title,
                          readOnly: !owned,
                        })
                      }
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <Share2 className="size-3.5" aria-hidden />
                    </Button>
                  </>
                )}

                <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`More actions for ${title}`}
                      className={cn(
                        "text-muted-foreground hover:text-foreground",
                        isPhone ? "size-11 -mr-1.5" : "size-7",
                      )}
                    >
                      <Ellipsis className="size-4" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    {...menuFocus}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <DocumentRowMenuItems
                      doc={doc}
                      asContext={false}
                      isDemo={isDemo}
                      onOpen={onOpenDoc}
                      onInspect={onInspectDoc}
                      onCite={onCite}
                      onExport={onExport}
                      onShare={onShare}
                      onRename={onRename}
                      onMove={onMove}
                      onRetryProcessing={onRetryProcessing}
                      onDelete={onDelete}
                      onRemoveShared={onRemoveShared}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <DocumentRowMenuItems
          doc={doc}
          asContext
          isDemo={isDemo}
          onOpen={onOpenDoc}
          onInspect={onInspectDoc}
          onCite={onCite}
          onExport={onExport}
          onShare={onShare}
          onRename={onRename}
          onMove={onMove}
          onRetryProcessing={onRetryProcessing}
          onDelete={onDelete}
          onRemoveShared={onRemoveShared}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});
