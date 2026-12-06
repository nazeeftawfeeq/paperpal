import { useMemo, type KeyboardEvent, type RefObject } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  ExternalLink,
  FileText,
  Folder as FolderIcon,
  Loader2,
  Newspaper,
  RotateCw,
  Search,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import type { CombinedSearchResult } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HighlightedText } from "./HighlightedText";
import {
  findSemanticHighlightRanges,
  semanticHighlightTokens,
  semanticMatchTier,
} from "./semanticDisplay";

export interface SearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (q: string) => void;
  onClear: () => void;
  semanticLoading: boolean;
  activeDescendantId?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  compact?: boolean;
}

export function SearchBar({
  inputRef,
  query,
  onQueryChange,
  onClear,
  semanticLoading,
  activeDescendantId,
  onKeyDown,
  compact = false,
}: SearchBarProps) {
  return (
    <div
      role="search"
      aria-label="Search library"
      data-guide="library-search"
      className={cn(
        "flex items-center gap-1.5 rounded-lg border border-input bg-muted/40 px-2.5 transition-colors focus-within:border-ring focus-within:bg-background focus-within:ring-2 focus-within:ring-ring/25",
        compact ? "h-10 w-full" : "h-8 w-full max-w-lg",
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
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search library…"
        aria-label="Search library"
        aria-activedescendant={activeDescendantId}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />

      {query && (
        <button
          type="button"
          onClick={() => {
            onClear();
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" aria-hidden />
        </button>
      )}

      {!compact && !query && (
        <kbd
          aria-hidden
          className="hidden h-4.5 min-w-4.5 items-center justify-center rounded border border-border bg-background px-1 text-[10px] font-medium text-muted-foreground md:inline-flex"
        >
          /
        </kbd>
      )}
    </div>
  );
}

export interface SemanticSearchResultsProps {
  query: string;
  results: CombinedSearchResult[];
  loading: boolean;
  error: string | null;
  folderScopeLabel: string | null;
  fromPath: string;
  onBack: () => void;
  onRetry: () => void;
}

export function SemanticSearchResults({
  query,
  results,
  loading,
  error,
  folderScopeLabel,
  fromPath,
  onBack,
  onRetry,
}: SemanticSearchResultsProps) {
  const highlightTokens = useMemo(() => semanticHighlightTokens(query), [query]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header strip */}
      <div className="shrink-0 border-b border-border px-3 py-2.5 @[680px]/library:px-5">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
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
      </div>

      {/* Results body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {loading ? (
          <div data-guide="semantic-results" className="mx-auto max-w-3xl space-y-3" aria-busy aria-label="Searching">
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
              Back to search results
            </Button>
          </div>
        ) : (
          <div data-guide="semantic-results" className="mx-auto max-w-3xl space-y-3">
            {results.map((item, resultIdx) => {
              const title = item.extracted_title || item.title;
              const matchTier = semanticMatchTier(item.similarity_score);
              const bestPageHref =
                item.type === "document"
                  ? item.best_page !== undefined
                    ? `/doc/${item.id}?page=${item.best_page + 1}`
                    : `/doc/${item.id}`
                  : `/article/${item.id}`;

              return (
                <article
                  key={`${item.type}-${item.id}`}
                  data-guide={resultIdx === 0 && item.type === "document" ? "flagship-paper" : undefined}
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
                        <Newspaper
                          className="mt-0.5 size-4 shrink-0 text-primary/75"
                          aria-hidden
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-medium leading-snug text-foreground">
                            <Link
                              to={bestPageHref}
                              state={{ from: fromPath }}
                              className="transition-colors hover:text-primary"
                            >
                              <HighlightedText
                                text={title}
                                ranges={findSemanticHighlightRanges(title, highlightTokens)}
                              />
                            </Link>
                          </h3>
                          {item.type === "web_clip" && (
                            <Badge variant="outline" className="text-[10px]">
                              Article
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {item.author && (
                            <span className="truncate">
                              <HighlightedText
                                text={item.author}
                                ranges={findSemanticHighlightRanges(item.author, highlightTokens)}
                              />
                            </span>
                          )}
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

                    <Badge
                      variant={
                        matchTier.tier === "good"
                          ? "secondary"
                          : "outline"
                      }
                      className={cn(
                        "shrink-0",
                        matchTier.tier === "strong" &&
                          "border-primary/30 bg-primary/10 text-primary",
                        matchTier.tier === "related" && "text-muted-foreground",
                      )}
                    >
                      {matchTier.label}
                    </Badge>
                  </div>

                  {item.matching_chunks.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {item.matching_chunks.map((chunk, idx) => {
                        if (item.type === "document") {
                          const pageNum =
                            chunk.page_number !== undefined ? chunk.page_number + 1 : null;
                          const chunkHref =
                            pageNum !== null ? `/doc/${item.id}?page=${pageNum}` : `/doc/${item.id}`;
                          return (
                            <Link
                              key={idx}
                              to={chunkHref}
                              state={{ from: fromPath }}
                              className="group/chunk block rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs leading-relaxed text-foreground/90 transition-colors hover:border-primary/40 hover:bg-accent/55"
                            >
                              {pageNum !== null && (
                                <div className="mb-1 flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 rounded bg-background px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground ring-1 ring-border group-hover/chunk:text-primary">
                                    <span>p. {pageNum}</span>
                                    <span aria-hidden>·</span>
                                    <span>Open at page</span>
                                  </span>
                                  <ArrowUpRight
                                    className="size-3 text-muted-foreground opacity-0 transition-opacity group-hover/chunk:opacity-100"
                                    aria-hidden
                                  />
                                </div>
                              )}
                              <span>
                                <HighlightedText
                                  text={chunk.text}
                                  ranges={findSemanticHighlightRanges(chunk.text, highlightTokens)}
                                />
                              </span>
                            </Link>
                          );
                        }

                        return (
                          <div
                            key={idx}
                            className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs leading-relaxed text-foreground/90"
                          >
                            <span>
                              <HighlightedText
                                text={chunk.text}
                                ranges={findSemanticHighlightRanges(chunk.text, highlightTokens)}
                              />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-end gap-2">
                    {item.type === "document" ? (
                      <Button asChild size="sm" className="h-7 px-2.5 text-xs">
                        <Link to={bestPageHref} state={{ from: fromPath }}>
                          Open paper
                        </Link>
                      </Button>
                    ) : (
                      <>
                        {item.url && (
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
                            Original
                          </Button>
                        )}
                        <Button asChild size="sm" className="h-7 px-2.5 text-xs">
                          <Link to={bestPageHref} state={{ from: fromPath }}>
                            Read article
                          </Link>
                        </Button>
                      </>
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
