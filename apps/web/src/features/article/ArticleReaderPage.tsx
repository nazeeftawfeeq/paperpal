/**
 * Editorial Reader View (`/article/:id`) for saved web articles.
 *
 * - 48 px Top Bar: context-keeping Back button, folder pill, owner-only inline title edit,
 *   Light / Sepia / Dark reading theme switcher, Open original link, and right-rail toggle.
 * - Centered `max-w-[68ch]` editorial column in `Newsreader` serif typography with clean
 *   metadata header and safe Markdown rendering (`ArticleMarkdown`).
 * - Selecting text inside the article body surfaces a floating "Ask about selection" button
 *   that hands the passage to the Ask AI tab.
 * - Collapsible right rail (docked on desktop >= 1024px; Radix Sheet on narrower viewports)
 *   with Summary, synced streaming Ask AI, and instant 6-style Cite tabs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ExternalLink,
  Folder as FolderIcon,
  Loader2,
  PanelRight,
  Pencil,
  Sparkles,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "../../components/ui/sheet";
import { useTheme } from "../../contexts/ThemeContext";
import { VIEWER_THEME_STORAGE_KEY } from "../../contexts/theme";
import { useUser } from "../../contexts/useUser";
import { usePageTitle } from "../../hooks/usePageTitle";
import { getWebClip, updateWebClip, type WebClip } from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";
import { patchCachedLibraryClip, readCachedLibraryIndex } from "../library/libraryCache";
import { cacheWebClipDetail, readCachedWebClip } from "../library/useDocumentDetail";
import { MAX_QUOTE_CHARS } from "../viewer/panels/ai/citations";
import { fallbackTextToMarkdown } from "./articleCitations";
import { highlightArticlePassage } from "./articlePassage";
import { ArticleMarkdown } from "./ArticleMarkdown";
import { ArticleRightRail, type ArticleRailTab } from "./ArticleRightRail";

type ReadingTheme = "light" | "sepia" | "dark";

const THEME_OPTIONS: ReadonlyArray<{ id: ReadingTheme; label: string; paper: string; ink: string }> = [
  { id: "light", label: "Light", paper: "#ffffff", ink: "#27272a" },
  { id: "sepia", label: "Sepia", paper: "#f4ecd8", ink: "#5b4636" },
  { id: "dark", label: "Dark", paper: "#232326", ink: "#f4f4f5" },
];

interface SelectionPrompt {
  text: string;
  top: number;
  left: number;
}

function hostnameOf(url: string, fallback = ""): string {
  if (fallback.trim()) return fallback.trim().replace(/^www\./i, "");
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function resolveArticleBackUrl(clip: WebClip | null, locationState: unknown): string {
  const from = (locationState as { from?: unknown } | null | undefined)?.from;
  if (
    typeof from === "string" &&
    (from === "/library" || from.startsWith("/library/") || from.startsWith("/library?"))
  ) {
    return from;
  }
  const isOwner = !clip?.my_role || clip.my_role === "owner";
  if (clip?.folder && isOwner) return `/library/f/${clip.folder}`;
  if (clip && !isOwner) return "/library/shared";
  return "/library";
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true,
  );
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    setDesktop(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return desktop;
}

export default function ArticleReaderPage() {
  const { id } = useParams<{ id: string }>();
  const clipId = Number(id);
  const validId = Number.isInteger(clipId) && clipId > 0;
  const location = useLocation();
  const isDesktop = useIsDesktop();
  const { currentUser } = useUser();

  const { theme: appTheme, setTheme: setAppTheme, setViewerOverride } = useTheme();
  const [sepia, setSepia] = useState(() => {
    try {
      return localStorage.getItem(VIEWER_THEME_STORAGE_KEY) === "sepia";
    } catch {
      return false;
    }
  });
  const readingTheme: ReadingTheme = sepia ? "sepia" : appTheme;

  // Apply Sepia override only while mounted, matching the PDF Viewer's behavior.
  useEffect(() => {
    setViewerOverride(sepia ? "sepia" : null);
    return () => setViewerOverride(null);
  }, [sepia, setViewerOverride]);

  const setReadingTheme = useCallback(
    (next: ReadingTheme) => {
      try {
        localStorage.setItem(VIEWER_THEME_STORAGE_KEY, next);
      } catch {
        /* ignore storage errors */
      }
      if (next === "sepia") {
        setSepia(true);
      } else {
        setSepia(false);
        setAppTheme(next);
      }
    },
    [setAppTheme],
  );

  const [clip, setClip] = useState<WebClip | null>(() => (validId ? readCachedWebClip(clipId) : null));
  const [loading, setLoading] = useState<boolean>(() => validId && !readCachedWebClip(clipId));
  const [error, setError] = useState<string | null>(validId ? null : "Invalid article link.");

  const [railOpen, setRailOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true,
  );
  const [railTab, setRailTab] = useState<ArticleRailTab>("summary");
  const [quote, setQuote] = useState<string | null>(null);

  // Inline title editing (owner only).
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  // Highlight-to-quote floating pill.
  const articleBodyRef = useRef<HTMLDivElement | null>(null);
  const [selectionPrompt, setSelectionPrompt] = useState<SelectionPrompt | null>(null);

  usePageTitle(clip?.title ? `${clip.title} — PaperPal` : "Article — PaperPal");

  useEffect(() => {
    if (!validId) {
      setClip(null);
      setLoading(false);
      setError("Invalid article link.");
      return;
    }
    const cached = readCachedWebClip(clipId);
    setClip(cached);
    setLoading(!cached);
    setError(null);

    const ac = new AbortController();
    getWebClip(clipId, ac.signal)
      .then((data) => {
        if (ac.signal.aborted) return;
        cacheWebClipDetail(data);
        setClip(data);
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        if (!cached) {
          setError(apiErrorMessage(err, "Couldn't load this article."));
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [clipId, validId]);

  const isOwner = !clip?.my_role || clip.my_role === "owner";
  const backUrl = useMemo(() => resolveArticleBackUrl(clip, location.state), [clip, location.state]);

  const folderName = useMemo(() => {
    if (!clip?.folder) return null;
    const cachedIndex = readCachedLibraryIndex(currentUser?.id);
    return cachedIndex?.folders.find((f) => f.id === clip.folder)?.name ?? null;
  }, [clip?.folder, currentUser?.id]);

  const markdownBody = useMemo(() => {
    if (!clip) return "";
    if (clip.content_markdown?.trim()) return clip.content_markdown;
    if (clip.extracted_text?.trim()) return fallbackTextToMarkdown(clip.extracted_text);
    return "";
  }, [clip]);

  const startEditingTitle = useCallback(() => {
    if (!clip || !isOwner) return;
    setTitleDraft(clip.title);
    setEditingTitle(true);
    setTimeout(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }, 0);
  }, [clip, isOwner]);

  const commitTitle = useCallback(async () => {
    if (!clip || !editingTitle) return;
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === clip.title) return;
    setSavingTitle(true);
    try {
      const updated = await updateWebClip(clip.id, { title: next });
      cacheWebClipDetail(updated);
      if (currentUser?.id) patchCachedLibraryClip(currentUser.id, clip.id, { title: updated.title });
      setClip(updated);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't rename article"));
    } finally {
      setSavingTitle(false);
    }
  }, [clip, editingTitle, titleDraft, currentUser?.id]);

  // Selection -> "Ask about selection" floating pill for the article owner.
  const handleBodySelection = useCallback(() => {
    if (!isOwner) return;
    const container = articleBodyRef.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPrompt(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) {
      setSelectionPrompt(null);
      return;
    }
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 8) {
      setSelectionPrompt(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionPrompt(null);
      return;
    }
    setSelectionPrompt({
      text: text.slice(0, MAX_QUOTE_CHARS),
      top: Math.max(56, rect.top - 42),
      left: Math.min(window.innerWidth - 110, Math.max(110, rect.left + rect.width / 2)),
    });
  }, [isOwner]);

  const askAboutSelection = useCallback(() => {
    if (!selectionPrompt) return;
    setQuote(selectionPrompt.text);
    setRailTab("ai");
    setRailOpen(true);
    setSelectionPrompt(null);
    window.getSelection()?.removeAllRanges();
  }, [selectionPrompt]);

  const handleHighlightPassage = useCallback(
    (sourceText: string) => {
      const container = articleBodyRef.current;
      if (!container) return;
      if (!isDesktop) setRailOpen(false);
      const found = highlightArticlePassage(container, sourceText);
      if (!found) {
        toast.info("Couldn't locate that exact passage in the article.");
      }
    },
    [isDesktop],
  );

  if (loading) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
        <Loader2 className="size-5 animate-spin text-primary" />
        <span>Opening article…</span>
      </div>
    );
  }

  if (error || !clip) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <p className="text-sm text-muted-foreground">{error || "Article not found."}</p>
        <Button asChild variant="outline" size="sm">
          <Link to={backUrl}>
            <ArrowLeft className="mr-1.5 size-4" />
            Back to library
          </Link>
        </Button>
      </div>
    );
  }

  const domain = hostnameOf(clip.url, clip.domain);
  const metaParts: string[] = [];
  if (clip.author) metaParts.push(clip.author);
  if (clip.published_date) metaParts.push(clip.published_date);
  if (clip.reading_time_minutes != null && clip.reading_time_minutes > 0) {
    metaParts.push(`${clip.reading_time_minutes} min read`);
  }
  if (domain && domain !== clip.site_name) metaParts.push(domain);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground" data-article-reader>
      {/* 48 px Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-2.5 sm:px-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <Button asChild variant="ghost" size="sm" className="h-8 shrink-0 gap-1.5 px-2">
            <Link to={backUrl} aria-label="Back to library">
              <ArrowLeft className="size-4" />
              <span className="hidden sm:inline">Back</span>
            </Link>
          </Button>

          {clip.folder && folderName && (
            <Link
              to={`/library/f/${clip.folder}`}
              className="hidden max-w-[160px] shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:inline-flex"
            >
              <FolderIcon className="size-3 shrink-0" />
              <span className="truncate">{folderName}</span>
            </Link>
          )}

          <div className="min-w-0 flex-1">
            {editingTitle ? (
              <input
                ref={titleInputRef}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void commitTitle()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void commitTitle();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingTitle(false);
                  }
                }}
                aria-label="Article title"
                className="h-8 w-full max-w-md rounded-md border border-input bg-background px-2 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            ) : isOwner ? (
              <button
                type="button"
                onClick={startEditingTitle}
                disabled={savingTitle}
                title="Click to rename article"
                className="group inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent/60"
              >
                <span className="truncate">{clip.title}</span>
                <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            ) : (
              <span className="block truncate px-1.5 text-sm font-medium text-foreground">{clip.title}</span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Light / Sepia / Dark reading theme switcher */}
          <div
            role="radiogroup"
            aria-label="Reading theme"
            className="flex items-center rounded-md border border-border bg-muted/40 p-0.5"
          >
            {THEME_OPTIONS.map((opt) => {
              const active = readingTheme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${opt.label} theme`}
                  title={`${opt.label} theme`}
                  onClick={() => setReadingTheme(opt.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium transition-colors",
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className="flex size-3.5 items-center justify-center rounded-full text-[7px] leading-none font-semibold ring-1 ring-black/15"
                    style={{ background: opt.paper, color: opt.ink }}
                  >
                    A
                  </span>
                  <span className="hidden md:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs">
            <a href={clip.url} target="_blank" rel="noopener noreferrer" title="Open original page">
              <ExternalLink className="size-3.5" />
              <span className="hidden sm:inline">Original</span>
            </a>
          </Button>

          <Button
            type="button"
            variant={railOpen ? "secondary" : "ghost"}
            size="icon"
            className="size-8"
            onClick={() => setRailOpen((v) => !v)}
            aria-label={railOpen ? "Hide article panel" : "Show article panel"}
            aria-pressed={railOpen}
            title={railOpen ? "Hide panel" : "Summary, AI & Cite"}
          >
            <PanelRight className="size-4" />
          </Button>
        </div>
      </header>

      {/* Main split workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Editorial Reading Column */}
        <main
          className="min-w-0 flex-1 overflow-y-auto"
          onScroll={() => {
            if (selectionPrompt) setSelectionPrompt(null);
          }}
          onMouseDown={(e) => {
            if (
              selectionPrompt &&
              !(e.target instanceof HTMLElement && e.target.closest("[data-selection-ask]"))
            ) {
              setSelectionPrompt(null);
            }
          }}
        >
          <article className="mx-auto w-full max-w-[68ch] px-5 py-8 sm:px-8 sm:py-12">
            <header className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>{clip.site_name || domain || "Web Article"}</span>
                {!isOwner && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
                    <Users className="size-3" />
                    Shared with you
                  </span>
                )}
              </div>

              <h1 className="font-serif text-3xl leading-[1.2] font-semibold tracking-tight text-foreground sm:text-[2.125rem]">
                {clip.title}
              </h1>

              {metaParts.length > 0 && (
                <p className="text-[13px] text-muted-foreground">{metaParts.join(" · ")}</p>
              )}
            </header>

            <hr className="my-7 border-border" />

            <div
              ref={articleBodyRef}
              onMouseUp={handleBodySelection}
              onKeyUp={handleBodySelection}
            >
              {markdownBody ? (
                <ArticleMarkdown markdown={markdownBody} />
              ) : (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  <p className="mb-3">No readable text was saved for this article.</p>
                  <Button asChild variant="outline" size="sm">
                    <a href={clip.url} target="_blank" rel="noopener noreferrer">
                      Open original page
                      <ExternalLink className="ml-1.5 size-3.5" />
                    </a>
                  </Button>
                </div>
              )}
            </div>
          </article>
        </main>

        {/* Desktop docked right rail */}
        {isDesktop && railOpen && (
          <aside
            aria-label="Article tools panel"
            className="w-[360px] shrink-0 border-l border-border bg-background xl:w-[390px]"
          >
            <ArticleRightRail
              clip={clip}
              isOwner={isOwner}
              activeTab={railTab}
              onTabChange={setRailTab}
              quote={quote}
              onClearQuote={() => setQuote(null)}
              backUrl={backUrl}
              onHighlightPassage={handleHighlightPassage}
            />
          </aside>
        )}

        {/* Mobile/Tablet overlay Sheet */}
        {!isDesktop && (
          <Sheet open={railOpen} onOpenChange={setRailOpen}>
            <SheetContent side="right" className="w-[90vw] max-w-[400px] gap-0 p-0" showCloseButton={false}>
              <SheetTitle className="sr-only">Article tools</SheetTitle>
              <ArticleRightRail
                clip={clip}
                isOwner={isOwner}
                activeTab={railTab}
                onTabChange={setRailTab}
                quote={quote}
                onClearQuote={() => setQuote(null)}
                backUrl={backUrl}
                onHighlightPassage={handleHighlightPassage}
              />
            </SheetContent>
          </Sheet>
        )}
      </div>

      {/* Floating highlight-to-quote pill */}
      {selectionPrompt && (
        <div
          data-selection-ask
          style={{
            position: "fixed",
            top: selectionPrompt.top,
            left: selectionPrompt.left,
            transform: "translateX(-50%)",
          }}
          className="z-50 animate-in fade-in-0 zoom-in-95 duration-100"
        >
          <Button
            type="button"
            size="sm"
            onClick={askAboutSelection}
            className="h-8 gap-1.5 rounded-full px-3 text-xs shadow-md"
          >
            <Sparkles className="size-3.5" />
            Ask about selection
          </Button>
        </div>
      )}
    </div>
  );
}
