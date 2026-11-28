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
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground"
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
      className="group/reply space-y-1 border-t border-border/70 pt-2"
    >
      <div className="flex items-center gap-1.5">
        <Avatar user={comment.user} />
        <span className="min-w-0 truncate text-xs font-medium text-foreground">
          {authorName(comment.user)}
        </span>
        <time
          dateTime={comment.created_at}
          title={comment.edited_at ? `${exactTime} (edited)` : exactTime}
          className="shrink-0 text-[11px] text-muted-foreground"
        >
          {timeLabel}
        </time>
        {comment.edited_at && (
          <span className="shrink-0 text-[10px] text-muted-foreground/80">(edited)</span>
        )}
        {(editable || deletable) && !editing && (
          <div className="ml-auto flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover/reply:opacity-100 md:group-focus-within/reply:opacity-100">
            {editable && (
              <Tip label="Edit reply">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label="Edit reply"
                  className="size-6 text-muted-foreground"
                  onClick={() => {
                    setDraft(comment.body);
                    setEditing(true);
                  }}
                >
                  <Pencil className="size-3" />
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
                  className="size-6 text-muted-foreground hover:text-destructive"
                  onClick={() => void remove()}
                >
                  <Trash2 className="size-3" />
                </Button>
              </Tip>
            )}
          </div>
        )}
      </div>

      {editing ? (
        <div className="space-y-1.5 pl-6" onKeyDown={(e) => e.stopPropagation()}>
          <Textarea
            autoFocus
            value={draft}
            maxLength={10000}
            aria-label="Edit reply"
            className="max-h-40 min-h-14 resize-y text-xs"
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
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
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
              className="h-7 px-2.5 text-xs"
              disabled={busy || !draft.trim()}
              onClick={() => void saveEdit()}
            >
              Save
            </Button>
          </div>
        </div>
      ) : (
        <p className="pl-6 text-[13px] leading-snug whitespace-pre-wrap break-words text-foreground">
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
        "flex overflow-hidden rounded-lg border bg-card transition-colors",
        resolved ? "border-border/70 opacity-85" : "border-border",
        unread && "border-primary/45 bg-primary/[0.03]",
        active && "border-primary/65 ring-1 ring-primary/50",
      )}
    >
      {/* Left colour bar matching the anchored annotation */}
      <div aria-hidden className="w-1 shrink-0" style={{ background: row.color }} />

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-2.5">
        {/* Header: unread dot, anchor kind + page badge, resolved pill, resolve/reopen button */}
        <div className="flex items-center gap-1.5">
          {unread && (
            <span
              data-testid="unread-dot"
              aria-label="Unread"
              title="Unread activity"
              className="size-2 shrink-0 rounded-full bg-primary"
            />
          )}
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 p-0 text-left text-xs text-muted-foreground hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation();
              handleJump();
            }}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate font-medium text-foreground">{KIND_LABEL[row.kind]}</span>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              p. {page}
            </span>
          </button>

          {resolved && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              <CheckCircle2 className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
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
                className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleResolve();
                }}
              >
                {resolving ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : resolved ? (
                  <RotateCcw className="size-3.5" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}
              </Button>
            </Tip>
          )}
        </div>

        {/* Anchored passage / area / drawing preview */}
        {(quote || row.kind === "area" || row.kind === "ink" || row.kind === "ink_highlight" || freetextSnippet) && (
          <button
            type="button"
            className="block w-full p-0 text-left"
            onClick={(e) => {
              e.stopPropagation();
              handleJump();
            }}
          >
            {quote && (
              <p
                className="border-l-2 border-border pl-2 text-xs leading-snug text-muted-foreground italic"
                style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
              >
                “{quote}”
              </p>
            )}
            {freetextSnippet && (
              <p
                className="border-l-2 border-border pl-2 text-xs leading-snug text-muted-foreground"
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
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Avatar user={row.user} />
              <span className="min-w-0 truncate text-xs font-medium text-foreground">
                {authorName(row.user)}
              </span>
              <time
                dateTime={row.created_at}
                title={format(new Date(row.created_at), "PPpp")}
                className="shrink-0 text-[11px] text-muted-foreground"
              >
                {formatDistanceToNow(new Date(row.created_at), { addSuffix: true })}
              </time>
            </div>
            <p className="pl-6 text-[13px] leading-snug whitespace-pre-wrap break-words text-foreground">
              {rootComment}
            </p>
          </div>
        )}

        {/* Replies */}
        {replies.length > 0 && (
          <div className="space-y-2">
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
          <p className="text-[11px] text-muted-foreground">
            Resolved by {authorName(row.resolved_by)} ·{" "}
            {formatDistanceToNow(new Date(row.resolved_at), { addSuffix: true })}
          </p>
        )}

        {/* Reply input (commenter+ and owner) */}
        {canReply && (
          <div
            className="flex items-end gap-1.5 border-t border-border/70 pt-2"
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
              className="max-h-28 min-h-8 flex-1 resize-none rounded-md border border-input bg-background px-2.5 py-1.5 text-xs leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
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
              className="size-8 shrink-0 rounded-full"
              disabled={sending || !replyDraft.trim()}
              onClick={() => void submitReply()}
            >
              {sending ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUp className="size-3.5" />}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
