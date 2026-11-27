/**
 * One card in the Annotations log (specs/viewer.md Phase 4): left colour bar, kind and colour
 * meaning, quote or area thumbnail (or drawing preview), inline-editable comment and tags,
 * author, page number and relative time, plus multi-select checkbox and hover actions.
 */
import { useEffect, useState } from "react";
import { format, formatDistanceToNow } from "date-fns";
import {
  Check,
  CheckCircle2,
  Highlighter,
  LineSquiggle,
  MessageCircle,
  NotebookPen,
  Pencil,
  PenLine,
  Sparkles,
  SquareDashed,
  StickyNote,
  Strikethrough,
  Tag,
  Trash2,
  Type,
  Underline,
  type LucideIcon,
} from "lucide-react";

import { Button } from "../../../../components/ui/button";
import { Textarea } from "../../../../components/ui/textarea";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";
import { authorName, isTextMarkup, type AnnotationKind, type AnnotationRow } from "../../annotations/sync";
import { useColorMeanings } from "../../annotations/ColorMeanings";
import { TagEditor } from "../../annotations/TagEditor";
import { MAX_QUOTE_CHARS } from "../ai/citations";
import { startAnnotationDrag } from "../notes/quote";
import { AreaThumbnail, InkPreview } from "./AreaThumbnail";
import { KIND_LABEL } from "./model";

// eslint-disable-next-line react-refresh/only-export-components
export const KIND_ICON: Record<AnnotationKind, LucideIcon> = {
  highlight: Highlighter,
  underline: Underline,
  strikeout: Strikethrough,
  squiggly: LineSquiggle,
  ink_highlight: Highlighter,
  area: SquareDashed,
  note: StickyNote,
  freetext: Type,
  ink: PenLine,
};

const QUOTE_CLAMP_CHARS = 220;

export interface AnnotationCardProps {
  row: AnnotationRow;
  active: boolean;
  selected: boolean;
  selectMode: boolean;
  editable: boolean;
  deletable: boolean;
  onJump: (row: AnnotationRow) => void;
  onToggleSelect: (clientId: string, shiftKey: boolean) => void;
  onSaveComment: (row: AnnotationRow, comment: string) => Promise<void>;
  onSaveTags: (row: AnnotationRow, tags: string[]) => Promise<void>;
  onDelete: (row: AnnotationRow) => void;
  onTagClick: (tag: string) => void;
  onAskAI: (quote: string, quotePage?: number) => void;
  onAddToNotebook: (row: AnnotationRow) => void;
  onOpenComments: (row: AnnotationRow) => void;
  hasUnreadComments?: boolean;
}

