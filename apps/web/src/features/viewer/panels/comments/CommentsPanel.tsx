/**
 * The Comments panel (specs/viewer.md Phase 7), replacing human chat:
 * - discussion threads anchored to annotations on the document;
 * - replies, inline edit and delete, resolve and reopen;
 * - filter by Open / Resolved / All plus text search;
 * - per-thread unread dots and "Mark all read";
 * - commenters and the document owner participate; viewers read only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, MessageCircle, Search, X } from "lucide-react";
import { useAnnotationState } from "@embedpdf/react/annotation";

import { Button } from "../../../../components/ui/button";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";
import { canReplyComment, type AnnotationRow } from "../../annotations/sync";
import { useAnnotationRows } from "../../annotations/useAnnotationSync";
import { domScrollBehavior, handleRadioGroupKeyDown } from "../../shell/a11y";
import { useViewer } from "../../store";
import { useJumpToAnnotation } from "../annotations/useJumpToAnnotation";
import { EmptyState, PanelActions, PanelErrorState } from "../shared";
import { CommentThreadCard } from "./CommentThreadCard";
import { countThreads, filterThreads, type ThreadFilter } from "./model";

export function CommentsPanel() {
  const { me, role, activeAnnotationId, setActiveAnnotationId, focusedThreadId, clearFocusedThread } = useViewer();
  const sync = useAnnotationRows();
  const selectedOnPage = useAnnotationState((s) => s.selected);
  const jumpToAnnotation = useJumpToAnnotation();

  const [filter, setFilter] = useState<ThreadFilter>("open");
  const [query, setQuery] = useState("");
  // Keep a targeted bare annotation visible in the list until the user navigates away or posts a reply.
  const [pinnedId, setPinnedId] = useState<string | null>(focusedThreadId);
  const listRef = useRef<HTMLDivElement>(null);

  const canReply = canReplyComment(role);

  // When opened via "Discuss / Reply" on a specific annotation, pin it and switch filter if it's resolved.
  useEffect(() => {
    if (!focusedThreadId) return;
    setPinnedId(focusedThreadId);
    const target = sync.rows.find((r) => r.client_id === focusedThreadId);
    if (target) {
      if (target.resolved_at && filter === "open") setFilter("resolved");
      else if (!target.resolved_at && filter === "resolved") setFilter("open");
    }
  }, [focusedThreadId, sync.rows, filter]);

  // Two-way sync: selecting an annotation on the PDF scrolls its thread card into view if listed.
  const pageSelectedNm = selectedOnPage.length === 1 ? (selectedOnPage[0].nm ?? null) : null;
  useEffect(() => {
    if (!pageSelectedNm) return;
    setActiveAnnotationId(pageSelectedNm);
  }, [pageSelectedNm, setActiveAnnotationId]);

  const counts = useMemo(() => countThreads(sync.rows, pinnedId), [sync.rows, pinnedId]);
  const visible = useMemo(
    () => filterThreads(sync.rows, filter, query, pinnedId),
    [sync.rows, filter, query, pinnedId],
  );

  useEffect(() => {
    const targetId = focusedThreadId ?? activeAnnotationId;
    if (!targetId || !listRef.current) return;
    const card = listRef.current.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(targetId)}"]`);
    card?.scrollIntoView({ block: "nearest", behavior: domScrollBehavior() });
  }, [focusedThreadId, activeAnnotationId, visible.length]);

  const handleJump = useCallback(
    (row: AnnotationRow) => {
      jumpToAnnotation(row);
    },
    [jumpToAnnotation],
  );

  const handleReply = useCallback(
    async (row: AnnotationRow, body: string) => {
      await sync.addCommentReply(row, body);
    },
    [sync],
  );

  const handleEditReply = useCallback(
    async (row: AnnotationRow, commentId: number, body: string) => {
      await sync.editCommentReply(row, commentId, body);
    },
    [sync],
  );

  const handleDeleteReply = useCallback(
    async (row: AnnotationRow, commentId: number) => {
      await sync.deleteCommentReply(row, commentId);
    },
    [sync],
  );

  const handleResolve = useCallback(
    async (row: AnnotationRow, resolved: boolean) => {
      await sync.setResolved(row, resolved);
    },
    [sync],
  );

  const filters: { id: ThreadFilter; label: string; count: number }[] = [
    { id: "open", label: "Open", count: counts.open },
    { id: "resolved", label: "Resolved", count: counts.resolved },
    { id: "all", label: "All", count: counts.total },
  ];

  return (
    <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col">
      <PanelActions>
        {sync.unreadCount > 0 && (
          <Tip label="Mark all comments as read">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pp-sheet-btn"
              aria-label="Mark all read"
              onClick={() => sync.markAllThreadsRead()}
            >
              <CheckCheck />
            </Button>
          </Tip>
        )}
      </PanelActions>

      {!sync.loaded ? (
        <div className="tw:space-y-2.5 tw:p-3" aria-busy aria-label="Loading comments">
          {[0, 1, 2].map((i) => (
            <div key={i} className="tw:space-y-2 tw:rounded-lg tw:border tw:border-border tw:p-3">
              <div className="pp-shimmer tw:h-3 tw:w-1/2 tw:rounded" />
              <div className="pp-shimmer tw:h-3 tw:w-full tw:rounded" />
              <div className="pp-shimmer tw:h-3 tw:w-2/3 tw:rounded" />
            </div>
          ))}
        </div>
      ) : sync.loadError ? (
        <PanelErrorState title="Couldn't load comments" description={sync.loadError} onRetry={sync.retryLoad} />
      ) : counts.total === 0 ? (
        <EmptyState icon={<MessageCircle />} title="No comment threads yet">
          {canReply ? (
            <p className="tw:max-w-xs">
              Comments are anchored to annotations. Add a comment to any highlight or note, or click the comment icon on an annotation to start a discussion.
            </p>
          ) : (
            <p className="tw:max-w-xs">
              Discussions anchored to highlights and notes by the owner or commenters will appear here.
            </p>
          )}
        </EmptyState>
      ) : (
        <>
          {/* Filter bar: Open / Resolved / All + search */}
          <div className="tw:flex tw:shrink-0 tw:flex-col tw:gap-2 tw:border-b tw:border-border tw:p-2.5">
            <div
              role="radiogroup"
              aria-label="Filter threads"
              onKeyDown={handleRadioGroupKeyDown}
              className="tw:grid tw:grid-cols-3 tw:gap-0.5 tw:rounded-lg tw:bg-muted tw:p-0.5"
            >
              {filters.map((f) => {
                const selected = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={cn(
                      "pp-compact tw:flex tw:h-7 tw:items-center tw:justify-center tw:gap-1 tw:rounded-md tw:text-xs tw:font-medium tw:transition-colors",
                      selected
                        ? "tw:bg-background tw:text-foreground tw:shadow-xs"
                        : "tw:text-muted-foreground tw:hover:text-foreground",
                    )}
                    onClick={() => setFilter(f.id)}
                  >
                    <span>{f.label}</span>
                    <span className="tw:tabular-nums tw:text-[11px] tw:text-muted-foreground">{f.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="tw:flex tw:h-8 tw:items-center tw:gap-1.5 tw:rounded-md tw:border tw:border-input tw:bg-background tw:pr-1 tw:pl-2 tw:focus-within:ring-2 tw:focus-within:ring-ring/50">
              <Search className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
              <input
                type="search"
                aria-label="Search comments"
                placeholder="Search comments…"
                value={query}
                className="tw:h-full tw:min-w-0 tw:flex-1 tw:bg-transparent tw:text-xs tw:outline-none tw:focus-visible:outline-none tw:placeholder:text-muted-foreground tw:[&::-webkit-search-cancel-button]:hidden"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery("");
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear comment search"
                  className="pp-compact-icon tw:flex tw:size-5 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:bg-accent"
                  onClick={() => setQuery("")}
                >
                  <X className="tw:size-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Thread list */}
          <div ref={listRef} className="tw:min-h-0 tw:flex-1 tw:space-y-2.5 tw:overflow-y-auto tw:p-2.5">
            {visible.length === 0 ? (
              <div className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:py-10 tw:text-center">
                <p className="tw:text-sm tw:font-medium">
                  {query.trim()
                    ? "No matching comments"
                    : filter === "open"
                      ? "No open threads"
                      : "No resolved threads"}
                </p>
                <p className="tw:max-w-xs tw:text-xs tw:text-muted-foreground">
                  {query.trim()
                    ? "Try a different search term or switch the status filter."
                    : filter === "open" && counts.resolved > 0
                      ? `All ${counts.resolved} thread${counts.resolved === 1 ? "" : "s"} on this paper ${counts.resolved === 1 ? "is" : "are"} resolved.`
                      : "Resolved discussions will show up here."}
                </p>
                <div className="tw:mt-1 tw:flex tw:gap-2">
                  {query.trim() && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setQuery("")}>
                      Clear search
                    </Button>
                  )}
                  {filter === "open" && counts.resolved > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setFilter("resolved")}>
                      Show resolved ({counts.resolved})
                    </Button>
                  )}
                  {filter === "resolved" && counts.open > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setFilter("open")}>
                      Show open ({counts.open})
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              visible.map((row) => (
                <CommentThreadCard
                  key={row.client_id}
                  row={row}
                  meId={me.id}
                  role={role}
                  active={row.client_id === activeAnnotationId}
                  unread={sync.unreadThreadIds.has(row.id)}
                  autoFocusReply={row.client_id === focusedThreadId}
                  onAutoFocused={clearFocusedThread}
                  onJump={handleJump}
                  onMarkRead={sync.markThreadRead}
                  onReply={handleReply}
                  onEditReply={handleEditReply}
                  onDeleteReply={handleDeleteReply}
                  onResolve={handleResolve}
                />
              ))
            )}
          </div>

          {!canReply && (
            <p className="tw:shrink-0 tw:border-t tw:border-border tw:px-3 tw:py-2 tw:text-center tw:text-[11px] tw:text-muted-foreground">
              View-only access. Ask the owner for commenter access to reply or resolve threads.
            </p>
          )}
        </>
      )}
    </div>
  );
}
