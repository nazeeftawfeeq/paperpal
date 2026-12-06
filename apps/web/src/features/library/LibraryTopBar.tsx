import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ChevronRight,
  Command,
  Compass,
  Download,
  HelpCircle,
  Keyboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from "lucide-react";

import { PaperPalLogo } from "../../components/PaperPalLogo";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Separator } from "../../components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../../components/ui/sheet";
import { Tip } from "../../components/ui/tooltip";
import { useTheme } from "../../contexts/ThemeContext";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import { logout as apiLogout, type IndexFolder } from "../../lib/api";
import { displayName, userInitials } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { ExportList } from "../export/ExportList";
import { isActive as isExportActive, type ExportItem } from "../export/useExports";
import { useOptionalGuide } from "../guide/GuideContext";
import type { SettingsTab } from "../settings/SettingsModal";
import { keyLabels, shortcutText } from "../viewer/commands/keys";
import {
  libraryRouteLabel,
  libraryRoutePath,
  type LibraryRoute,
} from "./libraryIndex";
import { ExtensionButton } from "../extension/ExtensionButton";
import { FolderDropZone } from "./FolderDropZone";

export interface LibraryTopBarProps {
  route: LibraryRoute;
  crumbs: readonly IndexFolder[];
  isSearching: boolean;
  onClearSearch: () => void;
  searchSlot: ReactNode;
  isPhone: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onOpenPalette: () => void;
  exports: ExportItem[];
  exportsOpen: boolean;
  onExportsOpenChange: (open: boolean) => void;
  onDownloadExport: (item: ExportItem) => void;
  onCancelExport: (id: string) => void;
  onRemoveExport: (id: string) => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  /** The extension popover (opened by its puzzle button, or by `/connect-extension`). */
  extensionOpen: boolean;
  onExtensionOpenChange: (open: boolean) => void;
}

function ExportsTrigger({
  exports,
  isPhone,
  open,
  onOpenChange,
  onDownload,
  onCancel,
  onRemove,
}: {
  exports: ExportItem[];
  isPhone: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDownload: (item: ExportItem) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (exports.length === 0) return null;

  const activeCount = exports.filter(isExportActive).length;
  const triggerBtn = (
    <button
      type="button"
      aria-label={`Exports (${exports.length})`}
      aria-expanded={open}
      className={cn(
        "pp-top-btn inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent",
        open && "bg-accent",
      )}
    >
      {activeCount > 0 ? (
        <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
      ) : (
        <Download className="size-3.5 text-muted-foreground" aria-hidden />
      )}
      <span className="tabular-nums">{exports.length}</span>
    </button>
  );

  if (isPhone) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{triggerBtn}</SheetTrigger>
        <SheetContent side="bottom" className="gap-0 p-0">
          <SheetHeader className="border-b border-border px-4 py-3">
            <SheetTitle className="text-sm">Exports</SheetTitle>
            <SheetDescription className="text-xs">
              Annotated PDFs ready to download
            </SheetDescription>
          </SheetHeader>
          <div className="p-2">
            <ExportList
              exports={exports}
              onDownload={onDownload}
              onCancel={onCancel}
              onRemove={onRemove}
            />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tip label="Exports">
        <PopoverTrigger asChild>{triggerBtn}</PopoverTrigger>
      </Tip>
      <PopoverContent align="end" sideOffset={8} className="w-80 p-2">
        <div className="mb-1 px-2 pt-1 text-xs font-semibold text-foreground">
          Exports
        </div>
        <ExportList
          exports={exports}
          onDownload={onDownload}
          onCancel={onCancel}
          onRemove={onRemove}
        />
      </PopoverContent>
    </Popover>
  );
}

const LIBRARY_SHORTCUTS: ReadonlyArray<{ label: string; keys: string[] }> = [
  { label: "Command palette", keys: ["Mod+K"] },
  { label: "Focus search", keys: ["/"] },
  { label: "Move down / up", keys: ["J", "K"] },
  { label: "Open selected item", keys: ["Enter"] },
  { label: "Toggle row selection", keys: ["Space"] },
  { label: "Select all visible items", keys: ["Mod+A"] },
  { label: "Toggle details inspector", keys: ["I"] },
  { label: "Cite focused paper", keys: ["C"] },
  { label: "Clear selection / close", keys: ["Escape"] },
];

function ShortcutKeys({ spec }: { spec: string }) {
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {keyLabels(spec).map((k, i) => (
        <kbd
          key={i}
          className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-sans text-[11px] leading-none font-medium text-muted-foreground"
        >
          {k}
        </kbd>
      ))}
    </span>
  );
}

