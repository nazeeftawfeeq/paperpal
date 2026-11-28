import { useEffect, useState } from "react";
import {
  FileUp,
  Folder as FolderIcon,
  FolderPlus,
  FolderUp,
  Globe,
  Home,
  Library,
  Moon,
  PanelLeft,
  PanelRight,
  Puzzle,
  Search,
  Settings,
  Sun,
  Users,
} from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "../../components/ui/command";
import { useTheme } from "../../contexts/ThemeContext";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import type { Folder } from "../../lib/api";
import {
  commandScore,
  isMac,
  isTypingTarget,
  keyLabels,
  matchesKey,
} from "../viewer/commands/keys";
import type { Row, ViewMode } from "./types";

export interface LibraryCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: Folder[];
  onSwitchView: (mode: ViewMode) => void;
  onOpenFolder: (folderId: number) => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onNewFolder: () => void;
  onSemanticSearch: (query: string) => void;
  onFocusSearch: () => void;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onOpenSettings: () => void;
  onConnectExtension: () => void;
  // Keyboard navigation hooks
  focusedRow: Row | null;
  onMoveFocus: (delta: 1 | -1) => void;
  onOpenFocusedRow: () => void;
  onEscape: () => void;
}

function Keys({ spec }: { spec: string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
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

export function LibraryCommandPalette({
  open,
  onOpenChange,
  folders,
  onSwitchView,
  onOpenFolder,
  onUploadFiles,
  onUploadFolder,
  onNewFolder,
  onSemanticSearch,
  onFocusSearch,
  onToggleSidebar,
  onToggleInspector,
  onOpenSettings,
  onConnectExtension,
  focusedRow,
  onMoveFocus,
  onOpenFocusedRow,
  onEscape,
}: LibraryCommandPaletteProps) {
  const { theme, toggleTheme } = useTheme();
  const { isDemo } = useUser();
  const { usage } = useUsage();
  const [query, setQuery] = useState("");

  const aiPaused = Boolean(usage && !usage.ai.enabled);
  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const trimmed = query.trim();

  // Global library keyboard shortcuts: Cmd/Ctrl+K, /, ↑, ↓, Enter, Esc
  useEffect(() => {
    const mac = isMac();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;

      // Toggle palette with Mod+K even inside the palette
      if (matchesKey(e, "Mod+K", mac)) {
        const inPalette = target?.closest?.("[role=dialog]:has([cmdk-root])");
        e.preventDefault();
        if (inPalette) {
          onOpenChange(inPalette.getAttribute("data-state") === "closed");
        } else {
          onOpenChange(!open);
        }
        return;
      }

      // Skip other shortcuts while any dialog/menu/sheet is open
      const overlay = target?.closest?.(
        "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]",
      );
      if (overlay && overlay.getAttribute("data-state") !== "closed") return;

      const typing = !overlay && isTypingTarget(target);

      if (e.key === "Escape") {
        if (typing) {
          target?.blur?.();
        }
        onEscape();
        return;
      }

      if (typing) return;

      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onFocusSearch();
        return;
      }

      const inInteractive = Boolean(
        target?.closest?.("button, a[href], [role=button], [role=menuitem], [role=treeitem]"),
      );

      if (e.key === "ArrowDown" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        onMoveFocus(1);
        return;
      }
      if (e.key === "ArrowUp" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        onMoveFocus(-1);
        return;
      }
      if (e.key === "Enter" && focusedRow && !inInteractive) {
        e.preventDefault();
        onOpenFocusedRow();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusedRow, onEscape, onFocusSearch, onMoveFocus, onOpenChange, onOpenFocusedRow, open]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    setQuery("");
    window.setTimeout(fn, 0);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery("");
      }}
      title="Library commands"
      description="Jump to views or folders, run actions, or search semantically"
      commandProps={{ loop: true, filter: commandScore, vimBindings: false }}
    >
      <CommandInput
        placeholder="Jump to a view, folder, action, or semantic search…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        {!trimmed && <CommandEmpty>No matching command.</CommandEmpty>}

        <CommandGroup heading="Views">
          <CommandItem value="All Papers" keywords={["all", "papers", "library"]} onSelect={() => run(() => onSwitchView("all"))}>
            <Library />
            <span>All Papers</span>
          </CommandItem>
          <CommandItem value="My Library" keywords={["home", "folders", "mine"]} onSelect={() => run(() => onSwitchView("home"))}>
            <Home />
            <span>My Library</span>
          </CommandItem>
          <CommandItem value="Shared with me" keywords={["shared", "collaborators"]} onSelect={() => run(() => onSwitchView("shared-with-me"))}>
            <Users />
            <span>Shared with me</span>
          </CommandItem>
          <CommandItem value="Web Clips" keywords={["clips", "extension", "web"]} onSelect={() => run(() => onSwitchView("webclips"))}>
            <Globe />
            <span>Web Clips</span>
          </CommandItem>
        </CommandGroup>

        {folders.length > 0 && (
          <CommandGroup heading="Folders">
            {folders.map((folder) => (
              <CommandItem
                key={folder.id}
                value={`folder ${folder.name} ${folder.path}`}
                keywords={[folder.name, folder.path]}
                onSelect={() => run(() => onOpenFolder(folder.id))}
              >
                <FolderIcon />
                <span className="truncate">{folder.name}</span>
                {folder.path && folder.path !== folder.name && (
                  <span className="ml-auto truncate text-xs text-muted-foreground">
                    {folder.path}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Actions">
          <CommandItem
            value="Upload PDFs"
            keywords={["add", "import", "file"]}
            disabled={uploadsBlocked}
            onSelect={() => run(onUploadFiles)}
          >
            <FileUp />
            <span>Upload PDFs</span>
          </CommandItem>
          <CommandItem
            value="Upload folder"
            keywords={["directory", "bulk", "import"]}
            disabled={uploadsBlocked}
            onSelect={() => run(onUploadFolder)}
          >
            <FolderUp />
            <span>Upload folder</span>
          </CommandItem>
          <CommandItem
            value="New folder"
            keywords={["create", "directory"]}
            disabled={isDemo}
            onSelect={() => run(onNewFolder)}
          >
            <FolderPlus />
            <span>New folder</span>
          </CommandItem>
          <CommandItem
            value="Focus search"
            keywords={["filter", "find"]}
            onSelect={() => run(onFocusSearch)}
          >
            <Search />
            <span>Focus search</span>
            <CommandShortcut>
              <Keys spec="/" />
            </CommandShortcut>
          </CommandItem>
          <CommandItem
            value="Toggle sidebar"
            keywords={["navigation", "panel"]}
            onSelect={() => run(onToggleSidebar)}
          >
            <PanelLeft />
            <span>Toggle sidebar</span>
          </CommandItem>
          <CommandItem
            value="Toggle details inspector"
            keywords={["inspector", "summary", "panel"]}
            onSelect={() => run(onToggleInspector)}
          >
            <PanelRight />
            <span>Toggle details inspector</span>
          </CommandItem>
          <CommandItem
            value={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            keywords={["theme", "dark", "light", "appearance"]}
            onSelect={() => run(toggleTheme)}
          >
            {theme === "dark" ? <Sun /> : <Moon />}
            <span>{theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}</span>
          </CommandItem>
          <CommandItem
            value="Settings"
            keywords={["profile", "account", "name", "usage", "quotas", "appearance", "delete"]}
            onSelect={() => run(onOpenSettings)}
          >
            <Settings />
            <span>Settings</span>
          </CommandItem>
          <CommandItem
            value="Connect Chrome extension"
            keywords={["extension", "token", "browser"]}
            onSelect={() => run(onConnectExtension)}
          >
            <Puzzle />
            <span>Connect extension</span>
          </CommandItem>
        </CommandGroup>

        {trimmed && !aiPaused && (
          <CommandGroup heading="Semantic Search" forceMount>
            <CommandItem
              value={`semantic search ${trimmed}`}
              keywords={[trimmed]}
              forceMount
              onSelect={() => run(() => onSemanticSearch(trimmed))}
            >
              <Search />
              <span>Semantic search for &ldquo;{trimmed}&rdquo;</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
