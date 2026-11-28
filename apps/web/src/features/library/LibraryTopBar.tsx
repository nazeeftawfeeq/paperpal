import type { RefObject } from "react";
import { BookOpen, ChevronRight, Command, Menu, PanelLeft, PanelRight } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Tip } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { shortcutText } from "../viewer/commands/keys";
import { VIEW_LABELS } from "./libraryUtils";
import { SearchBar } from "./SearchBar";
import type { LibraryData } from "./useLibraryData";

export interface LibraryTopBarProps {
  data: LibraryData;
  isPhone: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onOpenPalette: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
}

export function LibraryTopBar({
  data,
  isPhone,
  sidebarOpen,
  onToggleSidebar,
  inspectorOpen,
  onToggleInspector,
  onOpenPalette,
  searchInputRef,
}: LibraryTopBarProps) {
  const viewLabel = VIEW_LABELS[data.viewMode];

  const searchBar = (
    <SearchBar
      compact={isPhone}
      inputRef={searchInputRef}
      mode={data.searchMode}
      onModeChange={data.setSearchMode}
      filterQuery={data.filterQuery}
      onFilterQueryChange={data.setFilterQuery}
      semanticQuery={data.semanticQuery}
      onSemanticQueryChange={data.setSemanticQuery}
      semanticLoading={data.semanticLoading}
      onRunSemanticSearch={() => void data.runSemanticSearch()}
      onClearSemantic={data.clearSemanticSearch}
    />
  );

  return (
    <header className="shrink-0 border-b border-border bg-background">
      {/* 48 px static top bar (matches viewer TopBar) */}
      <div className="flex h-12 items-center justify-between gap-2 px-3">
        {/* Left: sidebar toggle + PaperPal mark + clickable breadcrumbs */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Tip label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle sidebar"
              aria-expanded={sidebarOpen}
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

          <button
            type="button"
            onClick={() => data.switchView("all")}
            className="flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-accent"
          >
            <span className="inline-flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary">
              <BookOpen className="size-3.5" aria-hidden />
            </span>
            <span className="text-sm font-semibold tracking-tight text-foreground">
              PaperPal
            </span>
          </button>

          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs"
          >
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
            <button
              type="button"
              onClick={() => data.switchView(data.viewMode)}
              className={cn(
                " shrink-0 rounded px-1.5 py-0.5 transition-colors hover:bg-accent",
                data.crumbs.length === 0
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {viewLabel}
            </button>

            {data.crumbs.map((crumb, idx) => {
              const isLast = idx === data.crumbs.length - 1;
              return (
                <span key={crumb.id} className="flex min-w-0 items-center gap-1">
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground/60"
                    aria-hidden
                  />
                  {isLast ? (
                    <span
                      aria-current="page"
                      className="max-w-[160px] truncate px-1 font-medium text-foreground sm:max-w-[220px]"
                    >
                      {crumb.name}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => data.openFolder(crumb.id)}
                      className="max-w-[140px] truncate rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {crumb.name}
                    </button>
                  )}
                </span>
              );
            })}
          </nav>
        </div>

        {/* Center/Right search bar on tablet & desktop */}
        {!isPhone && (
          <div className="flex flex-1 justify-end">{searchBar}</div>
        )}

        {/* Right utility buttons */}
        <div className="flex shrink-0 items-center gap-1">
          {!isPhone && (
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
          )}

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
        </div>
      </div>

      {/* Compact search row below top bar on phones (< 768px) */}
      {isPhone && (
        <div className="border-t border-border/70 px-3 py-1.5">{searchBar}</div>
      )}
    </header>
  );
}
