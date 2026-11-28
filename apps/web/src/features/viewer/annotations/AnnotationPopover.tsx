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
      className="w-80 max-w-[calc(100vw-1rem)] space-y-2.5 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          <span className="font-medium text-foreground">{KIND_LABEL[kind]}</span>
          {row && <> · {authorName(row.user)} · {formatDistanceToNow(new Date(row.updated_at), { addSuffix: true })}</>}
          {!row && a.author && <> · {a.author}</>}
        </span>
        <div className="-my-1 flex shrink-0 items-center">
          {row && (
            <Tip label={row.comments.length > 0 ? `View ${row.comments.length} ${row.comments.length === 1 ? "reply" : "replies"}` : "Discuss in Comments"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Open comment thread"
                className="relative text-muted-foreground"
                onClick={() => openCommentThread(row.client_id)}
              >
                <MessageCircle />
                {sync.unreadThreadIds.has(row.id) && (
                  <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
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
                className="text-muted-foreground"
                onClick={() => addToNotebook(row)}
              >
                <NotebookPen />
              </Button>
            </Tip>
          )}
          {quote && (
            <Tip label="Ask PaperPal about this passage">
              <Button variant="ghost" size="icon-sm" aria-label="Ask PaperPal about this passage" className="text-muted-foreground" onClick={() => askAI(quote.slice(0, MAX_QUOTE_CHARS), row ? row.page_index + 1 : undefined)}>
                <Sparkles />
              </Button>
            </Tip>
          )}
          {deletable && (
            <Tip label="Delete (Del)">
              <Button variant="ghost" size="icon-sm" aria-label="Delete annotation" className="text-muted-foreground hover:text-destructive" onClick={() => void sync.remove(a)}>
                <Trash2 />
              </Button>
            </Tip>
          )}
        </div>
      </div>

      {editable && isTextMarkup(kind) && (
        <div className="flex gap-0.5 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="Style" onKeyDown={handleRadioGroupKeyDown}>
          {MARKUP_STYLES.map(({ kind: k, label, Icon }) => (
            <Tip key={k} label={label}>
              <button
                type="button"
                role="radio"
                aria-checked={kind === k}
                aria-label={label}
                className={cn(
                  "flex h-7 flex-1 items-center justify-center rounded-md text-muted-foreground hover:text-foreground [&_svg]:size-4",
                  kind === k && "bg-background text-foreground shadow-sm",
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
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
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
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Rename the colour meanings"
              onClick={openEditor}
            >
              {meaning} <Pencil className="size-3" />
            </button>
          )}
        </div>
      ) : (
        meaning && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: current }} /> {meaning}
          </p>
        )
      )}

      {editable && freetext && (
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Text size" onKeyDown={handleRadioGroupKeyDown}>
          {FONT_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={fontSize === size}
              aria-label={`${size} pt`}
              className={cn(
                "flex h-7 min-w-9 items-center justify-center rounded-md px-1.5 text-xs tabular-nums hover:bg-accent",
                fontSize === size && "bg-accent font-semibold ring-1 ring-ring",
              )}
              onClick={() => void annotation.update(a.ref, { fontSize: size })}
            >
              {size}
            </button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">Double-click to edit</span>
        </div>
      )}

      {freetext ? null : editable ? (
        <div className="space-y-2">
          <Textarea
            ref={commentRef}
            autoFocus={shouldAutoFocusComment}
            value={draft}
            maxLength={10000}
            aria-label="Comment"
            placeholder="Add a comment…"
            className="max-h-48 min-h-20 resize-y"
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
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDraft(a.contents ?? "")}>Cancel</Button>
              <Button size="sm" onClick={() => void saveComment()}>Save</Button>
            </div>
          )}
        </div>
      ) : a.contents ? (
        <p className="max-h-48 overflow-y-auto text-sm whitespace-pre-wrap">{a.contents}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No comment.</p>
      )}

      {row && (editable ? <TagEditor tags={row.tags} onChange={(tags) => sync.setTags(a, tags)} /> : <TagList tags={row.tags} />)}
    </div>
  );
}