function HelpGuideMenu() {
  const guide = useOptionalGuide();
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tip label="Help & guide">
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Help and guide"
              aria-expanded={open}
              data-guide-anchor="help"
              className="pp-top-btn size-8 text-muted-foreground hover:text-foreground"
            >
              <HelpCircle className="size-4" aria-hidden />
            </Button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent align="end" side="bottom" sideOffset={8} className="w-56 p-1.5">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              guide?.startGuide("library");
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
          >
            <Compass className="size-4 text-muted-foreground" aria-hidden />
            <span>Interactive guide</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setShortcutsOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
          >
            <Keyboard className="size-4 text-muted-foreground" aria-hidden />
            <span>Keyboard shortcuts</span>
          </button>
        </PopoverContent>
      </Popover>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Library keyboard shortcuts</DialogTitle>
            <DialogDescription>
              Press <ShortcutKeys spec="Mod+K" /> anytime to jump to views, folders, papers, or actions.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
            {LIBRARY_SHORTCUTS.map((item) => (
              <div key={item.label} className="contents">
                <dt className="font-normal text-foreground">{item.label}</dt>
                <dd className="m-0 flex items-center justify-end gap-1">
                  {item.keys.map((k, i) => (
                    <span key={k} className="inline-flex items-center gap-1">
                      {i > 0 && <span className="text-xs text-muted-foreground">/</span>}
                      <ShortcutKeys spec={k} />
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AccountMenu({
  onOpenSettings,
}: {
  onOpenSettings: (tab?: SettingsTab) => void;
}) {
  const { currentUser, isDemo } = useUser();
  const { usage } = useUsage();
  const { theme, toggleTheme } = useTheme();
  const guide = useOptionalGuide();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  if (!currentUser) return null;

  const name = displayName(currentUser);
  const docsQuota = usage?.quotas.documents;
  const aiQuota = usage?.quotas.ai_questions;
  const showQuotas = Boolean(
    usage && !usage.exempt && (docsQuota?.limit !== null || aiQuota?.limit !== null),
  );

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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={name}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Account menu"
            aria-expanded={open}
            data-guide-anchor="help-phone"
            className="pp-top-btn relative inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-accent"
          >
            <span
              aria-hidden
              className="flex size-7 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
            >
              {userInitials(name)}
            </span>
            <span className="sr-only">{name}</span>
          </button>
        </PopoverTrigger>
      </Tip>

      <PopoverContent align="end" side="bottom" sideOffset={8} className="w-64 p-1.5">
        <div className="px-2.5 py-2">
          <div className="text-[11px] text-muted-foreground">
            {isDemo ? "Signed in as (demo)" : "Signed in as"}
          </div>
          <div className="truncate text-sm font-medium text-foreground">{name}</div>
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
            onClick={() => {
              setOpen(false);
              onOpenSettings("profile");
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
          >
            <Settings className="size-4 text-muted-foreground" aria-hidden />
            <span>Settings</span>
          </button>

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

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              guide?.startGuide("library");
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
          >
            <Compass className="size-4 text-muted-foreground" aria-hidden />
            <span>Interactive guide</span>
          </button>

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
  );
}

export function LibraryTopBar({
  route,
  crumbs,
  isSearching,
  onClearSearch,
  searchSlot,
  isPhone,
  sidebarOpen,
  onToggleSidebar,
  inspectorOpen,
  onToggleInspector,
  onOpenPalette,
  exports,
  exportsOpen,
  onExportsOpenChange,
  onDownloadExport,
  onCancelExport,
  onRemoveExport,
  onOpenSettings,
  extensionOpen,
  onExtensionOpenChange,
}: LibraryTopBarProps) {
  const isSharedFolderRoute =
    route.kind === "folder" && crumbs.length > 0 && crumbs[0].my_role !== "owner";

  const rootLabel = isSharedFolderRoute ? "Shared with me" : libraryRouteLabel(route);
  const rootTo = isSharedFolderRoute
    ? "/library/shared"
    : route.kind === "folder"
      ? "/library"
      : libraryRoutePath(route);

  const rootIsCurrent = crumbs.length === 0 && !isSearching;
  // Drag-and-drop: "My Library" (root) and owned folder segments accept moved items.
  const rootDropDest =
    route.kind === "library" || (route.kind === "folder" && !isSharedFolderRoute)
      ? null
      : undefined;

  return (
    <header className="shrink-0 border-b border-border bg-background">
      {/* 48 px static top bar (matches viewer TopBar) */}
      <div className="flex h-12 items-center justify-between gap-2 px-3">
        {/* Left: sidebar toggle + PaperPal mark + instant index-derived breadcrumbs */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Tip label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle sidebar"
              aria-expanded={sidebarOpen}
              data-guide="library-menu"
              onClick={onToggleSidebar}
              className="pp-top-btn size-8 shrink-0 text-muted-foreground hover:text-foreground"
            >
              {isPhone ? (
                <Menu className="size-4" aria-hidden />
              ) : (
                <PanelLeft className="size-4" aria-hidden />
              )}
            </Button>
          </Tip>

          <Link
            to="/library"
            aria-label="PaperPal"
            onClick={() => {
              if (isSearching) onClearSearch();
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-accent"
          >
            <PaperPalLogo className="size-6" />
            <span className="hidden text-sm font-semibold tracking-tight text-foreground sm:inline">
              PaperPal
            </span>
          </Link>

          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs"
          >
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />

            <FolderDropZone dest={rootDropDest} className="shrink-0 rounded">
              {rootIsCurrent ? (
                <span
                  aria-current="page"
                  data-breadcrumb-root={route.kind}
                  className="block shrink-0 px-1.5 py-0.5 font-medium text-foreground"
                >
                  {rootLabel}
                </span>
              ) : (
                <Link
                  to={rootTo}
                  data-breadcrumb-root={isSharedFolderRoute ? "shared" : route.kind === "folder" ? "library" : route.kind}
                  onClick={() => {
                    if (isSearching) onClearSearch();
                  }}
                  className="block shrink-0 rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {rootLabel}
                </Link>
              )}
            </FolderDropZone>

            {crumbs.map((crumb, idx) => {
              const isLast = idx === crumbs.length - 1 && !isSearching;
              return (
                <span key={crumb.id} className="flex min-w-0 items-center gap-1">
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground/60"
                    aria-hidden
                  />
                  <FolderDropZone
                    dest={crumb.my_role === "owner" ? crumb.id : undefined}
                    className="flex min-w-0 rounded"
                  >
                    {isLast ? (
                      <span
                        aria-current="page"
                        data-breadcrumb-folder-id={crumb.id}
                        className="max-w-[160px] truncate px-1 font-medium text-foreground sm:max-w-[220px]"
                      >
                        {crumb.name}
                      </span>
                    ) : (
                      <Link
                        to={`/library/f/${crumb.id}`}
                        data-breadcrumb-folder-id={crumb.id}
                        onClick={() => {
                          if (isSearching) onClearSearch();
                        }}
                        className="max-w-[140px] truncate rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        {crumb.name}
                      </Link>
                    )}
                  </FolderDropZone>
                </span>
              );
            })}

            {isSearching && (
              <span className="flex shrink-0 items-center gap-1">
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground/60"
                  aria-hidden
                />
                <span
                  aria-current="page"
                  className="px-1 font-medium text-foreground"
                >
                  Search
                </span>
              </span>
            )}
          </nav>
        </div>

        {/* Centered search bar on tablet & desktop */}
        {!isPhone && (
          <div className="flex w-full max-w-sm shrink-0 justify-center lg:max-w-md xl:max-w-lg">
            {searchSlot}
          </div>
        )}

        {/* Right utility cluster: the Chrome extension and Palette, Help (not on phones: the
            extension runs in desktop Chrome), conditional Exports pill, Inspector, Account. It
            mirrors the left side's flex-1 to keep the search centred; on phones (search on its own
            row) it takes only its buttons' width so the breadcrumb isn't squeezed into half the bar. */}
        <div
          className={cn(
            "flex items-center justify-end gap-1",
            isPhone ? "shrink-0" : "min-w-0 flex-1",
          )}
        >
          {!isPhone && (
            <>
              <ExtensionButton
                open={extensionOpen}
                onOpenChange={onExtensionOpenChange}
                onManage={() => onOpenSettings("extension")}
              />
              <Tip label={`Command palette (${shortcutText("Mod+K")})`}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Command palette"
                  onClick={onOpenPalette}
                  className="pp-top-btn size-8 text-muted-foreground hover:text-foreground"
                >
                  <Command className="size-4" aria-hidden />
                </Button>
              </Tip>
              <HelpGuideMenu />
            </>
          )}

          <ExportsTrigger
            exports={exports}
            isPhone={isPhone}
            open={exportsOpen}
            onOpenChange={onExportsOpenChange}
            onDownload={onDownloadExport}
            onCancel={onCancelExport}
            onRemove={onRemoveExport}
          />

          <Tip label={inspectorOpen ? "Hide details" : "Show details"}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle details inspector"
              aria-pressed={inspectorOpen}
              onClick={onToggleInspector}
              className={cn(
                "pp-top-btn size-8",
                inspectorOpen
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <PanelRight className="size-4" aria-hidden />
            </Button>
          </Tip>

          <AccountMenu onOpenSettings={onOpenSettings} />
        </div>
      </div>

      {/* Compact search row below top bar on phones (< 768px) */}
      {isPhone && (
        <div className="border-t border-border/70 px-3 py-1.5">{searchSlot}</div>
      )}
    </header>
  );
}
