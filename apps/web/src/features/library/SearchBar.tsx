import type { RefObject } from "react";
import {
  ArrowLeft,
  ExternalLink,
  FileText,
  Folder as FolderIcon,
  Globe,
  Loader2,
  RotateCw,
  Search,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { Tip } from "../../components/ui/tooltip";
import { useUsage } from "../../contexts/UsageContext";
import type { CombinedSearchResult } from "../../lib/api";
import { cn } from "../../lib/utils";
import type { SearchMode } from "./types";

export interface SearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  mode: SearchMode;
  onModeChange: (mode: SearchMode) => void;
  filterQuery: string;
  onFilterQueryChange: (q: string) => void;
  semanticQuery: string;
  onSemanticQueryChange: (q: string) => void;
  semanticLoading: boolean;
  onRunSemanticSearch: () => void;
  onClearSemantic: () => void;
  compact?: boolean;
}

export function SearchBar({
  inputRef,
  mode,
  onModeChange,
  filterQuery,
  onFilterQueryChange,
  semanticQuery,
  onSemanticQueryChange,
  semanticLoading,
  onRunSemanticSearch,
  onClearSemantic,
  compact = false,
}: SearchBarProps) {
  const { usage } = useUsage();
  const aiPaused = Boolean(usage && !usage.ai.enabled);

  const value = mode === "filter" ? filterQuery : semanticQuery;

  const handleChange = (next: string) => {
    if (mode === "filter") {
      onFilterQueryChange(next);
    } else {
      onSemanticQueryChange(next);
    }
  };

  const handleClear = () => {
    if (mode === "filter") {
      onFilterQueryChange("");
    } else {
      onSemanticQueryChange("");
      onClearSemantic();
    }
    inputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "semantic" && !aiPaused && semanticQuery.trim()) {
      onRunSemanticSearch();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      role="search"
      aria-label="Search library"
      className={cn(
        "tw:flex tw:items-center tw:gap-1.5 tw:rounded-lg tw:border tw:border-input tw:bg-muted/40 tw:px-2 tw:transition-colors tw:focus-within:border-ring tw:focus-within:bg-background tw:focus-within:ring-2 tw:focus-within:ring-ring/25",
        compact ? "tw:h-10 tw:w-full" : "tw:h-8 tw:w-full tw:max-w-md",
      )}
    >
      {semanticLoading ? (
        <Loader2 className="tw:size-3.5 tw:shrink-0 tw:animate-spin tw:text-primary" aria-hidden />
      ) : (
        <Search className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
      )}

      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={
          mode === "filter"
            ? "Filter title, author, year…"
            : aiPaused
              ? "Semantic search paused"
              : "Search passages by meaning…"
        }
        aria-label={mode === "filter" ? "Filter library" : "Semantic search"}
        disabled={mode === "semantic" && aiPaused}
        className="tw:min-w-0 tw:flex-1 tw:bg-transparent tw:text-xs tw:text-foreground tw:outline-none tw:placeholder:text-muted-foreground tw:disabled:cursor-not-allowed tw:disabled:opacity-60 tw:[&::-webkit-search-cancel-button]:hidden"
      />

      {value && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Clear search"
          className="pp-compact-icon tw:inline-flex tw:size-5 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:text-foreground"
        >
          <X className="tw:size-3" aria-hidden />
        </button>
      )}

      {/* Segmented Filter | Semantic toggle */}
      <div
        role="group"
        aria-label="Search mode"
        className="tw:flex tw:shrink-0 tw:items-center tw:rounded-md tw:bg-muted tw:p-0.5"
      >
        <button
          type="button"
          aria-pressed={mode === "filter"}
          onClick={() => {
            onModeChange("filter");
            onClearSemantic();
          }}
          className={cn(
            "pp-compact tw:rounded tw:px-1.5 tw:py-0.5 tw:text-[11px] tw:font-medium tw:transition-colors",
            mode === "filter"
              ? "tw:bg-background tw:text-foreground tw:shadow-2xs"
              : "tw:text-muted-foreground tw:hover:text-foreground",
          )}
        >
          Filter
        </button>
        <Tip
          label={
            aiPaused
              ? usage?.ai.message || "AI is paused right now"
              : "Search passages across papers by meaning"
          }
        >
          <button
            type="button"
            aria-pressed={mode === "semantic"}
            disabled={aiPaused}
            onClick={() => {
              onModeChange("semantic");
              if (!semanticQuery && filterQuery) {
                onSemanticQueryChange(filterQuery);
              }
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className={cn(
              "pp-compact tw:rounded tw:px-1.5 tw:py-0.5 tw:text-[11px] tw:font-medium tw:transition-colors tw:disabled:opacity-45",
              mode === "semantic"
                ? "tw:bg-background tw:text-primary tw:shadow-2xs"
                : "tw:text-muted-foreground tw:hover:text-foreground",
            )}
          >
            Semantic
          </button>
        </Tip>
      </div>

      {!compact && !value && mode === "filter" && (
        <kbd
          aria-hidden
          className="tw:hidden tw:h-4.5 tw:min-w-4.5 tw:items-center tw:justify-center tw:rounded tw:border tw:border-border tw:bg-background tw:px-1 tw:text-[10px] tw:font-medium tw:text-muted-foreground tw:md:inline-flex"
        >
          /
        </kbd>
      )}
    </form>
  );
}

export interface SemanticSearchResultsProps {
  query: string;
  results: CombinedSearchResult[];
  loading: boolean;
  error: string | null;
  folderScopeLabel: string | null;
  onBack: () => void;
  onRetry: () => void;
  onOpenDocument: (docId: number) => void;
}

export function SemanticSearchResults({
  query,
  results,
  loading,
  error,
  folderScopeLabel,
  onBack,
  onRetry,
  onOpenDocument,
}: SemanticSearchResultsProps) {
  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:overflow-hidden">
      {/* Header strip */}
      <div className="tw:flex tw:shrink-0 tw:items-center tw:justify-between tw:gap-3 tw:border-b tw:border-border tw:px-4 tw:py-2.5">
        <div className="tw:flex tw:min-w-0 tw:items-center tw:gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="pp-compact tw:h-7 tw:px-2 tw:text-xs"
          >
            <ArrowLeft className="tw:size-3.5" aria-hidden />
            Back
          </Button>
          <div className="tw:min-w-0">
            <h2 className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
              Semantic results for &ldquo;{query}&rdquo;
            </h2>
            <p className="tw:text-xs tw:text-muted-foreground tw:tabular-nums">
              {loading
                ? "Searching passages…"
                : `${results.length} ${results.length === 1 ? "match" : "matches"}${
                    folderScopeLabel ? ` in ${folderScopeLabel}` : ""
                  }`}
            </p>
          </div>
        </div>
      </div>

      {/* Results body */}
      <div className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:p-4">
        {loading ? (
          <div className="tw:mx-auto tw:max-w-3xl tw:space-y-3" aria-busy aria-label="Searching">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="tw:space-y-2.5 tw:rounded-lg tw:border tw:border-border tw:bg-card tw:p-4"
              >
                <Skeleton className="tw:h-4 tw:w-2/3" />
                <Skeleton className="tw:h-3 tw:w-1/3" />
                <Skeleton className="tw:h-14 tw:w-full" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="tw:mx-auto tw:max-w-md tw:py-12 tw:text-center">
            <p role="alert" className="tw:text-sm tw:text-destructive">
              {error}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="tw:mt-3"
            >
              <RotateCw className="tw:size-3.5" aria-hidden />
              Try again
            </Button>
          </div>
        ) : results.length === 0 ? (
          <div className="tw:mx-auto tw:max-w-md tw:py-16 tw:text-center">
            <p className="tw:text-sm tw:font-medium tw:text-foreground">
              No matching passages for &ldquo;{query}&rdquo;
            </p>
            <p className="tw:mt-1 tw:text-xs tw:text-muted-foreground">
              Try rephrasing your question or check that your papers have finished indexing.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={onBack} className="tw:mt-4">
              Return to library
            </Button>
          </div>
        ) : (
          <div className="tw:mx-auto tw:max-w-3xl tw:space-y-3">
            {results.map((item) => {
              const title = item.extracted_title || item.title;
              const pct = Math.round(item.similarity_score * 100);
              return (
                <article
                  key={`${item.type}-${item.id}`}
                  className="tw:rounded-lg tw:border tw:border-border tw:bg-card tw:p-4 tw:transition-colors tw:hover:border-border/80"
                >
                  <div className="tw:flex tw:items-start tw:justify-between tw:gap-3">
                    <div className="tw:flex tw:min-w-0 tw:items-start tw:gap-2.5">
                      {item.type === "document" ? (
                        <FileText
                          className="tw:mt-0.5 tw:size-4 tw:shrink-0 tw:text-muted-foreground"
                          aria-hidden
                        />
                      ) : (
                        <Globe
                          className="tw:mt-0.5 tw:size-4 tw:shrink-0 tw:text-muted-foreground"
                          aria-hidden
                        />
                      )}
                      <div className="tw:min-w-0">
                        <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                          <h3 className="tw:text-sm tw:font-medium tw:leading-snug tw:text-foreground">
                            {title}
                          </h3>
                          {item.type === "web_clip" && (
                            <Badge variant="outline" className="tw:text-[10px]">
                              Web clip
                            </Badge>
                          )}
                        </div>
                        <div className="tw:mt-0.5 tw:flex tw:flex-wrap tw:items-center tw:gap-x-2 tw:gap-y-0.5 tw:text-xs tw:text-muted-foreground">
                          {item.author && <span className="tw:truncate">{item.author}</span>}
                          {item.publication_year && (
                            <span className="tw:tabular-nums">{item.publication_year}</span>
                          )}
                          {item.page_count ? (
                            <span className="tw:tabular-nums">{item.page_count} pages</span>
                          ) : null}
                          {item.type === "document" && item.folder_path && (
                            <span className="tw:inline-flex tw:items-center tw:gap-1">
                              <FolderIcon className="tw:size-3" aria-hidden />
                              {item.folder_path}
                            </span>
                          )}
                          {item.type === "web_clip" && item.domain && <span>{item.domain}</span>}
                        </div>
                      </div>
                    </div>

                    <Badge variant="secondary" className="tw:shrink-0 tw:tabular-nums">
                      {pct}% match
                    </Badge>
                  </div>

                  {item.matching_chunks.length > 0 && (
                    <div className="tw:mt-3 tw:space-y-2">
                      {item.matching_chunks.map((chunk, idx) => (
                        <div
                          key={idx}
                          className="tw:rounded-md tw:border tw:border-border/70 tw:bg-muted/35 tw:px-3 tw:py-2 tw:text-xs tw:leading-relaxed tw:text-foreground/90"
                        >
                          {item.type === "document" && chunk.page_number !== undefined && (
                            <span className="tw:mr-2 tw:inline-flex tw:rounded tw:bg-background tw:px-1.5 tw:py-0.5 tw:text-[10px] tw:font-medium tw:tabular-nums tw:text-muted-foreground tw:ring-1 tw:ring-border">
                              p. {chunk.page_number + 1}
                            </span>
                          )}
                          <span>{chunk.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="tw:mt-3 tw:flex tw:justify-end">
                    {item.type === "document" ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onOpenDocument(item.id)}
                        className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
                      >
                        Open paper
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          item.url && window.open(item.url, "_blank", "noopener,noreferrer")
                        }
                        className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
                      >
                        <ExternalLink className="tw:size-3.5" aria-hidden />
                        Open URL
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
