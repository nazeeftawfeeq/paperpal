import { memo, useState } from "react";
import { useMouseCloseNoRefocus } from "./useMouseCloseNoRefocus";
import { Link } from "react-router-dom";
import { Ellipsis, Folder as FolderIcon, Info } from "lucide-react";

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
import type { IndexFolder } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HighlightedText } from "./HighlightedText";
import type { HighlightRange } from "./libraryIndex";
import { formatRelativeDate, isItemShared } from "./libraryUtils";
import { FolderRowMenuItems } from "./RowMenuItems";
import { DROP_TARGET_CLASS, useFolderDropTarget, useLibraryDnd } from "./useLibraryDnd";
import type { LibraryDensity } from "./types";

export interface FolderRowProps {
  folder: IndexFolder;
  rowIndex: number;
  selected: boolean;
  focused: boolean;
  searchActive?: boolean;
  optionId?: string;
  hasSelection: boolean;
  density: LibraryDensity;
  isPhone: boolean;
  isDemo: boolean;
  subfoldersCount: number;
  directDocCount: number;
  totalDocCount: number;
  parentPathLabel?: string;
  nameRanges?: readonly HighlightRange[];
  onFocusRow: (key: string) => void;
  onPreviewRow: (key: string) => void;
  onOpenFolder: (folderId: number) => void;
  onInspectFolder: (folder: IndexFolder) => void;
  onToggleSelect: (key: string, index: number) => void;
  onSelectRange: (index: number) => void;
  onNewSubfolder: (folder: IndexFolder) => void;
  onRename: (folder: IndexFolder) => void;
  onMove: (folder: IndexFolder) => void;
  onShare: (target: { kind: "folder"; id: number; name: string; readOnly: boolean }) => void;
  onDelete: (folder: IndexFolder) => void;
  onRemoveShared: (kind: "folder", id: number, label: string) => void;
}

function formatFolderCounts(subfoldersCount: number, directDocCount: number, totalDocCount: number): string {
  const parts: string[] = [];
  if (subfoldersCount > 0) {
    parts.push(`${subfoldersCount} ${subfoldersCount === 1 ? "folder" : "folders"}`);
  }
  const papers = subfoldersCount > 0 ? totalDocCount : directDocCount;
  if (papers > 0) {
    parts.push(`${papers} ${papers === 1 ? "paper" : "papers"}`);
  }
  return parts.join(" · ") || "Empty";
}

export const FolderRow = memo(function FolderRow({
  folder,
  rowIndex,
  selected,
  focused,
  searchActive = false,
  optionId,
  hasSelection,
  density,
  isPhone,
  isDemo,
  subfoldersCount,
  directDocCount,
  totalDocCount,
  parentPathLabel,
  nameRanges,
  onFocusRow,
  onPreviewRow,
  onOpenFolder,
  onInspectFolder,
  onToggleSelect,
  onSelectRange,
  onNewSubfolder,
  onRename,
  onMove,
  onShare,
  onDelete,
  onRemoveShared,
}: FolderRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuFocus = useMouseCloseNoRefocus();
  const key = `folder:${folder.id}`;
  const shared = isItemShared(folder);
  const countText = formatFolderCounts(subfoldersCount, directDocCount, totalDocCount);
  const owned = folder.my_role === "owner";
  const dnd = useLibraryDnd();
  const canDrag = Boolean(dnd?.enabled && owned && !isPhone);
  const isDragSource = Boolean(dnd?.active?.folders.includes(folder.id));
  const drop = useFolderDropTarget(dnd?.enabled && owned ? folder.id : undefined);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          id={optionId}
          role="row"
          data-row-key={key}
          data-focused={focused || searchActive ? "true" : undefined}
          data-drop-target={drop.handlers ? (drop.dropMode ?? "idle") : undefined}
          aria-selected={selected || focused || searchActive}
          draggable={canDrag || undefined}
          onDragStart={canDrag ? (e) => dnd?.startRowDrag(key, e) : undefined}
          onDragEnd={canDrag ? () => dnd?.endDrag() : undefined}
          {...(drop.handlers ?? {})}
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
              onOpenFolder(folder.id);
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
            onOpenFolder(folder.id);
          }}
          className={cn(
            "group cursor-pointer transition-[background-color,opacity]",
            isDragSource && "opacity-50",
            selected
              ? "bg-primary/[0.08]"
              : focused || searchActive
                ? "bg-accent/70"
                : "hover:bg-accent/45",
            drop.dropMode && DROP_TARGET_CLASS,
          )}
        >
          <div
            className={cn(
              "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 px-3 @[680px]/library:grid-cols-[20px_minmax(0,1fr)_116px] @[680px]/library:px-6 @[1200px]/library:grid-cols-[20px_minmax(0,1fr)_124px]",
              density === "compact" ? "py-1.5" : "py-2",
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
                aria-label={`Select ${folder.name}`}
                checked={selected}
                onCheckedChange={() => onToggleSelect(key, rowIndex)}
              />
            </div>

            {/* Folder name + count */}
            <div role="cell" className="flex min-w-0 items-center gap-2.5">
              <FolderIcon
                className="size-4 shrink-0 text-amber-600/85 dark:text-amber-400/85"
                aria-hidden
              />
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <Link
                  to={`/library/f/${folder.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="max-w-full truncate text-sm font-medium text-foreground transition-colors hover:text-primary"
                >
                  <HighlightedText text={folder.name} ranges={nameRanges} />
                </Link>

                {shared && (
                  <Badge variant="secondary" className="h-4.5 shrink-0 px-1.5 text-[10px]">
                    Shared
                  </Badge>
                )}

                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {countText}
                </span>

                {folder.my_role !== "owner" && folder.owner_name && (
                  <span className="hidden truncate text-xs text-muted-foreground @[680px]/library:inline">
                    by {folder.owner_name}
                  </span>
                )}

                {parentPathLabel && (
                  <span className="inline-flex max-w-[180px] items-center gap-1 truncate rounded bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    <FolderIcon className="size-2.5 shrink-0" aria-hidden />
                    <span className="truncate">{parentPathLabel}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Added date at rest / hover actions */}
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
                  {formatRelativeDate(folder.created_at)}
                </span>
              )}

              <div
                className={cn(
                  "flex items-center justify-end gap-0.5",
                  !isPhone &&
                    "absolute right-0 transition-opacity",
                  !isPhone &&
                    (menuOpen
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100"),
                )}
              >
                {!isPhone && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title="Details"
                    aria-label={`Details for ${folder.name}`}
                    onClick={() => onInspectFolder(folder)}
                    className="size-7 text-muted-foreground hover:text-foreground"
                  >
                    <Info className="size-3.5" aria-hidden />
                  </Button>
                )}

                <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`More actions for ${folder.name}`}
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
                    <FolderRowMenuItems
                      folder={folder}
                      asContext={false}
                      isDemo={isDemo}
                      onOpen={(f) => onOpenFolder(f.id)}
                      onInspect={onInspectFolder}
                      onNewSubfolder={onNewSubfolder}
                      onRename={onRename}
                      onMove={onMove}
                      onShare={onShare}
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
        <FolderRowMenuItems
          folder={folder}
          asContext
          isDemo={isDemo}
          onOpen={(f) => onOpenFolder(f.id)}
          onInspect={onInspectFolder}
          onNewSubfolder={onNewSubfolder}
          onRename={onRename}
          onMove={onMove}
          onShare={onShare}
          onDelete={onDelete}
          onRemoveShared={onRemoveShared}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});
