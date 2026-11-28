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
    <div className="flex min-h-0 flex-1 flex-col">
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
        <div className="space-y-2.5 p-3" aria-busy aria-label="Loading comments">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border p-3">
              <div className="pp-shimmer h-3 w-1/2 rounded" />
              <div className="pp-shimmer h-3 w-full rounded" />
              <div className="pp-shimmer h-3 w-2/3 rounded" />
            </div>
          ))}
        </div>
      ) : sync.loadError ? (
        <PanelErrorState title="Couldn't load comments" description={sync.loadError} onRetry={sync.retryLoad} />
      ) : counts.total === 0 ? (
        <EmptyState icon={<MessageCircle />} title="No comment threads yet">
          {canReply ? (
            <p className="max-w-xs">
              Comments are anchored to annotations. Add a comment to any highlight or note, or click the comment icon on an annotation to start a discussion.
            </p>
          ) : (
            <p className="max-w-xs">
              Discussions anchored to highlights and notes by the owner or commenters will appear here.
            </p>
          )}
        </EmptyState>
      ) : (
        <>
          {/* Filter bar: Open / Resolved / All + search */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-border p-2.5">
            <div
              role="radiogroup"
              aria-label="Filter threads"
              onKeyDown={handleRadioGroupKeyDown}
              className="grid grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5"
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
                      " flex h-7 items-center justify-center gap-1 rounded-md text-xs font-medium transition-colors",
                      selected
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    onClick={() => setFilter(f.id)}
                  >
                    <span>{f.label}</span>
                    <span className="tabular-nums text-[11px] text-muted-foreground">{f.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex h-8 items-center gap-1.5 rounded-md border border-input bg-background pr-1 pl-2 focus-within:ring-2 focus-within:ring-ring/50">
              <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <input
                type="search"
                aria-label="Search comments"
                placeholder="Search comments…"
                value={query}
                className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none focus-visible:outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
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
                  className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent"
                  onClick={() => setQuery("")}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Thread list */}
          <div ref={listRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
            {visible.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <p className="text-sm font-medium">
                  {query.trim()
                    ? "No matching comments"
                    : filter === "open"
                      ? "No open threads"
                      : "No resolved threads"}
                </p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  {query.trim()
                    ? "Try a different search term or switch the status filter."
                    : filter === "open" && counts.resolved > 0
                      ? `All ${counts.resolved} thread${counts.resolved === 1 ? "" : "s"} on this paper ${counts.resolved === 1 ? "is" : "are"} resolved.`
                      : "Resolved discussions will show up here."}
                </p>
                <div className="mt-1 flex gap-2">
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
            <p className="shrink-0 border-t border-border px-3 py-2 text-center text-[11px] text-muted-foreground">
              View-only access. Ask the owner for commenter access to reply or resolve threads.
            </p>
          )}
        </>
      )}
    </div>
  );
}
