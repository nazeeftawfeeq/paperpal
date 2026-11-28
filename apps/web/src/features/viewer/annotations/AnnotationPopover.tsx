/**
 * The card next to a selected annotation: who made it and when, its style (a text markup's
 * kind, its colour and what that colour means, a text box's size), its comment, its tags,
 * Ask PaperPal about a quote, and delete. Others' annotations are read-only (delete stays for
 * the document owner). Moving and resizing are the engine's: drag the annotation or its handles
 * with the Select tool. Mounted in the Stage overlay through EmbedPDF's <AnnotationMenu>.
 */
import { useEffect, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { MessageCircle, NotebookPen, Pencil, Sparkles, Trash2 } from "lucide-react";
import { useAnnotation, useAnnotationState, type Annotation as EngineAnnotation } from "@embedpdf/react/annotation";

import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/textarea";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { handleRadioGroupKeyDown } from "../shell/a11y";
import { useViewer } from "../store";
import { MAX_QUOTE_CHARS } from "../panels/ai/citations";
import { startAnnotationDrag } from "../panels/notes/quote";
import { useAnnotationRows } from "./useAnnotationSync";
import { authorName, FREETEXT_DEFAULT_COLOR, isTextMarkup, kindOf, type AnnotationKind } from "./sync";
import { ANNOTATION_COLORS, FONT_SIZES, INK_COLORS } from "./palette";
import { MARKUP_STYLES, markupPatch, Swatches } from "./controls";
import { useColorMeanings } from "./ColorMeanings";
import { TagEditor, TagList } from "./TagEditor";

const KIND_LABEL: Record<AnnotationKind, string> = {
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "Strike-through",
  squiggly: "Squiggly underline",
  area: "Area",
  ink: "Drawing",
  ink_highlight: "Highlighter pen",
  note: "Comment pin",
  freetext: "Text box",
};

/** The colour an annotation shows: a text box's is its text's. */
function colorOf(a: EngineAnnotation): string {
  const fields = a as { color?: string | null; fontColor?: string | null };
  return ((a.subtype === "free-text" ? fields.fontColor ?? FREETEXT_DEFAULT_COLOR : fields.color) ?? "").toUpperCase();
}

export function AnnotationPopover() {
  const annotation = useAnnotation();
  const selected = useAnnotationState((s) => s.selected);
  const sync = useAnnotationRows();
  const { askAI, addToNotebook, focusCommentNm, clearFocusComment, openCommentThread } = useViewer();
  const { meaningOf, openEditor } = useColorMeanings();
  const a = selected.length === 1 ? selected[0] : null;
  const row = sync.rowFor(a);
  const editable = sync.canEdit(a);
  const deletable = sync.canDelete(a);
  const [draft, setDraft] = useState("");
  const commentRef = useRef<HTMLTextAreaElement>(null);

  const key = a ? `${a.ref.page.objectNumber}:${a.nm}` : "";
  useEffect(() => {
    setDraft(a?.contents ?? "");
    // Reset only when another annotation is selected, not on every engine update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Focus the comment box immediately when opened via "Highlight and comment", or on a fresh note/area.
  const shouldAutoFocusComment = !!(
    a &&
    editable &&
    a.subtype !== "free-text" &&
    ((focusCommentNm && a.nm === focusCommentNm) || ((a.subtype === "text" || a.subtype === "square") && !a.contents))
  );
  useEffect(() => {
    if (!shouldAutoFocusComment) return;
    if (focusCommentNm && a?.nm === focusCommentNm) clearFocusComment();
    const frame = window.requestAnimationFrame(() => {
      const el = commentRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key, shouldAutoFocusComment, focusCommentNm, a?.nm, clearFocusComment]);

  const kind = a ? kindOf(a) : null;
  if (!a || !kind) return null;
  const freetext = kind === "freetext";
  const colors = kind === "ink" || freetext ? INK_COLORS : ANNOTATION_COLORS;
  const current = colorOf(a);
  const meaning = colors === ANNOTATION_COLORS ? meaningOf(current) : null;
  const dirty = draft !== (a.contents ?? "");
  const quote = row && isTextMarkup(row.kind) ? row.text.trim() : "";
  const fontSize = (a as { fontSize?: number }).fontSize;

  const saveComment = async () => {
    if (dirty) await annotation.update(a.ref, { contents: draft });
  };

  return (
    <div
      role="dialog"
      aria-label={KIND_LABEL[kind]}
      className="pp-ui tw:w-80 tw:max-w-[calc(100vw-1rem)] tw:space-y-2.5 tw:rounded-xl tw:border tw:border-border tw:bg-popover tw:p-3 tw:text-popover-foreground tw:shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="tw:flex tw:items-center tw:justify-between tw:gap-2 tw:text-xs tw:text-muted-foreground">
        <span className="tw:min-w-0 tw:truncate">
          <span className="tw:font-medium tw:text-foreground">{KIND_LABEL[kind]}</span>
          {row && <> · {authorName(row.user)} · {formatDistanceToNow(new Date(row.updated_at), { addSuffix: true })}</>}
          {!row && a.author && <> · {a.author}</>}
        </span>
        <div className="tw:-my-1 tw:flex tw:shrink-0 tw:items-center">
          {row && (
            <Tip label={row.comments.length > 0 ? `View ${row.comments.length} ${row.comments.length === 1 ? "reply" : "replies"}` : "Discuss in Comments"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Open comment thread"
                className="tw:relative tw:text-muted-foreground"
                onClick={() => openCommentThread(row.client_id)}
              >
                <MessageCircle />
                {sync.unreadThreadIds.has(row.id) && (
                  <span aria-hidden className="tw:absolute tw:top-1 tw:right-1 tw:size-1.5 tw:rounded-full tw:bg-primary" />
                )}
              </Button>
            </Tip>
          )}
          {row && (
            <Tip label="Add to notebook (or drag into Notes)">
              <Button
                variant="ghost"
                size="icon-sm"
                draggable
                onDragStart={(e) => startAnnotationDrag(e, row)}
                aria-label="Add to notebook"
                className="tw:text-muted-foreground"
                onClick={() => addToNotebook(row)}
              >
                <NotebookPen />
              </Button>
            </Tip>
          )}
          {quote && (
            <Tip label="Ask PaperPal about this passage">
              <Button variant="ghost" size="icon-sm" aria-label="Ask PaperPal about this passage" className="tw:text-muted-foreground" onClick={() => askAI(quote.slice(0, MAX_QUOTE_CHARS), row ? row.page_index + 1 : undefined)}>
                <Sparkles />
              </Button>
            </Tip>
          )}
          {deletable && (
            <Tip label="Delete (Del)">
              <Button variant="ghost" size="icon-sm" aria-label="Delete annotation" className="tw:text-muted-foreground tw:hover:text-destructive" onClick={() => void sync.remove(a)}>
                <Trash2 />
              </Button>
            </Tip>
          )}
        </div>
      </div>

      {editable && isTextMarkup(kind) && (
        <div className="tw:flex tw:gap-0.5 tw:rounded-lg tw:bg-muted tw:p-0.5" role="radiogroup" aria-label="Style" onKeyDown={handleRadioGroupKeyDown}>
          {MARKUP_STYLES.map(({ kind: k, label, Icon }) => (
            <Tip key={k} label={label}>
              <button
                type="button"
                role="radio"
                aria-checked={kind === k}
                aria-label={label}
                className={cn(
                  "tw:flex tw:h-7 tw:flex-1 tw:items-center tw:justify-center tw:rounded-md tw:text-muted-foreground tw:hover:text-foreground tw:[&_svg]:size-4",
                  kind === k && "tw:bg-background tw:text-foreground tw:shadow-sm",
                )}
                onClick={() => kind !== k && void annotation.update(a.ref, markupPatch(k))}
              >
                <Icon />
              </button>
            </Tip>
          ))}
        </div>
      )}

      {editable ? (
        <div className="tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-x-2 tw:gap-y-1">
          <Swatches
            label={freetext ? "Text colour" : "Colour"}
            size="sm"
            colors={colors}
            value={current}
            onPick={(color) => void annotation.update(a.ref, freetext ? { fontColor: color } : { color })}
          />
          {meaning && (
            <button
              type="button"
              className="tw:flex tw:items-center tw:gap-1 tw:rounded-md tw:px-1.5 tw:py-0.5 tw:text-xs tw:text-muted-foreground tw:hover:bg-accent tw:hover:text-foreground"
              title="Rename the colour meanings"
              onClick={openEditor}
            >
              {meaning} <Pencil className="tw:size-3" />
            </button>
          )}
        </div>
      ) : (
        meaning && (
          <p className="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-muted-foreground">
            <span aria-hidden className="tw:size-2.5 tw:rounded-full" style={{ background: current }} /> {meaning}
          </p>
        )
      )}

      {editable && freetext && (
        <div className="tw:flex tw:items-center tw:gap-1" role="radiogroup" aria-label="Text size" onKeyDown={handleRadioGroupKeyDown}>
          {FONT_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={fontSize === size}
              aria-label={`${size} pt`}
              className={cn(
                "tw:flex tw:h-7 tw:min-w-9 tw:items-center tw:justify-center tw:rounded-md tw:px-1.5 tw:text-xs tw:tabular-nums tw:hover:bg-accent",
                fontSize === size && "tw:bg-accent tw:font-semibold tw:ring-1 tw:ring-ring",
              )}
              onClick={() => void annotation.update(a.ref, { fontSize: size })}
            >
              {size}
            </button>
          ))}
          <span className="tw:ml-auto tw:text-xs tw:text-muted-foreground">Double-click to edit</span>
        </div>
      )}

      {freetext ? null : editable ? (
        <div className="tw:space-y-2">
          <Textarea
            ref={commentRef}
            autoFocus={shouldAutoFocusComment}
            value={draft}
            maxLength={10000}
            aria-label="Comment"
            placeholder="Add a comment…"
            className="tw:max-h-48 tw:min-h-20 tw:resize-y"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void saveComment()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void saveComment();
              if (e.key === "Escape") {
                setDraft(a.contents ?? "");
                annotation.selection.clear();
              }
            }}
          />
          {dirty && (
            <div className="tw:flex tw:justify-end tw:gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDraft(a.contents ?? "")}>Cancel</Button>
              <Button size="sm" onClick={() => void saveComment()}>Save</Button>
            </div>
          )}
        </div>
      ) : a.contents ? (
        <p className="tw:max-h-48 tw:overflow-y-auto tw:text-sm tw:whitespace-pre-wrap">{a.contents}</p>
      ) : (
        <p className="tw:text-sm tw:text-muted-foreground">No comment.</p>
      )}

      {row && (editable ? <TagEditor tags={row.tags} onChange={(tags) => sync.setTags(a, tags)} /> : <TagList tags={row.tags} />)}
    </div>
  );
}
