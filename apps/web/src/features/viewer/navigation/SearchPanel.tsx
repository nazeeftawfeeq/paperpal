/**
 * In-document search (EmbedPDF's search plugin): a search box with match options, next and
 * previous, and every hit listed by page with the words around it. Hits are highlighted on the
 * pages (`<SearchLayer>` in ViewerPage) and counted on the thumbnails. `SearchPill` keeps next and
 * previous on screen once the list is closed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CaseSensitive, ChevronDown, ChevronUp, Loader2, Search, WholeWord, X } from "lucide-react";
import { useSearch, useSearchEvent, useSearchHits, useSearchState, type SearchHit } from "@embedpdf/react/search";

import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { OVERLAY_QUERY } from "../shell/layout";
import { useViewer } from "../store";

const TYPING_DELAY_MS = 250;
/** More hits than this aren't listed (they're still highlighted and stepped through). */
const LIST_LIMIT = 500;

function Toggle({ label, pressed, onChange, children }: { label: string; pressed: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        className={cn(
          "tw:flex tw:size-7 tw:items-center tw:justify-center tw:rounded-md tw:text-muted-foreground tw:hover:bg-accent",
          pressed && "tw:bg-primary/15 tw:text-primary tw:hover:bg-primary/20",
        )}
        onClick={() => onChange(!pressed)}
      >
        {children}
      </button>
    </Tip>
  );
}

/** "3 of 12", "No matches", or how far a long search has got. */
function useCountLabel() {
  const { status, hitCount, activeHitIndex, progress, query } = useSearchState();
  if (!query?.text) return "";
  if (status === "error") return "Search failed";
  if (hitCount === 0) return status === "searching" ? "Searching…" : "No matches";
  const of = `${activeHitIndex + 1} of ${hitCount}${status === "searching" ? "+" : ""}`;
  return status === "searching" && progress.pageCount > 0 ? `${of} · page ${progress.pagesSearched}/${progress.pageCount}` : of;
}

function HitText({ hit }: { hit: SearchHit }) {
  const s = hit.snippet;
  if (!s) return <span className="tw:text-muted-foreground">Match</span>;
  return (
    <>
      {s.before && <span className="tw:text-muted-foreground">…{s.before}</span>}
      <mark className="tw:rounded-sm tw:bg-[#FFE066] tw:px-0.5 tw:text-black">{s.match}</mark>
      {s.after && <span className="tw:text-muted-foreground">{s.after}…</span>}
    </>
  );
}

