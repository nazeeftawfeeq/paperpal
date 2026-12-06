import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { formatCitation } from '../../extract/citations';
import { isApiError, libraryApi } from '../../shared/api/client';
import { WEB_URL } from '../../shared/config';
import {
  findSemanticHighlightRanges,
  semanticHighlightTokens,
  semanticMatchTier,
  type HighlightRange,
} from '../../shared/semanticDisplay';
import type {
  IndexDocument,
  IndexWebClip,
  LibraryIndex,
  SemanticSearchResponse,
} from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';
import { formatResetTime } from '../hooks/useUsage';

interface LibraryTabProps {
  index: LibraryIndex | null;
  loadingIndex: boolean;
  indexError: string | null;
  folderNameById: Map<number, string>;
  onRefreshIndex: () => void;
  pageData: ExtractedPageData | null;
  restricted: boolean;
  externalSearch: { query: string; seq: number } | null;
}

type TypeFilter = 'all' | 'papers' | 'articles';

interface LocalLibraryItem {
  kind: 'document' | 'article';
  id: number;
  title: string;
  subtitle: string;
  folderId: number | null;
  createdAt: string | null;
  url?: string;
  pageCount?: number | null;
  lastReadPage?: number | null;
  doc?: IndexDocument;
  clip?: IndexWebClip;
}

interface SemanticItem {
  kind: 'document' | 'article';
  id: number;
  title: string;
  subtitle: string;
  similarityScore: number;
  excerpt: string;
  bestPage?: number;
  url?: string;
}

function normalizeText(value: string | undefined | null): string {
  return (value || '').toLowerCase();
}

function docTitle(doc: IndexDocument): string {
  return (doc.extracted_title || doc.title || 'Untitled paper').trim();
}

function docSubtitle(doc: IndexDocument, folderName?: string): string {
  const parts: string[] = [];
  if (doc.author) parts.push(doc.author);
  if (doc.publication_year) parts.push(String(doc.publication_year));
  if (folderName) parts.push(folderName);
  return parts.join(' · ');
}

function clipSubtitle(clip: IndexWebClip, folderName?: string): string {
  const parts: string[] = [];
  const source = clip.site_name || clip.domain.replace(/^www\./i, '');
  if (source) parts.push(source);
  if (clip.reading_time_minutes > 0) parts.push(`${clip.reading_time_minutes} min`);
  if (folderName) parts.push(folderName);
  return parts.join(' · ');
}

function parseTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? 0 : ts;
}

function HighlightedText({
  text,
  ranges,
}: {
  text: string;
  ranges: readonly HighlightRange[];
}) {
  if (ranges.length === 0 || !text) return <>{text}</>;
  const parts: Array<{ value: string; match: boolean; key: number }> = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const [start, end] = ranges[i];
    if (start > cursor) {
      parts.push({ value: text.slice(cursor, start), match: false, key: cursor });
    }
    if (end > start) {
      parts.push({ value: text.slice(start, end), match: true, key: start });
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) {
    parts.push({ value: text.slice(cursor), match: false, key: cursor });
  }
  return (
    <>
      {parts.map((part) =>
        part.match ? (
          <mark
            key={`m-${part.key}`}
            className="rounded-xs bg-primary/15 text-foreground"
          >
            {part.value}
          </mark>
        ) : (
          <React.Fragment key={`t-${part.key}`}>{part.value}</React.Fragment>
        ),
      )}
    </>
  );
}

