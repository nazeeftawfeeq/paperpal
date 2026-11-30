import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMouseCloseNoRefocus } from "./useMouseCloseNoRefocus";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Share2,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";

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
import { Tip } from "../../components/ui/tooltip";
import type { IndexFolder } from "../../lib/api";
import { cn } from "../../lib/utils";
import {
  flattenVisibleTree,
  nextTreeKeyAction,
  type VisibleTreeItem,
} from "./folderTreeState";
import type { IndexFolderNode } from "./libraryIndex";
import { DROP_TARGET_CLASS, useFolderDropTarget } from "./useLibraryDnd";

export interface FolderTreeActions {
  onNewSubfolder?: (folder: IndexFolder) => void;
  onRenameFolder?: (folder: IndexFolder) => void;
  onMoveFolder?: (folder: IndexFolder) => void;
  onShareFolder?: (folder: IndexFolder) => void;
  onDeleteFolder?: (folder: IndexFolder) => void;
  onRemoveSharedFolder?: (folder: IndexFolder) => void;
}

export interface FolderTreeProps extends FolderTreeActions {
  nodes: readonly IndexFolderNode[];
  ariaLabel: string;
  activeFolderId: number | null;
  expandedIds: ReadonlySet<number>;
  onToggleExpand: (folderId: number) => void;
  onExpand: (folderId: number) => void;
  onCollapse: (folderId: number) => void;
  onSelectFolder: (folderId: number) => void;
  onNavigateDone?: () => void;
  /** Show muted owner name on top-level shared folders. */
  showOwnerName?: boolean;
  /** True inside the mobile / tablet-narrow overlay sheet (enforces 44 px chevron targets). */
  isOverlay?: boolean;
  isDemo?: boolean;
  /** Folders accept dragged library items and OS files (the owned tree on desktop). */
  dropTargets?: boolean;
}

/**
 * Lazy menu items rendered inside Radix DropdownMenuContent / ContextMenuContent.
 * Radix unmounts portal contents when closed, so encapsulating items here keeps closed rows cheap.
 */
function FolderTreeMenuItems({
  mode,
  folder,
  isDemo,
  onSelectFolder,
  onNavigateDone,
  onNewSubfolder,
  onRenameFolder,
  onMoveFolder,
  onShareFolder,
  onDeleteFolder,
  onRemoveSharedFolder,
}: {
  mode: "dropdown" | "context";
  folder: IndexFolder;
  isDemo?: boolean;
  onSelectFolder: (folderId: number) => void;
  onNavigateDone?: () => void;
} & FolderTreeActions) {
  const Item = mode === "context" ? ContextMenuItem : DropdownMenuItem;
  const Sep = mode === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
  const owned = folder.my_role === "owner";

  if (owned) {
    return (
      <>
        <Item
          disabled={isDemo}
          onSelect={() => {
            onNavigateDone?.();
            onNewSubfolder?.(folder);
          }}
        >
          <FolderPlus aria-hidden />
          New subfolder
        </Item>
        <Item
          disabled={isDemo}
          onSelect={() => {
            onNavigateDone?.();
            onRenameFolder?.(folder);
          }}
        >
          <Pencil aria-hidden />
          Rename
        </Item>
        <Item
          disabled={isDemo}
          onSelect={() => {
            onNavigateDone?.();
            onMoveFolder?.(folder);
          }}
        >
          <FolderInput aria-hidden />
          Move
        </Item>
        <Item
          disabled={isDemo}
          onSelect={() => {
            onNavigateDone?.();
            onShareFolder?.(folder);
          }}
        >
          <Share2 aria-hidden />
          Share
        </Item>
        <Sep />
        <Item
          variant="destructive"
          disabled={isDemo}
          onSelect={() => {
            onNavigateDone?.();
            onDeleteFolder?.(folder);
          }}
        >
          <Trash2 aria-hidden />
          Delete
        </Item>
      </>
    );
  }

  return (
    <>
      <Item
        onSelect={() => {
          onSelectFolder(folder.id);
          onNavigateDone?.();
        }}
      >
        <FolderOpen aria-hidden />
        Open
      </Item>
      <Item
        onSelect={() => {
          onNavigateDone?.();
          onShareFolder?.(folder);
        }}
      >
        <Users aria-hidden />
        Shared with
      </Item>
      <Sep />
      <Item
        variant="destructive"
        onSelect={() => {
          onNavigateDone?.();
          onRemoveSharedFolder?.(folder);
        }}
      >
        <UserMinus aria-hidden />
        Remove from shared
      </Item>
    </>
  );
}