export function SearchPanel() {
  const search = useSearch();
  const query = useSearchState((s) => s.query);
  const status = useSearchState((s) => s.status);
  const activeHitIndex = useSearchState((s) => s.activeHitIndex);
  const hits = useSearchHits();
  const { searchRequest, setRailOpen } = useViewer();
  const count = useCountLabel();

  const [text, setText] = useState(query?.text ?? "");
  const [matchCase, setMatchCase] = useState(!!query?.matchCase);
  const [wholeWord, setWholeWord] = useState(!!query?.wholeWord);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  // A search started from the box shows its first match as soon as there is one.
  const revealFirst = useRef(false);

  const run = (value: string, options = { matchCase, wholeWord }) => {
    window.clearTimeout(timer.current);
    if (!value.trim()) {
      search.clear();
      return;
    }
    revealFirst.current = true;
    search.search({ text: value, ...options }).catch(() => undefined);
  };
  const runSoon = (value: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => run(value), TYPING_DELAY_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useSearchEvent(
    (s) => s.onProgressChanged,
    (e) => {
      if (revealFirst.current && e.hitCount > 0) {
        revealFirst.current = false;
        search.revealActiveHit();
      }
    },
  );

  // Ctrl+F, "/" or the palette: focus the box, and search for what the palette passed.
  useEffect(() => {
    if (!searchRequest) return;
    if (searchRequest.query) {
      setText(searchRequest.query);
      run(searchRequest.query);
    }
    // After the rail has opened and laid out.
    const id = window.requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => window.cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request should refocus
  }, [searchRequest]);

  // Keep the active hit's row in view as you step through.
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeHitIndex]);

  const step = (forward: boolean) => {
    if (!text.trim()) return;
    // The box changed since the last search: search for it first.
    if (text !== query?.text || matchCase !== !!query?.matchCase || wholeWord !== !!query?.wholeWord) {
      run(text);
      return;
    }
    if (forward) search.nextHit();
    else search.previousHit();
  };

  const byPage = useMemo(() => {
    // The engine searches from the current page on and wraps round; list the pages in order.
    const groups = new Map<number, { hit: SearchHit; index: number }[]>();
    hits.slice(0, LIST_LIMIT).forEach((hit, index) => {
      const group = groups.get(hit.pageIndex);
      if (group) group.push({ hit, index });
      else groups.set(hit.pageIndex, [{ hit, index }]);
    });
    return [...groups.entries()]
      .sort(([a], [b]) => a - b)
      .map(([pageIndex, list]) => ({ pageIndex, hits: list.sort((a, b) => a.hit.start - b.hit.start) }));
  }, [hits]);

  return (
    <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col">
      <div className="tw:flex tw:flex-col tw:gap-2 tw:border-b tw:border-border tw:p-2">
        <div className="tw:flex tw:h-9 tw:items-center tw:gap-1 tw:rounded-md tw:border tw:border-input tw:bg-background tw:pr-1 tw:pl-2 tw:focus-within:ring-2 tw:focus-within:ring-ring/50">
          <Search className="tw:size-4 tw:shrink-0 tw:text-muted-foreground" />
          <input
            ref={input}
            type="search"
            aria-label="Search in document"
            placeholder="Search in document"
            className="tw:h-full tw:min-w-0 tw:flex-1 tw:bg-transparent tw:text-sm tw:outline-none tw:focus-visible:outline-none tw:placeholder:text-muted-foreground tw:[&::-webkit-search-cancel-button]:hidden"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              runSoon(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                step(!e.shiftKey);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (text) {
                  setText("");
                  run("");
                } else {
                  input.current?.blur();
                  if (window.matchMedia(OVERLAY_QUERY).matches) setRailOpen(false);
                }
              }
            }}
          />
          {status === "searching" && <Loader2 aria-label="Searching" className="tw:size-3.5 tw:shrink-0 tw:animate-spin tw:text-muted-foreground" />}
          {text && (
            <button
              type="button"
              aria-label="Clear search"
              className="tw:flex tw:size-6 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:bg-accent"
              onClick={() => {
                setText("");
                run("");
                input.current?.focus();
              }}
            >
              <X className="tw:size-3.5" />
            </button>
          )}
        </div>
        <div className="tw:flex tw:items-center tw:gap-0.5">
          <Toggle
            label="Match case"
            pressed={matchCase}
            onChange={(on) => {
              setMatchCase(on);
              if (text.trim()) run(text, { matchCase: on, wholeWord });
            }}
          >
            <CaseSensitive className="tw:size-4" />
          </Toggle>
          <Toggle
            label="Whole words"
            pressed={wholeWord}
            onChange={(on) => {
              setWholeWord(on);
              if (text.trim()) run(text, { matchCase, wholeWord: on });
            }}
          >
            <WholeWord className="tw:size-4" />
          </Toggle>
          <span className="tw:ml-1 tw:min-w-0 tw:flex-1 tw:truncate tw:text-xs tw:text-muted-foreground tw:tabular-nums" aria-live="polite" data-testid="search-count">
            {count}
          </span>
          <Tip label="Previous match (Shift+Enter)">
            <Button variant="ghost" size="icon-sm" aria-label="Previous match" disabled={!hits.length} onClick={() => step(false)}>
              <ChevronUp />
            </Button>
          </Tip>
          <Tip label="Next match (Enter)">
            <Button variant="ghost" size="icon-sm" aria-label="Next match" disabled={!hits.length} onClick={() => step(true)}>
              <ChevronDown />
            </Button>
          </Tip>
        </div>
      </div>

      <div ref={list} className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:p-1" role="list" aria-label="Matches">
        {!query?.text && (
          <p className="tw:px-3 tw:py-8 tw:text-center tw:text-sm tw:text-muted-foreground">
            Find words in this PDF. Matches are highlighted on the pages and counted on the thumbnails.
          </p>
        )}
        {query?.text && status === "error" && (
          <div role="alert" className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:px-4 tw:py-8 tw:text-center">
            <AlertCircle className="tw:size-5 tw:text-destructive" aria-hidden />
            <p className="tw:text-sm tw:font-medium">Search couldn't finish</p>
            <Button size="sm" variant="outline" onClick={() => run(text)}>
              Retry
            </Button>
          </div>
        )}
        {query?.text && status !== "searching" && status !== "error" && hits.length === 0 && (
          <div className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:px-4 tw:py-8 tw:text-center">
            <p className="tw:text-sm tw:font-medium">No matches for “{query.text}”</p>
            <p className="tw:text-xs tw:text-muted-foreground">
              {matchCase || wholeWord
                ? "Try turning off match case or whole words, or search for a shorter phrase."
                : "Try a different spelling or a shorter phrase."}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setText("");
                run("");
                input.current?.focus();
              }}
            >
              Clear search
            </Button>
          </div>
        )}
        {byPage.map((group) => (
          <section key={group.pageIndex} className="tw:mb-1">
            <h3 className="tw:sticky tw:top-0 tw:bg-background/95 tw:px-2 tw:py-1 tw:text-xs tw:font-medium tw:text-muted-foreground tw:backdrop-blur">
              Page {group.pageIndex + 1}
            </h3>
            {group.hits.map(({ hit, index }) => (
              <button
                key={`${hit.pageIndex}:${hit.start}`}
                type="button"
                role="listitem"
                aria-current={index === activeHitIndex ? "true" : undefined}
                className={cn(
                  "tw:block tw:w-full tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:text-[13px] tw:leading-snug tw:break-words tw:hover:bg-accent",
                  index === activeHitIndex && "tw:bg-accent tw:ring-1 tw:ring-[#FF9632]",
                )}
                onClick={() => {
                  search.goToHit(index);
                  if (window.matchMedia(OVERLAY_QUERY).matches) setRailOpen(false);
                }}
              >
                <HitText hit={hit} />
              </button>
            ))}
          </section>
        ))}
        {hits.length > LIST_LIMIT && (
          <p className="tw:px-3 tw:py-2 tw:text-xs tw:text-muted-foreground">
            Showing the first {LIST_LIMIT} of {hits.length} matches. Next and previous go through them all.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Over the pages while there are hits and the hit list isn't open (a closed rail, or a phone):
 * the count, next and previous, and a way to clear the search.
 */
export function SearchPill() {
  const search = useSearch();
  const hitCount = useSearchState((s) => s.hitCount);
  const { railOpen, railTab, focusSearch } = useViewer();
  const count = useCountLabel();
  if (hitCount === 0 || (railOpen && railTab === "search")) return null;
  return (
    <div className="pp-ui tw:pointer-events-auto tw:flex tw:items-center tw:gap-0.5 tw:rounded-full tw:border tw:border-border tw:bg-popover/95 tw:py-0.5 tw:pr-0.5 tw:pl-3 tw:text-popover-foreground tw:shadow-lg tw:backdrop-blur">
      <button type="button" title="Open search results" className="tw:text-xs tw:tabular-nums tw:hover:underline" onClick={() => focusSearch()}>
        {count}
      </button>
      <Button variant="ghost" size="icon-sm" aria-label="Previous match" onClick={() => search.previousHit()}>
        <ChevronUp />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Next match" onClick={() => search.nextHit()}>
        <ChevronDown />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Clear search" onClick={() => search.clear()}>
        <X />
      </Button>
    </div>
  );
}