function toSemanticItems(data: SemanticSearchResponse): SemanticItem[] {
  const docs: SemanticItem[] = (data.documents ?? []).map((doc) => ({
    kind: 'document',
    id: doc.id,
    title: doc.extracted_title || doc.title,
    subtitle: doc.author || '',
    similarityScore: doc.similarity_score,
    excerpt: doc.matching_chunks?.[0]?.text || '',
    // semantic_search returns 0-based page_number; convert to 1-based for display & ?page=N.
    bestPage: doc.best_page != null ? doc.best_page + 1 : undefined,
  }));

  const articles: SemanticItem[] = (data.web_clips ?? []).map((entry) => {
    const domain = (entry.web_clip.site_name || entry.web_clip.domain || '').replace(/^www\./i, '');
    return {
      kind: 'article',
      id: entry.web_clip.id,
      title: entry.web_clip.title,
      subtitle: [entry.web_clip.author, domain].filter(Boolean).join(' · '),
      similarityScore: entry.similarity_score,
      excerpt: entry.matching_chunks?.[0]?.text || '',
      url: entry.web_clip.url,
    };
  });

  return [...docs, ...articles].sort((a, b) => b.similarityScore - a.similarityScore);
}

export function LibraryTab({
  index,
  loadingIndex,
  indexError,
  folderNameById,
  onRefreshIndex,
  pageData,
  restricted,
  externalSearch,
}: LibraryTabProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [semanticMode, setSemanticMode] = useState<'none' | 'query' | 'related'>('none');
  const [semanticLabel, setSemanticLabel] = useState('');
  const [semanticResults, setSemanticResults] = useState<SemanticItem[]>([]);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const semanticTokens = useMemo(
    () => (semanticMode === 'query' ? semanticHighlightTokens(semanticLabel) : []),
    [semanticMode, semanticLabel],
  );

  const [citingKey, setCitingKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [citeError, setCiteError] = useState<string | null>(null);

  const lastExternalSeqRef = useRef<number>(0);

  const runSemanticSearch = useCallback(
    async (searchText: string, mode: 'query' | 'related', label: string) => {
      const trimmed = searchText.trim();
      if (!trimmed) return;

      setSemanticMode(mode);
      setSemanticLabel(label);
      setSemanticLoading(true);
      setSemanticError(null);

      try {
        const data = await libraryApi.searchDocuments(trimmed, {
          limit: 12,
          includeWebClips: true,
        });
        setSemanticResults(toSemanticItems(data));
      } catch (err) {
        if (isApiError(err)) {
          if (err.code === 'quota_exceeded') {
            const reset = formatResetTime(err.resetsAt);
            setSemanticError(reset ? `${err.detail} ${reset}.` : err.detail);
          } else {
            setSemanticError(err.detail);
          }
        } else {
          setSemanticError(err instanceof Error ? err.message : 'Semantic search failed.');
        }
        setSemanticResults([]);
      } finally {
        setSemanticLoading(false);
      }
    },
    []
  );

  // Handle right-click "Search my library for selection"
  useEffect(() => {
    if (externalSearch && externalSearch.seq > lastExternalSeqRef.current) {
      lastExternalSeqRef.current = externalSearch.seq;
      const trimmed = externalSearch.query.trim();
      if (trimmed) {
        setQuery(trimmed);
        void runSemanticSearch(trimmed, 'query', trimmed);
      }
    }
  }, [externalSearch, runSemanticSearch]);

  const handleSubmitSemantic = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    void runSemanticSearch(trimmed, 'query', trimmed);
  };

  const handleFindRelated = () => {
    if (!pageData || restricted) return;
    const seed = [pageData.title, pageData.excerpt || pageData.metadata.description || '']
      .filter(Boolean)
      .join('. ')
      .slice(0, 420);
    if (!seed.trim()) return;
    void runSemanticSearch(seed, 'related', pageData.title);
  };

  const clearSemantic = () => {
    setSemanticMode('none');
    setSemanticResults([]);
    setSemanticError(null);
    setSemanticLabel('');
  };

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (semanticMode === 'query' && next.trim() === '') {
      clearSemantic();
    }
  };

  const openDocument = (id: number, page?: number | null) => {
    const suffix = page && page > 0 ? `?page=${page}` : '';
    void chrome.tabs.create({ url: `${WEB_URL}/doc/${id}${suffix}` });
  };

  const openArticle = (id: number) => {
    void chrome.tabs.create({ url: `${WEB_URL}/article/${id}` });
  };

  const openExternal = (e: React.MouseEvent, url: string) => {
    e.stopPropagation();
    void chrome.tabs.create({ url });
  };

  const handleCopyDocCitation = async (e: React.MouseEvent, docId: number) => {
    e.stopPropagation();
    const key = `doc-${docId}`;
    setCitingKey(key);
    setCiteError(null);
    try {
      const response = await libraryApi.getDocumentCitation(docId, 'apa');
      await navigator.clipboard.writeText(response.citation);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch (err) {
      setCiteError(isApiError(err) ? err.detail : 'Could not copy citation.');
      setTimeout(() => setCiteError(null), 3000);
    } finally {
      setCitingKey((curr) => (curr === key ? null : curr));
    }
  };

  const handleCopyArticleCitation = async (e: React.MouseEvent, clip: IndexWebClip) => {
    e.stopPropagation();
    const key = `clip-${clip.id}`;
    setCiteError(null);
    try {
      const text = formatCitation(
        {
          url: clip.url,
          title: clip.title,
          author: clip.author,
          siteName: clip.site_name,
          domain: clip.domain,
          publishedDate: clip.published_date,
        },
        'apa'
      );
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      setCiteError('Could not copy citation.');
      setTimeout(() => setCiteError(null), 3000);
    }
  };

  // Continue Reading: top 5 papers with `last_read_at`
  const continueReading = useMemo<IndexDocument[]>(() => {
    if (!index) return [];
    return [...index.documents]
      .filter((d) => Boolean(d.last_read_at))
      .sort((a, b) => parseTimestamp(b.last_read_at) - parseTimestamp(a.last_read_at))
      .slice(0, 5);
  }, [index]);

  // Combined recent items (Papers + Articles)
  const recentItems = useMemo<LocalLibraryItem[]>(() => {
    if (!index) return [];
    const docs: LocalLibraryItem[] = index.documents.map((doc) => ({
      kind: 'document',
      id: doc.id,
      title: docTitle(doc),
      subtitle: docSubtitle(doc, doc.folder != null ? folderNameById.get(doc.folder) : undefined),
      folderId: doc.folder,
      createdAt: doc.created_at,
      pageCount: doc.page_count,
      lastReadPage: doc.last_read_page,
      doc,
    }));

    const clips: LocalLibraryItem[] = index.web_clips.map((clip) => ({
      kind: 'article',
      id: clip.id,
      title: clip.title || clip.domain || 'Untitled article',
      subtitle: clipSubtitle(
        clip,
        clip.folder != null ? folderNameById.get(clip.folder) : undefined
      ),
      folderId: clip.folder,
      createdAt: clip.created_at,
      url: clip.url,
      clip,
    }));

    return [...docs, ...clips]
      .sort((a, b) => parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt))
      .slice(0, 12);
  }, [folderNameById, index]);

  // Instant 0 ms local filter over cached LibraryIndex
  const localMatches = useMemo<LocalLibraryItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q || !index) return [];

    const tokens = q.split(/\s+/).filter(Boolean);
    const matchesAll = (haystack: string) => tokens.every((tok) => haystack.includes(tok));

    const results: LocalLibraryItem[] = [];

    if (typeFilter === 'all' || typeFilter === 'papers') {
      for (const doc of index.documents) {
        const folderName = doc.folder != null ? folderNameById.get(doc.folder) : '';
        const haystack = [
          doc.extracted_title,
          doc.title,
          doc.author,
          doc.journal,
          doc.doi,
          doc.url,
          doc.publication_year ? String(doc.publication_year) : '',
          folderName,
        ]
          .map(normalizeText)
          .join(' ');
        if (matchesAll(haystack)) {
          results.push({
            kind: 'document',
            id: doc.id,
            title: docTitle(doc),
            subtitle: docSubtitle(doc, folderName || undefined),
            folderId: doc.folder,
            createdAt: doc.created_at,
            pageCount: doc.page_count,
            lastReadPage: doc.last_read_page,
            doc,
          });
        }
      }
    }

    if (typeFilter === 'all' || typeFilter === 'articles') {
      for (const clip of index.web_clips) {
        const folderName = clip.folder != null ? folderNameById.get(clip.folder) : '';
        const haystack = [
          clip.title,
          clip.author,
          clip.site_name,
          clip.domain,
          clip.url,
          clip.excerpt,
          folderName,
        ]
          .map(normalizeText)
          .join(' ');
        if (matchesAll(haystack)) {
          results.push({
            kind: 'article',
            id: clip.id,
            title: clip.title || clip.domain || 'Untitled article',
            subtitle: clipSubtitle(clip, folderName || undefined),
            folderId: clip.folder,
            createdAt: clip.created_at,
            url: clip.url,
            clip,
          });
        }
      }
    }

    return results.sort((a, b) => parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt));
  }, [folderNameById, index, query, typeFilter]);

  const filteredSemanticResults = useMemo(() => {
    if (typeFilter === 'all') return semanticResults;
    return semanticResults.filter((item) =>
      typeFilter === 'papers' ? item.kind === 'document' : item.kind === 'article'
    );
  }, [semanticResults, typeFilter]);

  const trimmedQuery = query.trim();
  const hasArticlesInLibrary = (index?.web_clips.length ?? 0) > 0;
  const totalPapers = index?.documents.length ?? 0;
  const totalArticles = index?.web_clips.length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Search bar + Semantic button */}
      <div className="shrink-0 space-y-2 border-b border-border px-3.5 py-2.5">
        <form onSubmit={handleSubmitSemantic} className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Filter library or press Enter for AI search…"
              aria-label="Search your library"
              className="h-8 w-full rounded-md border border-input bg-background pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  clearSemantic();
                }}
                aria-label="Clear search"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={!trimmedQuery || semanticLoading}
            title="Run semantic AI search across papers and articles"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-secondary px-2.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent disabled:opacity-50"
          >
            {semanticLoading && semanticMode === 'query' ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            )}
            <span>Semantic</span>
          </button>
        </form>

        {/* Find related items on demand (zero passive AI spend) */}
        {!restricted && pageData && (
          <button
            type="button"
            onClick={handleFindRelated}
            disabled={semanticLoading}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-card/70 px-2.5 py-1.5 text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/35 hover:bg-accent disabled:opacity-50"
          >
            {semanticLoading && semanticMode === 'related' ? (
              <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            )}
            <span>Find related items in my library</span>
          </button>
        )}

        {/* Type filter pill when searching or viewing semantic results */}
        {(trimmedQuery || semanticMode !== 'none') && hasArticlesInLibrary && (
          <div className="flex items-center gap-1" role="group" aria-label="Filter by type">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'papers', label: 'Papers' },
                { id: 'articles', label: 'Articles' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                aria-pressed={typeFilter === opt.id}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  typeFilter === opt.id
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Transient citation error */}
      {citeError && (
        <div
          role="alert"
          className="mx-3.5 mt-2 flex items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive"
        >
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{citeError}</span>
        </div>
      )}

      {/* Main scrollable list */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {/* Index loading / error */}
        {loadingIndex && !index && (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            <span>Loading your library…</span>
          </div>
        )}

        {indexError && !index && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <span>{indexError}</span>
            <button
              type="button"
              onClick={onRefreshIndex}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
            >
              <RefreshCw className="size-3" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Semantic results panel (explicit Enter / Semantic / Find related) */}
        {semanticMode !== 'none' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                {semanticMode === 'related'
                  ? 'Related to this page'
                  : `Semantic results · "${semanticLabel}"`}
              </span>
              <button
                type="button"
                onClick={clearSemantic}
                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" aria-hidden="true" />
                <span>Close</span>
              </button>
            </div>

            {semanticLoading ? (
              <div className="space-y-2 py-2" aria-label="Running semantic search">
                <div className="pp-shimmer h-14 w-full rounded-lg" />
                <div className="pp-shimmer h-14 w-full rounded-lg" />
              </div>
            ) : semanticError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{semanticError}</span>
              </div>
            ) : filteredSemanticResults.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
                No semantic matches found in your library.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredSemanticResults.map((item) => {
                  const citeKey = `${item.kind === 'document' ? 'doc' : 'clip'}-${item.id}`;
                  const matchTier = semanticMatchTier(item.similarityScore);
                  return (
                    <div
                      key={`${item.kind}-${item.id}`}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        item.kind === 'document'
                          ? openDocument(item.id, item.bestPage)
                          : openArticle(item.id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (item.kind === 'document') {
                            openDocument(item.id, item.bestPage);
                          } else {
                            openArticle(item.id);
                          }
                        }
                      }}
                      className="group rounded-lg border border-border bg-card/70 p-2.5 transition-colors hover:border-primary/40 hover:bg-accent/50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-0.5 shrink-0 text-muted-foreground group-hover:text-primary">
                            {item.kind === 'document' ? (
                              <FileText className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Globe className="size-3.5" aria-hidden="true" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
                              <HighlightedText
                                text={item.title}
                                ranges={findSemanticHighlightRanges(item.title, semanticTokens)}
                              />
                            </p>
                            {item.subtitle && (
                              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                <HighlightedText
                                  text={item.subtitle}
                                  ranges={findSemanticHighlightRanges(item.subtitle, semanticTokens)}
                                />
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {item.kind === 'document' && (
                            <button
                              type="button"
                              onClick={(e) => void handleCopyDocCitation(e, item.id)}
                              title="Copy APA citation"
                              aria-label={`Copy citation for ${item.title}`}
                              className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              {citingKey === citeKey ? (
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              ) : copiedKey === citeKey ? (
                                <Check className="size-3 text-success" aria-hidden="true" />
                              ) : (
                                <Quote className="size-3" aria-hidden="true" />
                              )}
                            </button>
                          )}
                          {item.kind === 'article' && item.url && (
                            <button
                              type="button"
                              onClick={(e) => openExternal(e, item.url!)}
                              title="Open original webpage"
                              aria-label={`Open original URL for ${item.title}`}
                              className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            matchTier.tier === 'strong'
                              ? 'rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary'
                              : matchTier.tier === 'good'
                                ? 'rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground'
                                : 'rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground'
                          }
                        >
                          {matchTier.label}
                        </span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {item.kind === 'document' ? 'Paper' : 'Article'}
                        </span>
                        {item.kind === 'document' && item.bestPage != null && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            p. {item.bestPage}
                          </span>
                        )}
                      </div>

                      {item.excerpt && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                          “
                          <HighlightedText
                            text={item.excerpt}
                            ranges={findSemanticHighlightRanges(item.excerpt, semanticTokens)}
                          />
                          ”
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Instant local filter results (0 ms / $0 AI cost) */}
        {semanticMode === 'none' && trimmedQuery && index && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {localMatches.length} instant match{localMatches.length === 1 ? '' : 'es'}
              </span>
              <button
                type="button"
                onClick={() => void runSemanticSearch(trimmedQuery, 'query', trimmedQuery)}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <Sparkles className="size-3" aria-hidden="true" />
                <span>Try AI semantic search</span>
              </button>
            </div>

            {localMatches.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
                <p>No local title or author matches for “{trimmedQuery}”.</p>
                <button
                  type="button"
                  onClick={() => void runSemanticSearch(trimmedQuery, 'query', trimmedQuery)}
                  className="mt-2 inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-foreground hover:bg-accent"
                >
                  <Sparkles className="size-3 text-primary" aria-hidden="true" />
                  <span>Search full text with AI</span>
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                {localMatches.map((item) => {
                  const citeKey = `${item.kind === 'document' ? 'doc' : 'clip'}-${item.id}`;
                  return (
                    <div
                      key={`${item.kind}-${item.id}`}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        item.kind === 'document'
                          ? openDocument(item.id, item.lastReadPage)
                          : openArticle(item.id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (item.kind === 'document') {
                            openDocument(item.id, item.lastReadPage);
                          } else {
                            openArticle(item.id);
                          }
                        }
                      }}
                      className="group flex items-start justify-between gap-2 rounded-lg border border-border bg-card/60 px-2.5 py-2 transition-colors hover:border-primary/40 hover:bg-accent/50"
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <span className="mt-0.5 shrink-0 text-muted-foreground group-hover:text-primary">
                          {item.kind === 'document' ? (
                            <FileText className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Globe className="size-3.5" aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="line-clamp-1 text-xs font-medium text-foreground">
                            {item.title}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="shrink-0 rounded bg-muted px-1 py-0.2 text-[10px] font-medium">
                              {item.kind === 'document' ? 'Paper' : 'Article'}
                            </span>
                            {item.subtitle && <span className="truncate">{item.subtitle}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {item.kind === 'document' ? (
                          <button
                            type="button"
                            onClick={(e) => void handleCopyDocCitation(e, item.id)}
                            title="Copy APA citation"
                            aria-label={`Copy citation for ${item.title}`}
                            className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            {citingKey === citeKey ? (
                              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                            ) : copiedKey === citeKey ? (
                              <Check className="size-3 text-success" aria-hidden="true" />
                            ) : (
                              <Quote className="size-3" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          <>
                            {item.clip && (
                              <button
                                type="button"
                                onClick={(e) => void handleCopyArticleCitation(e, item.clip!)}
                                title="Copy APA citation"
                                aria-label={`Copy citation for ${item.title}`}
                                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                              >
                                {copiedKey === citeKey ? (
                                  <Check className="size-3 text-success" aria-hidden="true" />
                                ) : (
                                  <Quote className="size-3" aria-hidden="true" />
                                )}
                              </button>
                            )}
                            {item.url && (
                              <button
                                type="button"
                                onClick={(e) => openExternal(e, item.url!)}
                                title="Open original webpage"
                                aria-label={`Open original URL for ${item.title}`}
                                className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                              >
                                <ExternalLink className="size-3" aria-hidden="true" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Default empty-query view: Continue Reading + Recent Articles & Papers */}
        {semanticMode === 'none' && !trimmedQuery && index && (
          <div className="space-y-4">
            {/* Compact library count summary */}
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {totalPapers} Paper{totalPapers === 1 ? '' : 's'} · {totalArticles} Article
                {totalArticles === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={onRefreshIndex}
                title="Refresh library"
                aria-label="Refresh library"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <RefreshCw
                  className={`size-3 ${loadingIndex ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {totalPapers === 0 && totalArticles === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center">
                <BookOpen
                  className="mx-auto mb-2 size-5 text-muted-foreground/60"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-foreground">Your library is empty</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  Save a paper or article using the capture bar above to start building your
                  collection.
                </p>
              </div>
            ) : (
              <>
                {/* Continue Reading */}
                {continueReading.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
                      <Clock className="size-3" aria-hidden="true" />
                      <span>Continue Reading</span>
                    </h3>
                    <div className="space-y-1.5">
                      {continueReading.map((doc) => {
                        const title = docTitle(doc);
                        const citeKey = `doc-${doc.id}`;
                        const progress =
                          doc.last_read_page != null
                            ? doc.page_count
                              ? `Page ${doc.last_read_page} / ${doc.page_count}`
                              : `Page ${doc.last_read_page}`
                            : null;
                        return (
                          <div
                            key={`cr-${doc.id}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => openDocument(doc.id, doc.last_read_page)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openDocument(doc.id, doc.last_read_page);
                              }
                            }}
                            className="group flex items-start justify-between gap-2 rounded-lg border border-border bg-card/70 px-2.5 py-2 transition-colors hover:border-primary/40 hover:bg-accent/50"
                          >
                            <div className="flex min-w-0 items-start gap-2">
                              <FileText
                                className="mt-0.5 size-3.5 shrink-0 text-primary/80"
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="line-clamp-1 text-xs font-medium text-foreground">
                                  {title}
                                </p>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  {progress && (
                                    <span className="shrink-0 font-medium text-foreground/80">
                                      {progress}
                                    </span>
                                  )}
                                  {progress && doc.author && <span>·</span>}
                                  {doc.author && <span className="truncate">{doc.author}</span>}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => void handleCopyDocCitation(e, doc.id)}
                              title="Copy APA citation"
                              aria-label={`Copy citation for ${title}`}
                              className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                            >
                              {citingKey === citeKey ? (
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              ) : copiedKey === citeKey ? (
                                <Check className="size-3 text-success" aria-hidden="true" />
                              ) : (
                                <Quote className="size-3" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Recent Articles & Papers */}
                {recentItems.length > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Recent Articles &amp; Papers
                    </h3>
                    <div className="space-y-1.5">
                      {recentItems.map((item) => {
                        const citeKey = `${item.kind === 'document' ? 'doc' : 'clip'}-${item.id}`;
                        return (
                          <div
                            key={`recent-${item.kind}-${item.id}`}
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              item.kind === 'document'
                                ? openDocument(item.id, item.lastReadPage)
                                : openArticle(item.id)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                if (item.kind === 'document') {
                                  openDocument(item.id, item.lastReadPage);
                                } else {
                                  openArticle(item.id);
                                }
                              }
                            }}
                            className="group flex items-start justify-between gap-2 rounded-lg border border-border bg-card/50 px-2.5 py-2 transition-colors hover:border-primary/40 hover:bg-accent/50"
                          >
                            <div className="flex min-w-0 items-start gap-2">
                              <span className="mt-0.5 shrink-0 text-muted-foreground group-hover:text-primary">
                                {item.kind === 'document' ? (
                                  <FileText className="size-3.5" aria-hidden="true" />
                                ) : (
                                  <Globe className="size-3.5" aria-hidden="true" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <p className="line-clamp-1 text-xs font-medium text-foreground">
                                  {item.title}
                                </p>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium">
                                    {item.kind === 'document' ? 'Paper' : 'Article'}
                                  </span>
                                  {item.subtitle && (
                                    <span className="truncate">{item.subtitle}</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                              {item.kind === 'document' ? (
                                <button
                                  type="button"
                                  onClick={(e) => void handleCopyDocCitation(e, item.id)}
                                  title="Copy APA citation"
                                  aria-label={`Copy citation for ${item.title}`}
                                  className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                                >
                                  {citingKey === citeKey ? (
                                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                  ) : copiedKey === citeKey ? (
                                    <Check className="size-3 text-success" aria-hidden="true" />
                                  ) : (
                                    <Quote className="size-3" aria-hidden="true" />
                                  )}
                                </button>
                              ) : (
                                <>
                                  {item.clip && (
                                    <button
                                      type="button"
                                      onClick={(e) => void handleCopyArticleCitation(e, item.clip!)}
                                      title="Copy APA citation"
                                      aria-label={`Copy citation for ${item.title}`}
                                      className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                                    >
                                      {copiedKey === citeKey ? (
                                        <Check className="size-3 text-success" aria-hidden="true" />
                                      ) : (
                                        <Quote className="size-3" aria-hidden="true" />
                                      )}
                                    </button>
                                  )}
                                  {item.url && (
                                    <button
                                      type="button"
                                      onClick={(e) => openExternal(e, item.url!)}
                                      title="Open original webpage"
                                      aria-label={`Open original URL for ${item.title}`}
                                      className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                                    >
                                      <ExternalLink className="size-3" aria-hidden="true" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
