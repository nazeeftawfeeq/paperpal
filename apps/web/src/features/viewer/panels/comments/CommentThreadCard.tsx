/**
 * One discussion thread anchored to an annotation in the Comments panel (specs/viewer.md Phase 7).
 * Shows the anchored passage (quote, area thumbnail, drawing or text box), the annotation's root
 * comment, chronological replies with inline edit/delete, resolve/reopen, unread dot, and a reply
 * composer for commenters and the document owner (viewers read only).
 */
import { useEffect, useRef, useState } from "react";
import { format, formatDistanceToNow } from "date-fns";
import { ArrowUp, CheckCircle2, Loader2, Pencil, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "../../../../components/ui/button";
import { Textarea } from "../../../../components/ui/textarea";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";
import {
  authorName,
  canDeleteComment,
  canEditComment,
  canReplyComment,
  isTextMarkup,
  type AnnotationAuthor,
  type AnnotationComment,
  type AnnotationRow,
  type Role,
} from "../../annotations/sync";
import { KIND_ICON } from "../annotations/AnnotationCard";
import { AreaThumbnail, InkPreview } from "../annotations/AreaThumbnail";
import { KIND_LABEL } from "../annotations/model";

function authorInitials(user: AnnotationAuthor): string {
  const first = (user.first_name ?? "").trim();
  const last = (user.last_name ?? "").trim();
  if (first && last) return `${first[0]}${last[0]}`.toUpperCase();
  return (first[0] || user.username[0] || "?").toUpperCase();
}

function Avatar({ user }: { user: AnnotationAuthor }) {
  return (
    <span
      aria-hidden
      className="tw:flex tw:size-5 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-[10px] tw:font-semibold tw:text-muted-foreground"
    >
      {authorInitials(user)}
    </span>
  );
}

interface ReplyRowProps {
  comment: AnnotationComment;
  meId: number | undefined;
  role: Role;
  onEdit: (commentId: number, body: string) => Promise<void>;
  onDelete: (commentId: number) => Promise<void>;
}

function ReplyRow({ comment, meId, role, onEdit, onDelete }: ReplyRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [busy, setBusy] = useState(false);

  const editable = canEditComment(comment, meId, role);
  const deletable = canDeleteComment(comment, meId, role);

  useEffect(() => {
    if (!editing) setDraft(comment.body);
  }, [comment.body, editing]);

  const created = new Date(comment.created_at);
  const timeLabel = formatDistanceToNow(created, { addSuffix: true });
  const exactTime = format(created, "PPpp");

  const saveEdit = async () => {
    const clean = draft.trim();
    if (!clean) return;
    if (clean === comment.body) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onEdit(comment.id, clean);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await onDelete(comment.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-comment-id={comment.id}
      className="tw:group/reply tw:space-y-1 tw:border-t tw:border-border/70 tw:pt-2"
    >
      <div className="tw:flex tw:items-center tw:gap-1.5">
        <Avatar user={comment.user} />
        <span className="tw:min-w-0 tw:truncate tw:text-xs tw:font-medium tw:text-foreground">
          {authorName(comment.user)}
        </span>
        <time
          dateTime={comment.created_at}
          title={comment.edited_at ? `${exactTime} (edited)` : exactTime}
          className="tw:shrink-0 tw:text-[11px] tw:text-muted-foreground"
        >
          {timeLabel}
        </time>
        {comment.edited_at && (
          <span className="tw:shrink-0 tw:text-[10px] tw:text-muted-foreground/80">(edited)</span>
        )}
        {(editable || deletable) && !editing && (
          <div className="tw:ml-auto tw:flex tw:shrink-0 tw:items-center tw:gap-0.5 tw:opacity-100 tw:transition-opacity tw:md:opacity-0 tw:md:group-hover/reply:opacity-100 tw:md:group-focus-within/reply:opacity-100">
            {editable && (
              <Tip label="Edit reply">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label="Edit reply"
                  className="pp-compact-icon tw:size-6 tw:text-muted-foreground"
                  onClick={() => {
                    setDraft(comment.body);
                    setEditing(true);
                  }}
                >
                  <Pencil className="tw:size-3" />
                </Button>
              </Tip>
            )}
            {deletable && (
              <Tip label="Delete reply">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label="Delete reply"
                  className="pp-compact-icon tw:size-6 tw:text-muted-foreground tw:hover:text-destructive"
                  onClick={() => void remove()}
                >
                  <Trash2 className="tw:size-3" />
                </Button>
              </Tip>
            )}
          </div>
        )}
      </div>

      {editing ? (
        <div className="tw:space-y-1.5 tw:pl-6" onKeyDown={(e) => e.stopPropagation()}>
          <Textarea
            autoFocus
            value={draft}
            maxLength={10000}
            aria-label="Edit reply"
            className="tw:max-h-40 tw:min-h-14 tw:resize-y tw:text-xs"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void saveEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setDraft(comment.body);
                setEditing(false);
              }
            }}
          />
          <div className="tw:flex tw:justify-end tw:gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="pp-compact tw:h-7 tw:px-2 tw:text-xs"
              disabled={busy}
              onClick={() => {
                setDraft(comment.body);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
              disabled={busy || !draft.trim()}
              onClick={() => void saveEdit()}
            >
              Save
            </Button>
          </div>
        </div>
      ) : (
        <p className="tw:pl-6 tw:text-[13px] tw:leading-snug tw:whitespace-pre-wrap tw:break-words tw:text-foreground">
          {comment.body}
        </p>
      )}
    </div>
  );
}

export interface CommentThreadCardProps {
  row: AnnotationRow;
  meId: number | undefined;
  role: Role;
  active: boolean;
  unread: boolean;
  autoFocusReply: boolean;
  onAutoFocused: () => void;
  onJump: (row: AnnotationRow) => void;
  onMarkRead: (row: AnnotationRow) => void;
  onReply: (row: AnnotationRow, body: string) => Promise<void>;
  onEditReply: (row: AnnotationRow, commentId: number, body: string) => Promise<void>;
  onDeleteReply: (row: AnnotationRow, commentId: number) => Promise<void>;
  onResolve: (row: AnnotationRow, resolved: boolean) => Promise<void>;
}

export function CommentThreadCard({
  row,
  meId,
  role,
  active,
  unread,
  autoFocusReply,
  onAutoFocused,
  onJump,
  onMarkRead,
  onReply,
  onEditReply,
  onDeleteReply,
  onResolve,
}: CommentThreadCardProps) {
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [resolving, setResolving] = useState(false);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  const canReply = canReplyComment(role);
  const resolved = !!row.resolved_at;
  const Icon = KIND_ICON[row.kind];
  const page = row.page_index + 1;
  const quote = isTextMarkup(row.kind) ? row.text.trim() : "";
  const rootComment = row.kind !== "freetext" ? row.comment.trim() : "";
  const freetextSnippet = row.kind === "freetext" ? row.comment.trim() : "";
  const replies = row.comments ?? [];

  useEffect(() => {
    if (!autoFocusReply) return;
    onAutoFocused();
    if (!canReply) return;
    const frame = window.requestAnimationFrame(() => {
      replyRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocusReply, canReply, onAutoFocused]);

  const submitReply = async () => {
    const clean = replyDraft.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      await onReply(row, clean);
      setReplyDraft("");
    } finally {
      setSending(false);
    }
  };

  const toggleResolve = async () => {
    if (resolving) return;
    setResolving(true);
    try {
      await onResolve(row, !resolved);
    } finally {
      setResolving(false);
    }
  };

  const handleJump = () => {
    if (unread) onMarkRead(row);
    onJump(row);
  };

  return (
    <article
      data-thread-id={row.client_id}
      data-annotation-id={row.client_id}
      data-resolved={resolved ? "true" : "false"}
      data-unread={unread ? "true" : "false"}
      aria-current={active ? "true" : undefined}
      onClick={() => {
        if (unread) onMarkRead(row);
      }}
      className={cn(
        "tw:flex tw:overflow-hidden tw:rounded-lg tw:border tw:bg-card tw:transition-colors",
        resolved ? "tw:border-border/70 tw:opacity-85" : "tw:border-border",
        unread && "tw:border-primary/45 tw:bg-primary/[0.03]",
        active && "tw:border-primary/65 tw:ring-1 tw:ring-primary/50",
      )}
    >
      {/* Left colour bar matching the anchored annotation */}
      <div aria-hidden className="tw:w-1 tw:shrink-0" style={{ background: row.color }} />

      <div className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:gap-2 tw:p-2.5">
        {/* Header: unread dot, anchor kind + page badge, resolved pill, resolve/reopen button */}
        <div className="tw:flex tw:items-center tw:gap-1.5">
          {unread && (
            <span
              data-testid="unread-dot"
              aria-label="Unread"
              title="Unread activity"
              className="tw:size-2 tw:shrink-0 tw:rounded-full tw:bg-primary"
            />
          )}
          <button
            type="button"
            className="pp-compact tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-1.5 tw:p-0 tw:text-left tw:text-xs tw:text-muted-foreground tw:hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation();
              handleJump();
            }}
          >
            <Icon className="tw:size-3.5 tw:shrink-0" aria-hidden />
            <span className="tw:truncate tw:font-medium tw:text-foreground">{KIND_LABEL[row.kind]}</span>
            <span className="tw:shrink-0 tw:rounded tw:bg-muted tw:px-1.5 tw:py-0.5 tw:text-[11px] tw:font-medium tw:tabular-nums tw:text-muted-foreground">
              p. {page}
            </span>
          </button>

          {resolved && (
            <span className="tw:inline-flex tw:shrink-0 tw:items-center tw:gap-1 tw:rounded-full tw:bg-muted tw:px-2 tw:py-0.5 tw:text-[10px] tw:font-medium tw:text-muted-foreground">
              <CheckCircle2 className="tw:size-3 tw:text-emerald-600 dark:tw:text-emerald-400" aria-hidden />
              Resolved
            </span>
          )}

          {canReply && (
            <Tip label={resolved ? "Reopen thread" : "Resolve thread"}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={resolving}
                aria-label={resolved ? "Reopen thread" : "Resolve thread"}
                className="pp-compact-icon tw:size-6 tw:shrink-0 tw:text-muted-foreground tw:hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleResolve();
                }}
              >
                {resolving ? (
                  <Loader2 className="tw:size-3.5 tw:animate-spin" />
                ) : resolved ? (
                  <RotateCcw className="tw:size-3.5" />
                ) : (
                  <CheckCircle2 className="tw:size-3.5" />
                )}
              </Button>
            </Tip>
          )}
        </div>

        {/* Anchored passage / area / drawing preview */}
        {(quote || row.kind === "area" || row.kind === "ink" || row.kind === "ink_highlight" || freetextSnippet) && (
          <button
            type="button"
            className="pp-compact tw:block tw:w-full tw:p-0 tw:text-left"
            onClick={(e) => {
              e.stopPropagation();
              handleJump();
            }}
          >
            {quote && (
              <p
                className="tw:border-l-2 tw:border-border tw:pl-2 tw:text-xs tw:leading-snug tw:text-muted-foreground tw:italic"
                style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
              >
                “{quote}”
              </p>
            )}
            {freetextSnippet && (
              <p
                className="tw:border-l-2 tw:border-border tw:pl-2 tw:text-xs tw:leading-snug tw:text-muted-foreground"
                style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
              >
                {freetextSnippet}
              </p>
            )}
            {row.kind === "area" && <AreaThumbnail row={row} />}
            {(row.kind === "ink" || row.kind === "ink_highlight") && <InkPreview row={row} />}
          </button>
        )}

        {/* Root comment written on the annotation itself */}
        {rootComment && (
          <div className="tw:space-y-1">
            <div className="tw:flex tw:items-center tw:gap-1.5">
              <Avatar user={row.user} />
              <span className="tw:min-w-0 tw:truncate tw:text-xs tw:font-medium tw:text-foreground">
                {authorName(row.user)}
              </span>
              <time
                dateTime={row.created_at}
                title={format(new Date(row.created_at), "PPpp")}
                className="tw:shrink-0 tw:text-[11px] tw:text-muted-foreground"
              >
                {formatDistanceToNow(new Date(row.created_at), { addSuffix: true })}
              </time>
            </div>
            <p className="tw:pl-6 tw:text-[13px] tw:leading-snug tw:whitespace-pre-wrap tw:break-words tw:text-foreground">
              {rootComment}
            </p>
          </div>
        )}

        {/* Replies */}
        {replies.length > 0 && (
          <div className="tw:space-y-2">
            {replies.map((c) => (
              <ReplyRow
                key={c.id}
                comment={c}
                meId={meId}
                role={role}
                onEdit={(cid, body) => onEditReply(row, cid, body)}
                onDelete={(cid) => onDeleteReply(row, cid)}
              />
            ))}
          </div>
        )}

        {/* Resolved attribution */}
        {resolved && row.resolved_by && row.resolved_at && (
          <p className="tw:text-[11px] tw:text-muted-foreground">
            Resolved by {authorName(row.resolved_by)} ·{" "}
            {formatDistanceToNow(new Date(row.resolved_at), { addSuffix: true })}
          </p>
        )}

        {/* Reply input (commenter+ and owner) */}
        {canReply && (
          <div
            className="tw:flex tw:items-end tw:gap-1.5 tw:border-t tw:border-border/70 tw:pt-2"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <textarea
              ref={replyRef}
              rows={1}
              value={replyDraft}
              maxLength={10000}
              disabled={sending}
              aria-label={`Reply on ${KIND_LABEL[row.kind]} on page ${page}`}
              placeholder={replies.length === 0 && !rootComment ? "Start a discussion…" : "Reply…"}
              className="tw:max-h-28 tw:min-h-8 tw:flex-1 tw:resize-none tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2.5 tw:py-1.5 tw:text-xs tw:leading-snug tw:outline-none tw:placeholder:text-muted-foreground tw:focus-visible:border-ring tw:focus-visible:ring-2 tw:focus-visible:ring-ring/25"
              onChange={(e) => setReplyDraft(e.target.value)}
              onFocus={() => {
                if (unread) onMarkRead(row);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitReply();
                }
              }}
            />
            <Button
              type="button"
              size="icon-sm"
              aria-label="Send reply"
              className="pp-compact-icon tw:size-8 tw:shrink-0 tw:rounded-full"
              disabled={sending || !replyDraft.trim()}
              onClick={() => void submitReply()}
            >
              {sending ? <Loader2 className="tw:size-3.5 tw:animate-spin" /> : <ArrowUp className="tw:size-3.5" />}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
