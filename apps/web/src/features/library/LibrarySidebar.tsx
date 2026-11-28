import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileUp,
  Folder as FolderIcon,
  FolderPlus,
  FolderUp,
  Globe,
  Home,
  Library,
  Loader2,
  LogOut,
  Moon,
  Plus,
  Puzzle,
  Sun,
  Upload,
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
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Separator } from "../../components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { Tip } from "../../components/ui/tooltip";
import { useTheme } from "../../contexts/ThemeContext";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import { logout as apiLogout } from "../../lib/api";
import { displayName, userInitials } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { ExportList } from "../export/ExportList";
import { isActive as isExportActive, type ExportItem } from "../export/useExports";
import { UploadProgressModal } from "./components/UploadProgressModal";
import type { UploadItem } from "./types/upload";
import type { FolderTreeNode, ViewMode } from "./types";

const NAV_VIEWS: ReadonlyArray<{
  id: ViewMode;
  label: string;
  icon: typeof Library;
}> = [
  { id: "all", label: "All Papers", icon: Library },
  { id: "home", label: "My Library", icon: Home },
  { id: "shared-with-me", label: "Shared with me", icon: Users },
  { id: "webclips", label: "Web Clips", icon: Globe },
];

export interface LibrarySidebarProps {
  open: boolean;
  isOverlay: boolean;
  isPhone: boolean;
  onOpenChange: (open: boolean) => void;
  viewMode: ViewMode;
  currentFolderId: number | null;
  onSelectView: (mode: ViewMode) => void;
  onSelectFolder: (folderId: number) => void;
  folderTree: FolderTreeNode[];
  expandedFolders: Set<number>;
  loadingTreeIds: Set<number>;
  onToggleFolderExpand: (folderId: number, loaded: boolean) => void;
  onUploadFilesClick: () => void;
  onUploadFolderClick: () => void;
  onNewFolderClick: () => void;
  uploading: boolean;
  uploads: UploadItem[];
  uploadsOpen: boolean;
  onUploadsOpenChange: (open: boolean) => void;
  onRemoveUpload: (id: number) => void;
  onRetryUpload: (id: number) => void;
  onCancelUpload: (id: number) => void;
  exports: ExportItem[];
  exportsOpen: boolean;
  onExportsOpenChange: (open: boolean) => void;
  onDownloadExport: (item: ExportItem) => void;
  onCancelExport: (id: string) => void;
  onRemoveExport: (id: string) => void;
}

