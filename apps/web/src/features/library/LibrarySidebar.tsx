import { Link } from "react-router-dom";
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  FileUp,
  FolderPlus,
  FolderUp,
  Home,
  Plus,
  Puzzle,
  Users,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { Tip } from "../../components/ui/tooltip";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import { useExtensionStatus } from "../../hooks/useExtensionStatus";
import { cn } from "../../lib/utils";
import { FolderTree, type FolderTreeActions } from "./FolderTree";
import { useFolderTreeState } from "./folderTreeState";
import type { FolderTrees, LibraryRoute } from "./libraryIndex";
import { DROP_TARGET_CLASS, useFolderDropTarget } from "./useLibraryDnd";

export interface LibrarySidebarProps extends FolderTreeActions {
  open: boolean;
  isOverlay: boolean;
  isPhone: boolean;
  onOpenChange: (open: boolean) => void;
  route: LibraryRoute;
  trees: FolderTrees;
  attentionCount: number;
  onSelectFolder: (folderId: number) => void;
  onUploadFilesClick: () => void;
  onUploadFolderClick: () => void;
  onNewFolderClick: () => void;
}

function SidebarBody({
  props,
  onNavigateDone,
}: {
  props: LibrarySidebarProps;
  onNavigateDone?: () => void;
}) {
  const { currentUser, isDemo } = useUser();
  const { usage } = useUsage();
  // The shared demo account can't connect the extension, so it never asks.
  const extensionStatus = useExtensionStatus(!isDemo);

  const activeFolderId = props.route.kind === "folder" ? props.route.folderId : null;
  const treeState = useFolderTreeState({
    userId: currentUser?.id,
    isPhone: props.isPhone,
    activeFolderId,
    trees: props.trees,
  });

  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const uploadBlockReason = isDemo
    ? "Uploads and new folders are disabled in the demo account."
    : usage?.uploads.message || "Uploads are currently paused.";

  const hasOwnedFolders = props.trees.ownedRoots.length > 0;
  const hasSharedFolders = props.trees.sharedRoots.length > 0;
  const isMyLibraryActive = props.route.kind === "library";
  const isSharedActive = props.route.kind === "shared";

  // The My Library header takes drops to the root (moves, and OS files to upload there).
  const rootDrop = useFolderDropTarget(props.isOverlay ? undefined : null, {
    acceptFiles: true,
    onAutoExpand:
      hasOwnedFolders && !treeState.myLibraryOpen ? treeState.openMyLibrary : undefined,
  });

  const uploadTriggerButton = (
    <Button
      type="button"
      variant={isDemo ? "outline" : "default"}
      disabled={isDemo}
      className="h-9 w-full justify-between px-3 text-sm"
    >
      <span className="inline-flex items-center gap-2">
        <Plus className="size-4" aria-hidden />
        <span>Add new</span>
      </span>
      <ChevronDown className="size-3.5 opacity-80" aria-hidden />
    </Button>
  );

  const navItemClass = (active: boolean) =>
    cn(
      "flex w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm transition-colors",
      props.isOverlay ? "min-h-11 py-2" : "py-1.5",
      active
        ? "bg-primary/10 font-medium text-primary"
        : "text-foreground/85 hover:bg-accent hover:text-foreground",
    );

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      {/* Primary "+ Add new" dropdown */}
      <div className="shrink-0 p-3" data-guide="library-upload">
        {isDemo ? (
          <Tip label={uploadBlockReason}>
            <span className="block w-full">{uploadTriggerButton}</span>
          </Tip>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{uploadTriggerButton}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuItem
                disabled={uploadsBlocked}
                onSelect={() => {
                  onNavigateDone?.();
                  props.onUploadFilesClick();
                }}
              >
                <FileUp aria-hidden />
                Upload PDFs
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={uploadsBlocked}
                onSelect={() => {
                  onNavigateDone?.();
                  props.onUploadFolderClick();
                }}
              >
                <FolderUp aria-hidden />
                Upload folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  onNavigateDone?.();
                  props.onNewFolderClick();
                }}
              >
                <FolderPlus aria-hidden />
                New folder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Scrollable navigation: Dual folder trees & Smart Views */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-3">
        <nav aria-label="Library navigation" data-guide="library-sidebar" className="space-y-1">
          {/* My Library tree section */}
          <div data-tree-section="library">
            <div
              data-testid="sidebar-my-library"
              data-drop-target={rootDrop.handlers ? (rootDrop.dropMode ?? "idle") : undefined}
              {...(rootDrop.handlers ?? {})}
              className={cn(
                "group flex items-center gap-0.5 rounded-md pl-1 pr-1.5 text-sm transition-colors",
                isMyLibraryActive
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-foreground/85 hover:bg-accent hover:text-foreground",
                rootDrop.dropMode && DROP_TARGET_CLASS,
              )}
            >
              {hasOwnedFolders ? (
                <button
                  type="button"
                  onClick={treeState.toggleMyLibraryOpen}
                  aria-label={
                    treeState.myLibraryOpen
                      ? "Collapse My Library folders"
                      : "Expand My Library folders"
                  }
                  aria-expanded={treeState.myLibraryOpen}
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
                    props.isOverlay ? "size-11 -my-1.5 -mx-2" : "size-5",
                  )}
                >
                  {treeState.myLibraryOpen ? (
                    <ChevronDown className="size-3.5" aria-hidden />
                  ) : (
                    <ChevronRight className="size-3.5" aria-hidden />
                  )}
                </button>
              ) : (
                <span
                  aria-hidden
                  className={cn("shrink-0", props.isOverlay ? "w-7" : "w-5")}
                />
              )}

              <Link
                to="/library"
                aria-current={isMyLibraryActive ? "page" : undefined}
                onClick={() => onNavigateDone?.()}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2 text-left",
                  props.isOverlay ? "min-h-11 py-2" : "py-1.5",
                )}
              >
                <Home
                  className={cn(
                    "size-4 shrink-0",
                    isMyLibraryActive ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">
                  {rootDrop.dropMode === "upload" ? "Upload into My Library" : "My Library"}
                </span>
              </Link>

              {props.trees.ownedDocCount > 0 && (
                <span
                  className={cn(
                    "shrink-0 pr-0.5 text-[11px] tabular-nums text-muted-foreground",
                    !isDemo && !props.isOverlay && "group-hover:hidden group-has-[:focus-visible]:hidden",
                  )}
                >
                  {props.trees.ownedDocCount}
                </span>
              )}

              {!isDemo && !props.isOverlay && (
                <Tip label="New folder">
                  <button
                    type="button"
                    aria-label="New folder in My Library"
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onNewFolderClick();
                    }}
                    className="hidden size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground group-hover:inline-flex group-has-[:focus-visible]:inline-flex"
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                </Tip>
              )}
            </div>

            {treeState.myLibraryOpen && hasOwnedFolders && (
              <FolderTree
                nodes={props.trees.ownedRoots}
                ariaLabel="My Library folders"
                activeFolderId={activeFolderId}
                expandedIds={treeState.expandedIds}
                onToggleExpand={treeState.toggleFolderExpand}
                onExpand={treeState.expandFolder}
                onCollapse={treeState.collapseFolder}
                onSelectFolder={props.onSelectFolder}
                onNavigateDone={onNavigateDone}
                isOverlay={props.isOverlay}
                isDemo={isDemo}
                dropTargets={!props.isOverlay}
                onNewSubfolder={props.onNewSubfolder}
                onRenameFolder={props.onRenameFolder}
                onMoveFolder={props.onMoveFolder}
                onShareFolder={props.onShareFolder}
                onDeleteFolder={props.onDeleteFolder}
              />
            )}
          </div>

          {/* Shared with me tree section */}
          <div data-tree-section="shared">
            <div
              className={cn(
                "flex items-center gap-0.5 rounded-md pl-1 pr-1.5 text-sm transition-colors",
                isSharedActive
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-foreground/85 hover:bg-accent hover:text-foreground",
              )}
            >
              {hasSharedFolders ? (
                <button
                  type="button"
                  onClick={treeState.toggleSharedOpen}
                  aria-label={
                    treeState.sharedOpen
                      ? "Collapse Shared with me folders"
                      : "Expand Shared with me folders"
                  }
                  aria-expanded={treeState.sharedOpen}
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
                    props.isOverlay ? "size-11 -my-1.5 -mx-2" : "size-5",
                  )}
                >
                  {treeState.sharedOpen ? (
                    <ChevronDown className="size-3.5" aria-hidden />
                  ) : (
                    <ChevronRight className="size-3.5" aria-hidden />
                  )}
                </button>
              ) : (
                <span
                  aria-hidden
                  className={cn("shrink-0", props.isOverlay ? "w-7" : "w-5")}
                />
              )}

              <Link
                to="/library/shared"
                aria-current={isSharedActive ? "page" : undefined}
                onClick={() => onNavigateDone?.()}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2 text-left",
                  props.isOverlay ? "min-h-11 py-2" : "py-1.5",
                )}
              >
                <Users
                  className={cn(
                    "size-4 shrink-0",
                    isSharedActive ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">Shared with me</span>
              </Link>

              {props.trees.sharedDocCount > 0 && (
                <span className="shrink-0 pr-0.5 text-[11px] tabular-nums text-muted-foreground">
                  {props.trees.sharedDocCount}
                </span>
              )}
            </div>

            {treeState.sharedOpen && hasSharedFolders && (
              <FolderTree
                nodes={props.trees.sharedRoots}
                ariaLabel="Shared folders"
                activeFolderId={activeFolderId}
                expandedIds={treeState.expandedIds}
                onToggleExpand={treeState.toggleFolderExpand}
                onExpand={treeState.expandFolder}
                onCollapse={treeState.collapseFolder}
                onSelectFolder={props.onSelectFolder}
                onNavigateDone={onNavigateDone}
                showOwnerName
                isOverlay={props.isOverlay}
                isDemo={isDemo}
                onShareFolder={props.onShareFolder}
                onRemoveSharedFolder={props.onRemoveSharedFolder}
              />
            )}
          </div>

          {/* Views section */}
          <div className="pt-4">
            <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Views
            </div>
            <div className="space-y-0.5">
              <Link
                to="/library/recent"
                aria-current={props.route.kind === "recent" ? "page" : undefined}
                onClick={() => onNavigateDone?.()}
                className={navItemClass(props.route.kind === "recent")}
              >
                <Clock
                  className={cn(
                    "size-4 shrink-0",
                    props.route.kind === "recent" ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="truncate">Recently added</span>
              </Link>

              <Link
                to="/library/reading"
                aria-current={props.route.kind === "reading" ? "page" : undefined}
                onClick={() => onNavigateDone?.()}
                className={navItemClass(props.route.kind === "reading")}
              >
                <BookOpen
                  className={cn(
                    "size-4 shrink-0",
                    props.route.kind === "reading" ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="truncate">Continue reading</span>
              </Link>

              {props.attentionCount > 0 && (
                <Link
                  to="/library/attention"
                  aria-current={props.route.kind === "attention" ? "page" : undefined}
                  onClick={() => onNavigateDone?.()}
                  className={navItemClass(props.route.kind === "attention")}
                >
                  <AlertCircle
                    className={cn(
                      "size-4 shrink-0",
                      props.route.kind === "attention"
                        ? "text-primary"
                        : "text-amber-600 dark:text-amber-400",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">Needs attention</span>
                  <Badge
                    variant="secondary"
                    className="h-4.5 px-1.5 text-[11px] tabular-nums"
                  >
                    {props.attentionCount}
                  </Badge>
                </Link>
              )}
            </div>
          </div>
        </nav>
      </div>

      {/* Quiet pinned footer: where the Chrome extension is installed and connected */}
      <div className="shrink-0 border-t border-border/70 px-2.5 py-2">
        <Link
          to="/connect-extension"
          data-guide="library-extension"
          data-extension-status={extensionStatus}
          onClick={() => onNavigateDone?.()}
          className={cn(
            navItemClass(false),
            "text-muted-foreground hover:text-foreground",
          )}
        >
          <Puzzle className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">Chrome extension</span>
          {extensionStatus === "connected" && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
              Connected
            </span>
          )}
          {extensionStatus === "installed" && (
            <span className="shrink-0 text-[11px] font-medium text-primary">Connect</span>
          )}
        </Link>
      </div>
    </div>
  );
}

export function LibrarySidebar(props: LibrarySidebarProps) {
  if (props.isOverlay) {
    return (
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent
          side="left"
          className="w-[272px] gap-0 p-0 sm:max-w-[272px]"
          showCloseButton={false}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Library navigation</SheetTitle>
            <SheetDescription>Folders and library views</SheetDescription>
          </SheetHeader>
          <SidebarBody props={props} onNavigateDone={() => props.onOpenChange(false)} />
        </SheetContent>
      </Sheet>
    );
  }

  if (!props.open) return null;

  return (
    <aside
      aria-label="Library sidebar"
      className="h-full w-60 shrink-0 border-r border-border bg-background"
    >
      <SidebarBody props={props} />
    </aside>
  );
}
