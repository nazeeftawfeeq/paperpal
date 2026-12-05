import { useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Clock,
  Compass,
  FileText,
  FileUp,
  Folder as FolderIcon,
  FolderPlus,
  FolderUp,
  Home,
  Moon,
  Newspaper,
  PanelLeft,
  PanelRight,
  Puzzle,
  Search,
  Settings,
  Sparkles,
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
import type { LibraryIndex } from "../../lib/api";
import { commandScore, keyLabels } from "../viewer/commands/keys";
import {
  clipDisplayTitle,
  displayTitle,
  folderPathLabel,
  searchIndex,
  sortRows,
  type FolderTrees,
} from "./libraryIndex";

export interface LibraryCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  index: LibraryIndex | null;
  trees: FolderTrees;
  attentionCount: number;
  onNavigatePath: (path: string) => void;
  onOpenFolder: (folderId: number) => void;
  onOpenDocument: (docId: number) => void;
  onOpenArticle: (clipId: number) => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onNewFolder: () => void;
  onSemanticSearch: (query: string) => void;
  onFocusSearch: () => void;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onOpenSettings: () => void;
  onConnectExtension: () => void;
  onStartGuide: () => void;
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
  index,
  trees,
  attentionCount,
  onNavigatePath,
  onOpenFolder,
  onOpenDocument,
  onOpenArticle,
  onUploadFiles,
  onUploadFolder,
  onNewFolder,
  onSemanticSearch,
  onFocusSearch,
  onToggleSidebar,
  onToggleInspector,
  onOpenSettings,
  onConnectExtension,
  onStartGuide,
}: LibraryCommandPaletteProps) {
  const { theme, toggleTheme } = useTheme();
  const { isDemo } = useUser();
  const { usage } = useUsage();
  const [query, setQuery] = useState("");

  const aiPaused = Boolean(usage && !usage.ai.enabled);
  const uploadsBlocked = isDemo || Boolean(usage && !usage.uploads.enabled);
  const trimmed = query.trim();
  const folders = index?.folders ?? [];

  // Top 8 matching papers from the library index (accent-folded when querying, recent when empty).
  const topPapers = useMemo(() => {
    if (!index || index.documents.length === 0) return [];
    if (trimmed) {
      return searchIndex(index, trimmed)
        .documents.slice(0, 8)
        .map((m) => m.doc);
    }
    return sortRows([], index.documents, "-added").documents.slice(0, 8);
  }, [index, trimmed]);

  const topArticles = useMemo(() => {
    const clips = index?.web_clips ?? [];
    if (!index || clips.length === 0) return [];
    if (trimmed) {
      return searchIndex(index, trimmed)
        .webClips.slice(0, 6)
        .map((m) => m.clip);
    }
    return [...clips]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, 6);
  }, [index, trimmed]);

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
      description="Jump to views, folders, papers, or articles, run actions, or search semantically"
      commandProps={{ loop: true, filter: commandScore, vimBindings: false }}
    >
      <CommandInput
        placeholder="Jump to a view, folder, paper, article, action, or semantic search…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        {(!trimmed || aiPaused) && <CommandEmpty>No matching command.</CommandEmpty>}

        <CommandGroup heading="Go to">
          <CommandItem
            value="My Library"
            keywords={["home", "folders", "mine", "root"]}
            onSelect={() => run(() => onNavigatePath("/library"))}
          >
            <Home />
            <span>My Library</span>
          </CommandItem>
          <CommandItem
            value="Shared with me"
            keywords={["shared", "collaborators"]}
            onSelect={() => run(() => onNavigatePath("/library/shared"))}
          >
            <Users />
            <span>Shared with me</span>
          </CommandItem>
          <CommandItem
            value="Recently added"
            keywords={["recent", "new", "latest"]}
            onSelect={() => run(() => onNavigatePath("/library/recent"))}
          >
            <Clock />
            <span>Recently added</span>
          </CommandItem>
          <CommandItem
            value="Continue reading"
            keywords={["reading", "progress", "resume"]}
            onSelect={() => run(() => onNavigatePath("/library/reading"))}
          >
            <BookOpen />
            <span>Continue reading</span>
          </CommandItem>
          {attentionCount > 0 && (
            <CommandItem
              value="Needs attention"
              keywords={["failed", "error", "stuck", "retry", "attention"]}
              onSelect={() => run(() => onNavigatePath("/library/attention"))}
            >
              <AlertCircle />
              <span>Needs attention</span>
            </CommandItem>
          )}
        </CommandGroup>

        {folders.length > 0 && (
          <CommandGroup heading="Folders">
            {folders.map((folder) => {
              const path = folderPathLabel(folder.id, trees.byId);
              return (
                <CommandItem
                  key={folder.id}
                  value={`folder ${folder.name} ${path}`}
                  keywords={[folder.name, path, folder.owner_name ?? ""]}
                  onSelect={() => run(() => onOpenFolder(folder.id))}
                >
                  <FolderIcon />
                  <span className="truncate">{folder.name}</span>
                  {path && path !== folder.name && (
                    <span className="ml-auto truncate text-xs text-muted-foreground">
                      {path}
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {topPapers.length > 0 && (
          <CommandGroup heading="Papers" forceMount>
            {topPapers.map((doc) => {
              const title = displayTitle(doc);
              const meta = [doc.author, doc.publication_year].filter(Boolean).join(" · ");
              return (
                <CommandItem
                  key={doc.id}
                  value={`paper ${doc.id} ${title}`}
                  keywords={[title, doc.title, doc.author, String(doc.publication_year ?? "")]}
                  forceMount
                  onSelect={() => run(() => onOpenDocument(doc.id))}
                >
                  <FileText />
                  <span className="truncate">{title}</span>
                  {meta && (
                    <span className="ml-auto max-w-[180px] shrink-0 truncate text-xs text-muted-foreground tabular-nums">
                      {meta}
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {topArticles.length > 0 && (
          <CommandGroup heading="Articles" forceMount>
            {topArticles.map((clip) => {
              const title = clipDisplayTitle(clip);
              const meta = [clip.site_name || clip.domain, clip.author].filter(Boolean).join(" · ");
              return (
                <CommandItem
                  key={clip.id}
                  value={`article ${clip.id} ${title}`}
                  keywords={[title, clip.author, clip.site_name, clip.domain]}
                  forceMount
                  onSelect={() => run(() => onOpenArticle(clip.id))}
                >
                  <Newspaper />
                  <span className="truncate">{title}</span>
                  {meta && (
                    <span className="ml-auto max-w-[180px] shrink-0 truncate text-xs text-muted-foreground">
                      {meta}
                    </span>
                  )}
                </CommandItem>
              );
            })}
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
            <CommandShortcut>
              <Keys spec="I" />
            </CommandShortcut>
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
            value="Chrome extension"
            keywords={["connect", "extension", "token", "browser", "side panel"]}
            onSelect={() => run(onConnectExtension)}
          >
            <Puzzle />
            <span>Chrome extension</span>
          </CommandItem>
          <CommandItem
            value="Interactive guide"
            keywords={["tour", "walkthrough", "help", "onboarding", "guide"]}
            onSelect={() => run(onStartGuide)}
          >
            <Compass />
            <span>Interactive guide</span>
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
              <Sparkles />
              <span>Semantic search for &ldquo;{trimmed}&rdquo;</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
