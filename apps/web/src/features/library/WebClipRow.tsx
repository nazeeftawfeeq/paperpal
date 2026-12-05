import { memo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Ellipsis,
  ExternalLink,
  Folder as FolderIcon,
  Info,
  Newspaper,
  Users,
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
import type { IndexWebClip } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HighlightedText } from "./HighlightedText";
import { clipDisplayTitle, type HighlightRange } from "./libraryIndex";
import { formatRelativeDate } from "./libraryUtils";
import { WebClipRowMenuItems } from "./RowMenuItems";
import type { LibraryDensity } from "./types";
import { useLibraryDnd } from "./useLibraryDnd";
import { useMouseCloseNoRefocus } from "./useMouseCloseNoRefocus";

export interface WebClipRowProps {
  clip: IndexWebClip;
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
  showLocation?: boolean;
  locationLabel?: string;
  titleRanges?: readonly HighlightRange[];
  authorRanges?: readonly HighlightRange[];
  onFocusRow: (key: string) => void;
  onPreviewRow: (key: string) => void;
  onOpenClip: (clipId: number) => void;
  onInspectClip: (clip: IndexWebClip) => void;
  onToggleSelect: (key: string, index: number) => void;
  onSelectRange: (index: number) => void;
  onCite: (clip: IndexWebClip) => void;
  onRename: (clip: IndexWebClip) => void;
  onMove: (clip: IndexWebClip) => void;
  onDelete: (clip: IndexWebClip) => void;
  onRemoveShared: (kind: "web_clip", id: number, label: string) => void;
}

export const WebClipRow = memo(function WebClipRow({
  clip,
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
  showLocation = false,
  locationLabel = "",
  titleRanges,
  authorRanges,
  onFocusRow,
  onPreviewRow,
  onOpenClip,
  onInspectClip,
  onToggleSelect,
  onSelectRange,
  onCite,
  onRename,
  onMove,
  onDelete,
  onRemoveShared,
}: WebClipRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuFocus = useMouseCloseNoRefocus();
  const key = `webclip:${clip.id}`;
  const title = clipDisplayTitle(clip);
  const sourceLabel = clip.site_name || clip.domain;
  const isOwned = clip.my_role === "owner";
  const isFailed = clip.processing_status === "failed";
  const dnd = useLibraryDnd();
  const canDrag = Boolean(dnd?.enabled && isOwned && !isDemo && !isPhone);
  const isDragSource = Boolean(dnd?.active?.clips?.includes(clip.id));

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          id={optionId}
          role={optionId ? "option" : "row"}
          data-row-key={key}
          data-focused={focused ? "true" : undefined}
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
              onOpenClip(clip.id);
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
            onOpenClip(clip.id);
          }}
          className={cn(
            "group cursor-pointer transition-colors",
            isDragSource && "opacity-45",
            selected
              ? "bg-primary/[0.08]"
              : searchActive || focused
                ? "bg-accent/70"
                : "hover:bg-accent/45",
          )}
        >
          <div
            className={cn(
              "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 px-3 @[680px]/library:grid-cols-[20px_minmax(0,1fr)_180px_116px] @[680px]/library:px-6 @[1200px]/library:grid-cols-[20px_minmax(0,1fr)_220px_124px]",
              density === "compact" ? "py-1.5" : "py-2.5",
            )}
          >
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

            <div role="cell" className="flex min-w-0 items-start gap-2.5">
              <Newspaper
                className="mt-0.5 size-4 shrink-0 text-primary/75"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <Link
                    to={`/article/${clip.id}`}
                    state={{ from: fromPath }}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "min-w-0 text-sm font-medium leading-snug text-foreground transition-colors hover:text-primary",
                      density === "compact"
                        ? "truncate"
                        : "line-clamp-2 @[680px]/library:line-clamp-1",
                    )}
                  >
                    <HighlightedText text={title} ranges={titleRanges} />
                  </Link>
                  {isFailed && (
                    <Badge
                      variant="outline"
                      className="h-4.5 shrink-0 gap-1 border-destructive/40 bg-destructive/10 px-1.5 text-[10px] text-destructive"
                    >
                      <AlertCircle className="size-2.5" aria-hidden />
                      Failed
                    </Badge>
                  )}
                  {clip.is_shared && isOwned && (
                    <Users
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-label="Shared"
                    />
                  )}
                </div>

                {density === "comfortable" && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 truncate text-xs text-muted-foreground">
                    {clip.author && (
                      <span className="truncate">
                        <HighlightedText text={clip.author} ranges={authorRanges} />
                      </span>
                    )}
                    {sourceLabel && (
                      <span className="truncate @[680px]/library:hidden">{sourceLabel}</span>
                    )}
                    {clip.reading_time_minutes > 0 && (
                      <span className="shrink-0 tabular-nums">
                        {clip.reading_time_minutes} min read
                      </span>
                    )}
                    {!isOwned && clip.owner_name && (
                      <span className="truncate">by {clip.owner_name}</span>
                    )}
                    {showLocation && locationLabel && (
                      <span className="inline-flex min-w-0 items-center gap-1 truncate">
                        <FolderIcon className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{locationLabel}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div
              role="cell"
              className="hidden truncate text-xs text-muted-foreground @[680px]/library:block"
              title={sourceLabel}
            >
              {sourceLabel}
            </div>

            <div role="cell" className="relative flex items-center justify-end">
              {!isPhone && (
                <span
                  className={cn(
                    "truncate text-xs tabular-nums text-muted-foreground transition-opacity",
                    menuOpen
                      ? "opacity-0"
                      : "group-hover:opacity-0 group-has-[:focus-visible]:opacity-0",
                  )}
                >
                  {formatRelativeDate(clip.created_at)}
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
                      title="Open original"
                      aria-label={`Open original URL for ${title}`}
                      onClick={() => window.open(clip.url, "_blank", "noopener,noreferrer")}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Details"
                      aria-label={`Details for ${title}`}
                      onClick={() => onInspectClip(clip)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <Info className="size-3.5" aria-hidden />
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
                    <WebClipRowMenuItems
                      clip={clip}
                      asContext={false}
                      isDemo={isDemo}
                      onOpen={onOpenClip}
                      onInspect={onInspectClip}
                      onCite={onCite}
                      onRename={onRename}
                      onMove={onMove}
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
        <WebClipRowMenuItems
          clip={clip}
          asContext
          isDemo={isDemo}
          onOpen={onOpenClip}
          onInspect={onInspectClip}
          onCite={onCite}
          onRename={onRename}
          onMove={onMove}
          onDelete={onDelete}
          onRemoveShared={onRemoveShared}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});
