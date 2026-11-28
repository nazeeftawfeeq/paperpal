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
          "tw:group tw:flex tw:items-center tw:gap-1 tw:rounded-md tw:pr-2 tw:text-sm tw:transition-colors",
          isActive
            ? "tw:bg-primary/10 tw:font-medium tw:text-primary"
            : "tw:text-foreground/80 tw:hover:bg-accent tw:hover:text-foreground",
        )}
      >
        <button
          type="button"
          disabled={!hasChildren}
          onClick={() => onToggleExpand(folder.id, node.loaded)}
          aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
          className="pp-compact-icon tw:inline-flex tw:size-5 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:text-foreground tw:disabled:opacity-0"
        >
          {isLoading ? (
            <Loader2 className="tw:size-3 tw:animate-spin" aria-hidden />
          ) : hasChildren ? (
            isExpanded ? (
              <ChevronDown className="tw:size-3.5" aria-hidden />
            ) : (
              <ChevronRight className="tw:size-3.5" aria-hidden />
            )
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => onSelectFolder(folder.id)}
          className="pp-compact tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-2 tw:py-1.5 tw:text-left"
        >
          <FolderIcon
            className={cn(
              "tw:size-3.5 tw:shrink-0",
              isActive ? "tw:text-primary" : "tw:text-muted-foreground",
            )}
            aria-hidden
          />
          <span className="tw:min-w-0 tw:flex-1 tw:truncate">{folder.name}</span>
          {folder.documents_count > 0 && (
            <span className="tw:text-[11px] tw:tabular-nums tw:text-muted-foreground">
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
      className="tw:h-9 tw:w-full tw:justify-between tw:px-3 tw:text-sm"
    >
      <span className="tw:inline-flex tw:items-center tw:gap-2">
        {props.uploading ? (
          <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden />
        ) : (
          <Plus className="tw:size-4" aria-hidden />
        )}
        <span>{props.uploading ? "Uploading…" : "Add new"}</span>
      </span>
      <ChevronDown className="tw:size-3.5 tw:opacity-80" aria-hidden />
    </Button>
  );

  const exportsTrigger = (
    <button
      type="button"
      className="pp-compact tw:flex tw:w-full tw:items-center tw:justify-between tw:gap-2 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-xs tw:font-medium tw:text-muted-foreground tw:transition-colors tw:hover:bg-accent tw:hover:text-foreground"
    >
      <span className="tw:inline-flex tw:items-center tw:gap-2">
        {activeExportCount > 0 ? (
          <Loader2 className="tw:size-3.5 tw:animate-spin tw:text-primary" aria-hidden />
        ) : (
          <Download className="tw:size-3.5" aria-hidden />
        )}
        Exports
      </span>
      <Badge variant="secondary" className="tw:h-4.5 tw:px-1.5 tw:text-[11px] tw:tabular-nums">
        {props.exports.length}
      </Badge>
    </button>
  );

  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:bg-background tw:text-foreground">
      {/* Primary "+ Add new" / Upload dropdown */}
      <div className="tw:p-3">
        {isDemo ? (
          <Tip label={uploadBlockReason}>
            <span className="tw:block tw:w-full">{uploadTriggerButton}</span>
          </Tip>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{uploadTriggerButton}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="tw:w-52">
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
      <div className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:px-2.5 tw:pb-3">
        <nav aria-label="Library views" className="tw:space-y-0.5">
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
                  "pp-compact tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-left tw:text-sm tw:transition-colors",
                  active
                    ? "tw:bg-primary/10 tw:font-medium tw:text-primary"
                    : "tw:text-foreground/80 tw:hover:bg-accent tw:hover:text-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "tw:size-4 tw:shrink-0",
                    active ? "tw:text-primary" : "tw:text-muted-foreground",
                  )}
                  aria-hidden
                />
                <span className="tw:truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Collapsible Folders tree */}
        <div className="tw:mt-5">
          <div className="tw:flex tw:items-center tw:justify-between tw:px-2.5 tw:pb-1">
            <span className="tw:text-[11px] tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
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
                  className="pp-compact-icon tw:inline-flex tw:size-5 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:transition-colors tw:hover:bg-accent tw:hover:text-foreground"
                >
                  <Plus className="tw:size-3.5" aria-hidden />
                </button>
              </Tip>
            )}
          </div>

          {props.folderTree.length === 0 ? (
            <p className="tw:px-2.5 tw:py-1.5 tw:text-xs tw:text-muted-foreground">
              No folders yet
            </p>
          ) : (
            <div role="tree" aria-label="Folders" className="tw:space-y-0.5">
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
      <div className="tw:shrink-0 tw:border-t tw:border-border tw:p-2.5 tw:space-y-1">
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
                className="pp-compact tw:flex tw:w-full tw:items-center tw:justify-between tw:gap-2 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-xs tw:font-medium tw:text-muted-foreground tw:transition-colors tw:hover:bg-accent tw:hover:text-foreground"
              >
                <span className="tw:inline-flex tw:items-center tw:gap-2">
                  {activeUploadCount > 0 ? (
                    <Loader2 className="tw:size-3.5 tw:animate-spin tw:text-primary" aria-hidden />
                  ) : (
                    <Upload className="tw:size-3.5" aria-hidden />
                  )}
                  Uploads
                </span>
                <Badge variant="secondary" className="tw:h-4.5 tw:px-1.5 tw:text-[11px] tw:tabular-nums">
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
              <SheetContent side="bottom" className="tw:gap-0 tw:p-0">
                <SheetHeader className="tw:border-b tw:border-border tw:px-4 tw:py-3">
                  <SheetTitle className="tw:text-sm">Exports</SheetTitle>
                  <SheetDescription className="tw:text-xs">
                    Annotated PDFs ready to download
                  </SheetDescription>
                </SheetHeader>
                <div className="tw:p-2">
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
              <PopoverContent align="start" side="right" sideOffset={8} className="tw:w-80 tw:p-2">
                <div className="tw:mb-1 tw:px-2 tw:pt-1 tw:text-xs tw:font-semibold tw:text-foreground">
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
                className="pp-compact tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:transition-colors tw:hover:bg-accent"
              >
                <span
                  aria-hidden
                  className="tw:flex tw:size-7 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary/12 tw:text-xs tw:font-semibold tw:text-primary"
                >
                  {userInitials(name)}
                </span>
                <span className="tw:min-w-0 tw:flex-1">
                  <span className="tw:block tw:truncate tw:text-xs tw:font-medium tw:text-foreground">
                    {name}
                  </span>
                  <span className="tw:block tw:truncate tw:text-[11px] tw:text-muted-foreground">
                    {isDemo ? "Demo account" : currentUser.email || currentUser.username}
                  </span>
                </span>
                <ChevronDown className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" side="top" sideOffset={8} className="tw:w-64 tw:p-1.5">
              <div className="tw:px-2.5 tw:py-2">
                <div className="tw:text-[11px] tw:text-muted-foreground">
                  {isDemo ? "Signed in as (demo)" : "Signed in as"}
                </div>
                <div className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
                  {name}
                </div>
                {currentUser.email && (
                  <div className="tw:truncate tw:text-xs tw:text-muted-foreground">
                    {currentUser.email}
                  </div>
                )}
              </div>

              {showQuotas && (
                <>
                  <Separator className="tw:my-1" />
                  <div className="tw:space-y-1 tw:px-2.5 tw:py-1.5 tw:text-xs">
                    {docsQuota && docsQuota.limit !== null && (
                      <div className="tw:flex tw:items-center tw:justify-between tw:text-muted-foreground">
                        <span>Documents</span>
                        <span className="tw:font-medium tw:tabular-nums tw:text-foreground">
                          {docsQuota.used} / {docsQuota.limit}
                        </span>
                      </div>
                    )}
                    {aiQuota && aiQuota.limit !== null && aiQuota.remaining !== null && (
                      <div className="tw:flex tw:items-center tw:justify-between tw:text-muted-foreground">
                        <span>{usage?.shared_pool ? "Demo AI left" : "AI questions left"}</span>
                        <span className="tw:font-medium tw:tabular-nums tw:text-foreground">
                          {aiQuota.remaining} / {aiQuota.limit}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}

              <Separator className="tw:my-1" />

              <div className="tw:space-y-0.5">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="pp-compact tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-left tw:text-sm tw:text-foreground tw:transition-colors tw:hover:bg-accent"
                >
                  {theme === "dark" ? (
                    <Sun className="tw:size-4 tw:text-muted-foreground" aria-hidden />
                  ) : (
                    <Moon className="tw:size-4 tw:text-muted-foreground" aria-hidden />
                  )}
                  <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                </button>

                <Link
                  to="/connect-extension"
                  onClick={() => {
                    setUserMenuOpen(false);
                    onNavigateDone?.();
                  }}
                  className="tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-sm tw:text-foreground tw:transition-colors tw:hover:bg-accent"
                >
                  <Puzzle className="tw:size-4 tw:text-muted-foreground" aria-hidden />
                  <span>Connect extension</span>
                </Link>
              </div>

              <Separator className="tw:my-1" />

              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="pp-compact tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2.5 tw:py-1.5 tw:text-left tw:text-sm tw:text-destructive tw:transition-colors tw:hover:bg-destructive/10"
              >
                <LogOut className="tw:size-4" aria-hidden />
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
          className="tw:w-[272px] tw:gap-0 tw:p-0 tw:sm:max-w-[272px]"
          showCloseButton={false}
        >
          <SheetHeader className="tw:sr-only">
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
      className="tw:h-full tw:w-60 tw:shrink-0 tw:border-r tw:border-border tw:bg-background"
    >
      <SidebarBody props={props} />
    </aside>
  );
}
