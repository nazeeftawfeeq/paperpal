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
        "flex items-center gap-1.5 rounded-lg border border-input bg-muted/40 px-2 transition-colors focus-within:border-ring focus-within:bg-background focus-within:ring-2 focus-within:ring-ring/25",
        compact ? "h-10 w-full" : "h-8 w-full max-w-md",
      )}
    >
      {semanticLoading ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
      ) : (
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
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
        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60 [&::-webkit-search-cancel-button]:hidden"
      />

      {value && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Clear search"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" aria-hidden />
        </button>
      )}

      {/* Segmented Filter | Semantic toggle */}
      <div
        role="group"
        aria-label="Search mode"
        className="flex shrink-0 items-center rounded-md bg-muted p-0.5"
      >
        <button
          type="button"
          aria-pressed={mode === "filter"}
          onClick={() => {
            onModeChange("filter");
            onClearSemantic();
          }}
          className={cn(
            " rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors",
            mode === "filter"
              ? "bg-background text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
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
              " rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-45",
              mode === "semantic"
                ? "bg-background text-primary shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Semantic
          </button>
        </Tip>
      </div>

      {!compact && !value && mode === "filter" && (
        <kbd
          aria-hidden
          className="hidden h-4.5 min-w-4.5 items-center justify-center rounded border border-border bg-background px-1 text-[10px] font-medium text-muted-foreground md:inline-flex"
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
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header strip */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="h-7 px-2 text-xs"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Back
          </Button>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium text-foreground">
              Semantic results for &ldquo;{query}&rdquo;
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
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
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {loading ? (
          <div className="mx-auto max-w-3xl space-y-3" aria-busy aria-label="Searching">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="space-y-2.5 rounded-lg border border-border bg-card p-4"
              >
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-14 w-full" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="mx-auto max-w-md py-12 text-center">
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="mt-3"
            >
              <RotateCw className="size-3.5" aria-hidden />
              Try again
            </Button>
          </div>
        ) : results.length === 0 ? (
          <div className="mx-auto max-w-md py-16 text-center">
            <p className="text-sm font-medium text-foreground">
              No matching passages for &ldquo;{query}&rdquo;
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Try rephrasing your question or check that your papers have finished indexing.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={onBack} className="mt-4">
              Return to library
            </Button>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {results.map((item) => {
              const title = item.extracted_title || item.title;
              const pct = Math.round(item.similarity_score * 100);
              return (
                <article
                  key={`${item.type}-${item.id}`}
                  className="rounded-lg border border-border bg-card p-4 transition-colors hover:border-border/80"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      {item.type === "document" ? (
                        <FileText
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      ) : (
                        <Globe
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-medium leading-snug text-foreground">
                            {title}
                          </h3>
                          {item.type === "web_clip" && (
                            <Badge variant="outline" className="text-[10px]">
                              Web clip
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {item.author && <span className="truncate">{item.author}</span>}
                          {item.publication_year && (
                            <span className="tabular-nums">{item.publication_year}</span>
                          )}
                          {item.page_count ? (
                            <span className="tabular-nums">{item.page_count} pages</span>
                          ) : null}
                          {item.type === "document" && item.folder_path && (
                            <span className="inline-flex items-center gap-1">
                              <FolderIcon className="size-3" aria-hidden />
                              {item.folder_path}
                            </span>
                          )}
                          {item.type === "web_clip" && item.domain && <span>{item.domain}</span>}
                        </div>
                      </div>
                    </div>

                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      {pct}% match
                    </Badge>
                  </div>

                  {item.matching_chunks.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {item.matching_chunks.map((chunk, idx) => (
                        <div
                          key={idx}
                          className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs leading-relaxed text-foreground/90"
                        >
                          {item.type === "document" && chunk.page_number !== undefined && (
                            <span className="mr-2 inline-flex rounded bg-background px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground ring-1 ring-border">
                              p. {chunk.page_number + 1}
                            </span>
                          )}
                          <span>{chunk.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 flex justify-end">
                    {item.type === "document" ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onOpenDocument(item.id)}
                        className="h-7 px-2.5 text-xs"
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
                        className="h-7 px-2.5 text-xs"
                      >
                        <ExternalLink className="size-3.5" aria-hidden />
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