function FolderTreeItem({
  node,
  depth,
  currentFolderId,
  expandedFolders,
  loadingTreeIds,
  onToggleExpand,
  onSelectFolder,
}: {
  node: FolderTreeNode;
  depth: number;
  currentFolderId: number | null;
  expandedFolders: Set<number>;
  loadingTreeIds: Set<number>;
  onToggleExpand: (id: number, loaded: boolean) => void;
  onSelectFolder: (id: number) => void;
}) {
  const { folder } = node;
  const isActive = currentFolderId === folder.id;
  const hasChildren = folder.children_count > 0 || node.children.length > 0;
  const isExpanded = expandedFolders.has(folder.id);
  const isLoading = loadingTreeIds.has(folder.id);

  return (
    <div>
      <div
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        className={cn(
          "group flex items-center gap-1 rounded-md pr-2 text-sm transition-colors",
          isActive
            ? "bg-primary/10 font-medium text-primary"
            : "text-foreground/80 hover:bg-accent hover:text-foreground",
        )}
      >
        <button
          type="button"
          disabled={!hasChildren}
          onClick={() => onToggleExpand(folder.id, node.loaded)}
          aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-0"
        >
          {isLoading ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : hasChildren ? (
            isExpanded ? (
              <ChevronDown className="size-3.5" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden />
            )
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => onSelectFolder(folder.id)}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
        >
          <FolderIcon
            className={cn(
              "size-3.5 shrink-0",
              isActive ? "text-primary" : "text-muted-foreground",
            )}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          {folder.documents_count > 0 && (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {folder.documents_count}
            </span>
          )}
        </button>
      </div>

      {isExpanded && node.children.length > 0 && (
        <div>
          {node.children.map((child) => (
            <FolderTreeItem
              key={child.folder.id}
              node={child}
              depth={depth + 1}
              currentFolderId={currentFolderId}
              expandedFolders={expandedFolders}
              loadingTreeIds={loadingTreeIds}
              onToggleExpand={onToggleExpand}
              onSelectFolder={onSelectFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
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
  const { theme, toggleTheme } = useTheme();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const name = displayName(currentUser);
  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const uploadBlockReason = isDemo
    ? "Uploads and new folders are disabled in the demo account."
    : usage?.uploads.message || "Uploads are currently paused.";

  const activeUploadCount = props.uploads.filter(
    (u) => u.status !== "completed" && u.status !== "failed",
  ).length;
  const activeExportCount = props.exports.filter(isExportActive).length;

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await apiLogout();
    } catch {
      /* session may already be expired */
    } finally {
      window.location.replace("/login");
    }
  };

  const docsQuota = usage?.quotas.documents;
  const aiQuota = usage?.quotas.ai_questions;
  const showQuotas = Boolean(
    usage && !usage.exempt && (docsQuota?.limit !== null || aiQuota?.limit !== null),
  );

  const uploadTriggerButton = (
    <Button
      type="button"
      variant="default"
      disabled={props.uploading || isDemo}
      className="h-9 w-full justify-between px-3 text-sm"
    >
      <span className="inline-flex items-center gap-2">
        {props.uploading ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Plus className="size-4" aria-hidden />
        )}
        <span>{props.uploading ? "Uploading…" : "Add new"}</span>
      </span>
      <ChevronDown className="size-3.5 opacity-80" aria-hidden />
    </Button>
  );

  const exportsTrigger = (
    <button
      type="button"
      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <span className="inline-flex items-center gap-2">
        {activeExportCount > 0 ? (
          <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
        ) : (
          <Download className="size-3.5" aria-hidden />
        )}
        Exports
      </span>
      <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
        {props.exports.length}
      </Badge>
    </button>
  );

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      {/* Primary "+ Add new" / Upload dropdown */}
      <div className="p-3">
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

      {/* Scrollable navigation: Views + Folder tree */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        <nav aria-label="Library views" className="space-y-0.5">
          {NAV_VIEWS.map(({ id, label, icon: Icon }) => {
            const active = props.viewMode === id && props.currentFolderId === null;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  props.onSelectView(id);
                  onNavigateDone?.();
                }}
                className={cn(
                  " flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors",
                  active
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-foreground/80 hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "size-4 shrink-0",
                    active ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Collapsible Folders tree */}
        <div className="mt-5">
          <div className="flex items-center justify-between px-2.5 pb-1">
            <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Folders
            </span>
            {!isDemo && (
              <Tip label="New folder">
                <button
                  type="button"
                  aria-label="Create new folder"
                  onClick={() => {
                    onNavigateDone?.();
                    props.onNewFolderClick();
                  }}
                  className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-3.5" aria-hidden />
                </button>
              </Tip>
            )}
          </div>

          {props.folderTree.length === 0 ? (
            <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
              No folders yet
            </p>
          ) : (
            <div role="tree" aria-label="Folders" className="space-y-0.5">
              {props.folderTree.map((node) => (
                <FolderTreeItem
                  key={node.folder.id}
                  node={node}
                  depth={0}
                  currentFolderId={props.currentFolderId}
                  expandedFolders={props.expandedFolders}
                  loadingTreeIds={props.loadingTreeIds}
                  onToggleExpand={props.onToggleFolderExpand}
                  onSelectFolder={(id) => {
                    props.onSelectFolder(id);
                    onNavigateDone?.();
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom utility strip: Uploads, Exports, Account */}
      <div className="shrink-0 border-t border-border p-2.5 space-y-1">
        {props.uploads.length > 0 && (
          <UploadProgressModal
            uploads={props.uploads}
            open={props.uploadsOpen}
            onOpenChange={props.onUploadsOpenChange}
            onRemove={props.onRemoveUpload}
            onRetry={props.onRetryUpload}
            onCancel={props.onCancelUpload}
            trigger={
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <span className="inline-flex items-center gap-2">
                  {activeUploadCount > 0 ? (
                    <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
                  ) : (
                    <Upload className="size-3.5" aria-hidden />
                  )}
                  Uploads
                </span>
                <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                  {activeUploadCount > 0 ? activeUploadCount : props.uploads.length}
                </Badge>
              </button>
            }
          />
        )}

        {props.exports.length > 0 &&
          (props.isPhone ? (
            <Sheet open={props.exportsOpen} onOpenChange={props.onExportsOpenChange}>
              <div onClick={() => props.onExportsOpenChange(true)}>{exportsTrigger}</div>
              <SheetContent side="bottom" className="gap-0 p-0">
                <SheetHeader className="border-b border-border px-4 py-3">
                  <SheetTitle className="text-sm">Exports</SheetTitle>
                  <SheetDescription className="text-xs">
                    Annotated PDFs ready to download
                  </SheetDescription>
                </SheetHeader>
                <div className="p-2">
                  <ExportList
                    exports={props.exports}
                    onDownload={props.onDownloadExport}
                    onCancel={props.onCancelExport}
                    onRemove={props.onRemoveExport}
                  />
                </div>
              </SheetContent>
            </Sheet>
          ) : (
            <Popover open={props.exportsOpen} onOpenChange={props.onExportsOpenChange}>
              <PopoverTrigger asChild>{exportsTrigger}</PopoverTrigger>
              <PopoverContent align="start" side="right" sideOffset={8} className="w-80 p-2">
                <div className="mb-1 px-2 pt-1 text-xs font-semibold text-foreground">
                  Exports
                </div>
                <ExportList
                  exports={props.exports}
                  onDownload={props.onDownloadExport}
                  onCancel={props.onCancelExport}
                  onRemove={props.onRemoveExport}
                />
              </PopoverContent>
            </Popover>
          ))}

        {/* Account popover */}
        {currentUser && (
          <Popover open={userMenuOpen} onOpenChange={setUserMenuOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={userMenuOpen}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent"
              >
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
                >
                  {userInitials(name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {name}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {isDemo ? "Demo account" : currentUser.email || currentUser.username}
                  </span>
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" side="top" sideOffset={8} className="w-64 p-1.5">
              <div className="px-2.5 py-2">
                <div className="text-[11px] text-muted-foreground">
                  {isDemo ? "Signed in as (demo)" : "Signed in as"}
                </div>
                <div className="truncate text-sm font-medium text-foreground">
                  {name}
                </div>
                {currentUser.email && (
                  <div className="truncate text-xs text-muted-foreground">
                    {currentUser.email}
                  </div>
                )}
              </div>

              {showQuotas && (
                <>
                  <Separator className="my-1" />
                  <div className="space-y-1 px-2.5 py-1.5 text-xs">
                    {docsQuota && docsQuota.limit !== null && (
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>Documents</span>
                        <span className="font-medium tabular-nums text-foreground">
                          {docsQuota.used} / {docsQuota.limit}
                        </span>
                      </div>
                    )}
                    {aiQuota && aiQuota.limit !== null && aiQuota.remaining !== null && (
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>{usage?.shared_pool ? "Demo AI left" : "AI questions left"}</span>
                        <span className="font-medium tabular-nums text-foreground">
                          {aiQuota.remaining} / {aiQuota.limit}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}

              <Separator className="my-1" />

              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
                >
                  {theme === "dark" ? (
                    <Sun className="size-4 text-muted-foreground" aria-hidden />
                  ) : (
                    <Moon className="size-4 text-muted-foreground" aria-hidden />
                  )}
                  <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                </button>

                <Link
                  to="/connect-extension"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onNavigateDone?.();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
                >
                  <Puzzle className="size-4 text-muted-foreground" aria-hidden />
                  <span>Connect extension</span>
                </Link>
              </div>

              <Separator className="my-1" />

              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
              >
                <LogOut className="size-4" aria-hidden />
                <span>{loggingOut ? "Logging out…" : "Log out"}</span>
              </button>
            </PopoverContent>
          </Popover>
        )}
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
            <SheetDescription>Views, folders, uploads, and account settings</SheetDescription>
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
