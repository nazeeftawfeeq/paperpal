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
    <header className="tw:shrink-0 tw:border-b tw:border-border tw:bg-background">
      {/* 48 px static top bar (matches viewer TopBar) */}
      <div className="tw:flex tw:h-12 tw:items-center tw:justify-between tw:gap-2 tw:px-3">
        {/* Left: sidebar toggle + PaperPal mark + clickable breadcrumbs */}
        <div className="tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-1.5">
          <Tip label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle sidebar"
              aria-expanded={sidebarOpen}
              onClick={onToggleSidebar}
              className="pp-top-btn tw:size-8 tw:shrink-0 tw:text-muted-foreground tw:hover:text-foreground"
            >
              {isPhone ? (
                <Menu className="tw:size-4" aria-hidden />
              ) : (
                <PanelLeft className="tw:size-4" aria-hidden />
              )}
            </Button>
          </Tip>

          <button
            type="button"
            onClick={() => data.switchView("all")}
            className="pp-compact tw:flex tw:shrink-0 tw:items-center tw:gap-1.5 tw:rounded-md tw:px-1.5 tw:py-1 tw:transition-colors tw:hover:bg-accent"
          >
            <span className="tw:inline-flex tw:size-6 tw:items-center tw:justify-center tw:rounded-md tw:bg-primary/10 tw:text-primary">
              <BookOpen className="tw:size-3.5" aria-hidden />
            </span>
            <span className="tw:text-sm tw:font-semibold tw:tracking-tight tw:text-foreground">
              PaperPal
            </span>
          </button>

          <nav
            aria-label="Breadcrumb"
            className="tw:flex tw:min-w-0 tw:items-center tw:gap-1 tw:overflow-x-auto tw:text-xs"
          >
            <ChevronRight className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground/60" aria-hidden />
            <button
              type="button"
              onClick={() => data.switchView(data.viewMode)}
              className={cn(
                "pp-compact tw:shrink-0 tw:rounded tw:px-1.5 tw:py-0.5 tw:transition-colors tw:hover:bg-accent",
                data.crumbs.length === 0
                  ? "tw:font-medium tw:text-foreground"
                  : "tw:text-muted-foreground tw:hover:text-foreground",
              )}
            >
              {viewLabel}
            </button>

            {data.crumbs.map((crumb, idx) => {
              const isLast = idx === data.crumbs.length - 1;
              return (
                <span key={crumb.id} className="tw:flex tw:min-w-0 tw:items-center tw:gap-1">
                  <ChevronRight
                    className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground/60"
                    aria-hidden
                  />
                  {isLast ? (
                    <span
                      aria-current="page"
                      className="tw:max-w-[160px] tw:truncate tw:px-1 tw:font-medium tw:text-foreground tw:sm:max-w-[220px]"
                    >
                      {crumb.name}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => data.openFolder(crumb.id)}
                      className="pp-compact tw:max-w-[140px] tw:truncate tw:rounded tw:px-1.5 tw:py-0.5 tw:text-muted-foreground tw:transition-colors tw:hover:bg-accent tw:hover:text-foreground"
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
          <div className="tw:flex tw:flex-1 tw:justify-end">{searchBar}</div>
        )}

        {/* Right utility buttons */}
        <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-1">
          {!isPhone && (
            <Tip label={`Command palette (${shortcutText("Mod+K")})`}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Command palette"
                onClick={onOpenPalette}
                className="pp-top-btn tw:size-8 tw:text-muted-foreground tw:hover:text-foreground"
              >
                <Command className="tw:size-4" aria-hidden />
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
                "pp-top-btn tw:size-8",
                inspectorOpen
                  ? "tw:bg-accent tw:text-foreground"
                  : "tw:text-muted-foreground tw:hover:text-foreground",
              )}
            >
              <PanelRight className="tw:size-4" aria-hidden />
            </Button>
          </Tip>
        </div>
      </div>

      {/* Compact search row below top bar on phones (< 768px) */}
      {isPhone && (
        <div className="tw:border-t tw:border-border/70 tw:px-3 tw:py-1.5">{searchBar}</div>
      )}
    </header>
  );
}