export function AnnotationCard({
  row,
  active,
  selected,
  selectMode,
  editable,
  deletable,
  onJump,
  onToggleSelect,
  onSaveComment,
  onSaveTags,
  onDelete,
  onTagClick,
  onAskAI,
  onAddToNotebook,
  onOpenComments,
  hasUnreadComments = false,
}: AnnotationCardProps) {
  const { meaningOf } = useColorMeanings();
  const [editingComment, setEditingComment] = useState(false);
  const [draft, setDraft] = useState(row.comment);
  const [saving, setSaving] = useState(false);
  const [editingTags, setEditingTags] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Sync draft when the row updates externally (e.g. edited from the page popover or polling).
  useEffect(() => {
    if (!editingComment) setDraft(row.comment);
  }, [row.comment, editingComment]);

  const Icon = KIND_ICON[row.kind];
  const page = row.page_index + 1;
  const meaning = meaningOf(row.color);
  const quote = isTextMarkup(row.kind) ? row.text.trim() : "";
  const isFreetext = row.kind === "freetext";
  const comment = row.comment.trim();
  const updated = new Date(row.updated_at);
  const timeLabel = formatDistanceToNow(updated, { addSuffix: true });
  const exactTime = format(updated, "PPpp");
  const canSaveDraft = isFreetext ? draft.trim().length > 0 : true;

  const commitComment = async () => {
    if (!canSaveDraft) return;
    if (draft === row.comment) {
      setEditingComment(false);
      return;
    }
    setSaving(true);
    try {
      await onSaveComment(row, draft);
      setEditingComment(false);
    } finally {
      setSaving(false);
    }
  };

  const handleCardClick = () => {
    if (selectMode) {
      onToggleSelect(row.client_id, false);
      return;
    }
    onJump(row);
  };

  return (
    <article
      data-annotation-id={row.client_id}
      aria-current={active ? "true" : undefined}
      draggable={!editingComment && !editingTags}
      onDragStart={(e) => {
        if (editingComment || editingTags) {
          e.preventDefault();
          return;
        }
        startAnnotationDrag(e, row);
      }}
      className={cn(
        "tw:group tw:relative tw:flex tw:overflow-hidden tw:rounded-lg tw:border tw:border-border tw:bg-card tw:transition-colors",
        !editingComment && !editingTags && "tw:hover:border-foreground/20",
        active && "tw:border-primary/60 tw:bg-accent/35 tw:ring-1 tw:ring-primary/50",
        selected && "tw:border-primary/70 tw:bg-primary/5",
      )}
    >
      {/* Left colour bar */}
      <div
        aria-hidden
        className="tw:w-1 tw:shrink-0"
        style={{ background: row.color }}
        title={meaning ? `${KIND_LABEL[row.kind]} · ${meaning}` : KIND_LABEL[row.kind]}
      />

      <div className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:gap-1.5 tw:p-2.5">
        {/* Header: checkbox (in select mode), kind + meaning, page badge, quick actions */}
        <div className="tw:flex tw:items-center tw:gap-1.5">
          {(selectMode || selected) && (
            <button
              type="button"
              role="checkbox"
              aria-checked={selected}
              aria-label={`Select ${KIND_LABEL[row.kind]} on page ${page}`}
              className={cn(
                "pp-compact-icon tw:flex tw:size-4 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-[4px] tw:border tw:transition-colors",
                selected
                  ? "tw:border-primary tw:bg-primary tw:text-primary-foreground"
                  : "tw:border-input tw:bg-background",
              )}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(row.client_id, e.shiftKey);
              }}
            >
              {selected && <Check className="tw:size-3 tw:stroke-[2.5]" />}
            </button>
          )}

          <button
            type="button"
            className="pp-compact tw:flex tw:min-w-0 tw:flex-1 tw:items-center tw:gap-1.5 tw:p-0 tw:text-left tw:text-xs tw:text-muted-foreground"
            onClick={handleCardClick}
          >
            <Icon className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
            <span className="tw:truncate tw:font-medium tw:text-foreground">{KIND_LABEL[row.kind]}</span>
            {meaning && <span className="tw:truncate tw:text-muted-foreground">· {meaning}</span>}
            <span className="tw:ml-auto tw:shrink-0 tw:rounded tw:bg-muted tw:px-1.5 tw:py-0.5 tw:text-[11px] tw:font-medium tw:tabular-nums tw:text-muted-foreground">
              p. {page}
            </span>
          </button>

          <div
            className={cn(
              "tw:flex tw:shrink-0 tw:items-center tw:gap-0.5 tw:transition-opacity",
              editingComment || editingTags || active
                ? "tw:opacity-100"
                : "tw:opacity-100 tw:md:opacity-0 tw:md:group-hover:opacity-100 tw:md:group-focus-within:opacity-100",
            )}
          >
            <Tip label="Add to notebook">
              <Button
                variant="ghost"
                size="icon-sm"
                className="pp-compact-icon tw:size-6 tw:text-muted-foreground"
                aria-label="Add to notebook"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddToNotebook(row);
                }}
              >
                <NotebookPen className="tw:size-3.5" />
              </Button>
            </Tip>
            {quote && (
              <Tip label="Ask PaperPal">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pp-compact-icon tw:size-6 tw:text-muted-foreground"
                  aria-label="Ask PaperPal about this passage"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAskAI(quote.slice(0, MAX_QUOTE_CHARS), row.page_index + 1);
                  }}
                >
                  <Sparkles className="tw:size-3.5" />
                </Button>
              </Tip>
            )}
            {editable && (
              <Tip label={isFreetext ? "Edit text" : "Edit comment"}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pp-compact-icon tw:size-6 tw:text-muted-foreground"
                  aria-label={isFreetext ? "Edit text" : "Edit comment"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDraft(row.comment);
                    setEditingComment(true);
                  }}
                >
                  <Pencil className="tw:size-3.5" />
                </Button>
              </Tip>
            )}
            {editable && (
              <Tip label="Edit tags">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn("pp-compact-icon tw:size-6 tw:text-muted-foreground", editingTags && "tw:bg-accent tw:text-foreground")}
                  aria-label="Edit tags"
                  aria-pressed={editingTags}
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingTags((v) => !v);
                  }}
                >
                  <Tag className="tw:size-3.5" />
                </Button>
              </Tip>
            )}
            {deletable && (
              <Tip label="Delete">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pp-compact-icon tw:size-6 tw:text-muted-foreground tw:hover:text-destructive"
                  aria-label="Delete annotation"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(row);
                  }}
                >
                  <Trash2 className="tw:size-3.5" />
                </Button>
              </Tip>
            )}
          </div>
        </div>

        {/* Clickable body: quote, area thumbnail, or drawing preview */}
        <div
          className={cn("tw:flex tw:flex-col tw:gap-1.5", !editingComment && !editingTags && "tw:cursor-pointer")}
          onClick={() => {
            if (!editingComment && !editingTags) handleCardClick();
          }}
        >
          {quote && (
            <div className="tw:space-y-0.5">
              <p
                className="tw:border-l-2 tw:border-border tw:pl-2 tw:text-[13px] tw:leading-snug tw:text-foreground/90"
                style={
                  !expanded && quote.length > QUOTE_CLAMP_CHARS
                    ? { display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }
                    : undefined
                }
              >
                {quote}
              </p>
              {quote.length > QUOTE_CLAMP_CHARS && (
                <button
                  type="button"
                  className="pp-compact tw:pl-2 tw:text-[11px] tw:font-medium tw:text-primary tw:hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded((v) => !v);
                  }}
                >
                  {expanded ? "Show less" : "Show more"}
                </button>
              )}
            </div>
          )}

          {row.kind === "area" && <AreaThumbnail row={row} />}
          {(row.kind === "ink" || row.kind === "ink_highlight") && <InkPreview row={row} />}

          {/* Comment / Text box text (inline editable) */}
          {editingComment ? (
            <div
              className="tw:space-y-1.5"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <Textarea
                autoFocus
                value={draft}
                maxLength={10000}
                aria-label={isFreetext ? "Text box content" : "Comment"}
                placeholder={isFreetext ? "Enter text…" : row.kind === "note" ? "Write a note…" : "Add a comment…"}
                className="tw:max-h-40 tw:min-h-16 tw:resize-y tw:text-xs"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void commitComment();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setDraft(row.comment);
                    setEditingComment(false);
                  }
                }}
              />
              <div className="tw:flex tw:items-center tw:justify-end tw:gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  className="pp-compact tw:h-7 tw:px-2 tw:text-xs"
                  disabled={saving}
                  onClick={() => {
                    setDraft(row.comment);
                    setEditingComment(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
                  disabled={saving || !canSaveDraft}
                  onClick={() => void commitComment()}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : comment ? (
            <p className="tw:text-[13px] tw:leading-snug tw:whitespace-pre-wrap tw:break-words tw:text-foreground">
              {comment}
            </p>
          ) : editable && !isFreetext ? (
            <button
              type="button"
              className="pp-compact tw:w-fit tw:text-xs tw:text-muted-foreground/80 tw:hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                setDraft(row.comment);
                setEditingComment(true);
              }}
            >
              {row.kind === "note" ? "Add a note…" : "Add a comment…"}
            </button>
          ) : row.kind === "note" ? (
            <p className="tw:text-xs tw:italic tw:text-muted-foreground">Empty note</p>
          ) : null}
        </div>

        {/* Inline tags: TagEditor when editing, clickable filter chips otherwise */}
        {editingTags && editable ? (
          <div className="tw:space-y-1.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <TagEditor tags={row.tags} onChange={(tags) => onSaveTags(row, tags)} />
            <div className="tw:flex tw:justify-end">
              <Button
                size="sm"
                variant="ghost"
                className="pp-compact tw:h-6 tw:px-2 tw:text-xs"
                onClick={() => setEditingTags(false)}
              >
                Done
              </Button>
            </div>
          </div>
        ) : row.tags.length > 0 ? (
          <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-1" onClick={(e) => e.stopPropagation()}>
            {row.tags.map((t) => (
              <button
                key={t}
                type="button"
                title={`Filter by tag ${t}`}
                className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-muted tw:px-2 tw:text-[11px] tw:text-foreground/80 tw:hover:bg-accent tw:hover:text-foreground"
                onClick={() => onTagClick(t)}
              >
                <Tag className="tw:size-2.5 tw:text-muted-foreground" aria-hidden />
                {t}
              </button>
            ))}
          </div>
        ) : null}

        {/* Footer: author, time, reply count / discuss trigger */}
        <div className="tw:flex tw:items-center tw:gap-1.5 tw:text-[11px] tw:text-muted-foreground">
          <span className="tw:truncate">{authorName(row.user)}</span>
          <span aria-hidden>·</span>
          <time dateTime={row.updated_at} title={exactTime} className="tw:shrink-0">
            {timeLabel}
          </time>
          {row.resolved_at && (
            <span className="tw:inline-flex tw:shrink-0 tw:items-center tw:gap-0.5 tw:text-emerald-600 dark:tw:text-emerald-400" title="Thread resolved">
              <CheckCircle2 className="tw:size-3" aria-hidden />
            </span>
          )}
          <button
            type="button"
            className={cn(
              "pp-compact tw:ml-auto tw:inline-flex tw:h-5 tw:shrink-0 tw:items-center tw:gap-1 tw:rounded tw:px-1.5 tw:text-[11px] tw:text-muted-foreground tw:hover:bg-accent tw:hover:text-foreground",
              (row.comments?.length ?? 0) === 0 && !hasUnreadComments && "tw:opacity-100 tw:md:opacity-0 tw:md:group-hover:opacity-100 tw:md:group-focus-within:opacity-100",
            )}
            aria-label={
              (row.comments?.length ?? 0) > 0
                ? `Open comments (${row.comments.length})`
                : "Discuss in Comments"
            }
            onClick={(e) => {
              e.stopPropagation();
              onOpenComments(row);
            }}
          >
            {hasUnreadComments && <span aria-hidden className="tw:size-1.5 tw:rounded-full tw:bg-primary" />}
            <MessageCircle className="tw:size-3" aria-hidden />
            {(row.comments?.length ?? 0) > 0 ? <span className="tw:tabular-nums">{row.comments.length}</span> : <span>Reply</span>}
          </button>
        </div>
      </div>
    </article>
  );
}