interface TreeBranchProps extends FolderTreeActions {
  node: IndexFolderNode;
  depth: number;
  activeFolderId: number | null;
  tabbableId: number | null;
  expandedIds: ReadonlySet<number>;
  showOwnerName?: boolean;
  isOverlay?: boolean;
  isDemo?: boolean;
  dropTargets?: boolean;
  onFocusItem: (folderId: number) => void;
  onKeyDownItem: (e: React.KeyboardEvent, folderId: number) => void;
  onToggleExpand: (folderId: number) => void;
  onExpand: (folderId: number) => void;
  onSelectFolder: (folderId: number) => void;
  onNavigateDone?: () => void;
}

const FolderTreeBranch = memo(function FolderTreeBranch({
  node,
  depth,
  activeFolderId,
  tabbableId,
  expandedIds,
  showOwnerName,
  isOverlay,
  isDemo,
  dropTargets,
  onFocusItem,
  onKeyDownItem,
  onToggleExpand,
  onExpand,
  onSelectFolder,
  onNavigateDone,
  onNewSubfolder,
  onRenameFolder,
  onMoveFolder,
  onShareFolder,
  onDeleteFolder,
  onRemoveSharedFolder,
}: TreeBranchProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuFocus = useMouseCloseNoRefocus();
  const { folder } = node;
  const owned = folder.my_role === "owner";
  const isActive = activeFolderId === folder.id;
  const hasChildren = node.children.length > 0;
  const isExpanded = hasChildren && expandedIds.has(folder.id);
  const isTabbable = tabbableId === folder.id;
  const showOwner = Boolean(showOwnerName && depth === 0 && folder.owner_name);
  const drop = useFolderDropTarget(dropTargets && owned ? folder.id : undefined, {
    acceptFiles: true,
    onAutoExpand: hasChildren && !isExpanded ? () => onExpand(folder.id) : undefined,
  });

  return (
    <div>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            role="treeitem"
            aria-expanded={hasChildren ? isExpanded : undefined}
            aria-level={depth + 1}
            aria-selected={isActive}
            aria-current={isActive ? "page" : undefined}
            aria-label={folder.name}
            tabIndex={isTabbable ? 0 : -1}
            data-folder-id={folder.id}
            data-drop-target={drop.handlers ? (drop.dropMode ?? "idle") : undefined}
            {...(drop.handlers ?? {})}
            onFocus={() => onFocusItem(folder.id)}
            onKeyDown={(e) => onKeyDownItem(e, folder.id)}
            style={{ paddingLeft: `${depth * 14 + (isOverlay ? 14 : 12)}px` }}
            className={cn(
              "group relative flex items-center gap-0.5 rounded-md pr-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-primary/10 font-medium text-primary"
                : "text-foreground/85 hover:bg-accent hover:text-foreground",
              menuOpen && !isActive && "bg-accent text-foreground",
              drop.dropMode && DROP_TARGET_CLASS,
            )}
          >
            {hasChildren ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand(folder.id);
                }}
                aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
                className={cn(
                  "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
                  isOverlay ? "size-11 -my-1.5 -mx-2" : "size-5",
                )}
              >
                {isExpanded ? (
                  <ChevronDown className="size-3.5" aria-hidden />
                ) : (
                  <ChevronRight className="size-3.5" aria-hidden />
                )}
              </button>
            ) : (
              <span
                aria-hidden
                className={cn("shrink-0", isOverlay ? "w-7" : "w-5")}
              />
            )}

            <Link
              to={`/library/f/${folder.id}`}
              tabIndex={-1}
              onClick={() => onNavigateDone?.()}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-2 text-left",
                isOverlay ? "min-h-11 py-2" : "py-1.5",
              )}
            >
              <FolderIcon
                className={cn(
                  "size-3.5 shrink-0",
                  isActive
                    ? "text-primary"
                    : "text-amber-600/80 dark:text-amber-400/80",
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate">
                {drop.dropMode === "upload" ? `Upload into ${folder.name}` : folder.name}
              </span>

              {/* Right metadata (owner name on shared roots, or paper count); yields to hover actions on desktop */}
              {(showOwner || node.totalDocCount > 0) && (
                <span
                  className={cn(
                    "shrink-0 pr-0.5 text-[11px] text-muted-foreground",
                    showOwner ? "max-w-[74px] truncate" : "tabular-nums",
                    !isOverlay && "group-hover:hidden group-focus-visible:hidden group-has-[:focus-visible]:hidden",
                    menuOpen && !isOverlay && "hidden",
                  )}
                >
                  {showOwner ? folder.owner_name : node.totalDocCount}
                </span>
              )}
            </Link>

            {/* Hover / touch actions: + (New subfolder on owned) and ⋯ menu */}
            <div
              className={cn(
                "shrink-0 items-center gap-0.5",
                isOverlay
                  ? "flex"
                  : menuOpen
                    ? "flex"
                    : "hidden group-hover:flex group-focus-visible:flex group-has-[:focus-visible]:flex",
              )}
            >
              {owned && !isDemo && !isOverlay && onNewSubfolder && (
                <Tip label="New subfolder">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`New subfolder in ${folder.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNewSubfolder(folder);
                    }}
                    className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground"
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                </Tip>
              )}

              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Folder actions for ${folder.name}`}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "inline-flex items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground",
                      isOverlay ? "min-h-10 min-w-10" : "size-5",
                    )}
                  >
                    <MoreHorizontal className="size-3.5" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent {...menuFocus} align="end" sideOffset={4} className="w-44">
                  <FolderTreeMenuItems
                    mode="dropdown"
                    folder={folder}
                    isDemo={isDemo}
                    onSelectFolder={onSelectFolder}
                    onNavigateDone={onNavigateDone}
                    onNewSubfolder={onNewSubfolder}
                    onRenameFolder={onRenameFolder}
                    onMoveFolder={onMoveFolder}
                    onShareFolder={onShareFolder}
                    onDeleteFolder={onDeleteFolder}
                    onRemoveSharedFolder={onRemoveSharedFolder}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent className="w-44">
          <FolderTreeMenuItems
            mode="context"
            folder={folder}
            isDemo={isDemo}
            onSelectFolder={onSelectFolder}
            onNavigateDone={onNavigateDone}
            onNewSubfolder={onNewSubfolder}
            onRenameFolder={onRenameFolder}
            onMoveFolder={onMoveFolder}
            onShareFolder={onShareFolder}
            onDeleteFolder={onDeleteFolder}
            onRemoveSharedFolder={onRemoveSharedFolder}
          />
        </ContextMenuContent>
      </ContextMenu>

      {isExpanded && (
        <div role="group" className="space-y-0.5">
          {node.children.map((child) => (
            <FolderTreeBranch
              key={child.folder.id}
              node={child}
              depth={depth + 1}
              activeFolderId={activeFolderId}
              tabbableId={tabbableId}
              expandedIds={expandedIds}
              showOwnerName={showOwnerName}
              isOverlay={isOverlay}
              isDemo={isDemo}
              dropTargets={dropTargets}
              onFocusItem={onFocusItem}
              onKeyDownItem={onKeyDownItem}
              onToggleExpand={onToggleExpand}
              onExpand={onExpand}
              onSelectFolder={onSelectFolder}
              onNavigateDone={onNavigateDone}
              onNewSubfolder={onNewSubfolder}
              onRenameFolder={onRenameFolder}
              onMoveFolder={onMoveFolder}
              onShareFolder={onShareFolder}
              onDeleteFolder={onDeleteFolder}
              onRemoveSharedFolder={onRemoveSharedFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export function FolderTree({
  nodes,
  ariaLabel,
  activeFolderId,
  expandedIds,
  onToggleExpand,
  onExpand,
  onCollapse,
  onSelectFolder,
  onNavigateDone,
  showOwnerName,
  isOverlay,
  isDemo,
  dropTargets,
  onNewSubfolder,
  onRenameFolder,
  onMoveFolder,
  onShareFolder,
  onDeleteFolder,
  onRemoveSharedFolder,
}: FolderTreeProps) {
  const treeRef = useRef<HTMLDivElement>(null);
  const [focusedId, setFocusedId] = useState<number | null>(null);

  const visibleItems: VisibleTreeItem[] = useMemo(
    () => flattenVisibleTree(nodes, expandedIds),
    [nodes, expandedIds],
  );

  // Roving tabindex target: focused item if visible, else active folder if visible, else first item.
  const tabbableId = useMemo(() => {
    if (visibleItems.length === 0) return null;
    if (focusedId !== null && visibleItems.some((i) => i.folder.id === focusedId)) {
      return focusedId;
    }
    if (activeFolderId !== null && visibleItems.some((i) => i.folder.id === activeFolderId)) {
      return activeFolderId;
    }
    return visibleItems[0].folder.id;
  }, [activeFolderId, focusedId, visibleItems]);

  const isActiveVisible = useMemo(
    () =>
      activeFolderId !== null &&
      visibleItems.some((i) => i.folder.id === activeFolderId),
    [activeFolderId, visibleItems],
  );

  // Keep the active folder scrolled into view when navigating via URL / breadcrumbs / palette.
  useEffect(() => {
    if (!isActiveVisible || activeFolderId === null || !treeRef.current) return;
    const el = treeRef.current.querySelector<HTMLElement>(
      `[role="treeitem"][data-folder-id="${activeFolderId}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [activeFolderId, isActiveVisible]);

  const focusDomItem = useCallback((folderId: number) => {
    setFocusedId(folderId);
    const el = treeRef.current?.querySelector<HTMLElement>(
      `[role="treeitem"][data-folder-id="${folderId}"]`,
    );
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  const handleKeyDownItem = useCallback(
    (e: React.KeyboardEvent, folderId: number) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const action = nextTreeKeyAction(visibleItems, folderId, e.key);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action.focusId !== undefined) {
        focusDomItem(action.focusId);
      } else if (action.expandId !== undefined) {
        onExpand(action.expandId);
      } else if (action.collapseId !== undefined) {
        onCollapse(action.collapseId);
      } else if (action.selectId !== undefined) {
        onSelectFolder(action.selectId);
        onNavigateDone?.();
      }
    },
    [focusDomItem, onCollapse, onExpand, onNavigateDone, onSelectFolder, visibleItems],
  );

  if (nodes.length === 0) return null;

  return (
    <div ref={treeRef} role="tree" aria-label={ariaLabel} className="mt-0.5 space-y-0.5">
      {nodes.map((node) => (
        <FolderTreeBranch
          key={node.folder.id}
          node={node}
          depth={0}
          activeFolderId={activeFolderId}
          tabbableId={tabbableId}
          expandedIds={expandedIds}
          showOwnerName={showOwnerName}
          isOverlay={isOverlay}
          isDemo={isDemo}
          dropTargets={dropTargets}
          onFocusItem={setFocusedId}
          onKeyDownItem={handleKeyDownItem}
          onToggleExpand={onToggleExpand}
          onExpand={onExpand}
          onSelectFolder={onSelectFolder}
          onNavigateDone={onNavigateDone}
          onNewSubfolder={onNewSubfolder}
          onRenameFolder={onRenameFolder}
          onMoveFolder={onMoveFolder}
          onShareFolder={onShareFolder}
          onDeleteFolder={onDeleteFolder}
          onRemoveSharedFolder={onRemoveSharedFolder}
        />
      ))}
    </div>
  );
}
