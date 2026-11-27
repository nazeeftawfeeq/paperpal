/**
 * The card next to a selected annotation: who made it and when, its colour, its comment
 * and delete. Others' annotations are read-only (delete stays for the document owner).
 * Mounted in the Stage overlay through EmbedPDF's <AnnotationMenu>.
 */
import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Trash2 } from "lucide-react";
import { useAnnotation, useAnnotationState } from "@embedpdf/react/annotation";

import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/utils";
import { useAnnotationRows } from "./useAnnotationSync";
import { authorName, kindOf } from "./sync";
import { ANNOTATION_COLORS, INK_COLORS } from "./palette";

const KIND_LABEL: Record<string, string> = { highlight: "Highlight", ink: "Drawing", ink_highlight: "Highlighter pen", note: "Note" };

export function AnnotationPopover() {
  const annotation = useAnnotation();
  const selected = useAnnotationState((s) => s.selected);
  const sync = useAnnotationRows();
  const a = selected.length === 1 ? selected[0] : null;
  const row = sync.rowFor(a);
  const editable = sync.canEdit(a);
  const deletable = sync.canDelete(a);
  const [draft, setDraft] = useState("");

  const key = a ? `${a.ref.page.objectNumber}:${a.nm}` : "";
  useEffect(() => {
    setDraft(a?.contents ?? "");
    // Reset only when another annotation is selected, not on every engine update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const kind = a ? kindOf(a) : null;
  if (!a || !kind || !KIND_LABEL[kind]) return null;
  const colors = kind === "ink" ? INK_COLORS : ANNOTATION_COLORS;
  const current = ((a as { color?: string | null }).color ?? "").toUpperCase();
  const dirty = draft !== (a.contents ?? "");

  const saveComment = async () => {
    if (dirty) await annotation.update(a.ref, { contents: draft });
  };

  return (
    <div
      className="pp-ui tw:w-72 tw:rounded-xl tw:border tw:border-border tw:bg-popover tw:p-3 tw:text-popover-foreground tw:shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="tw:mb-2 tw:flex tw:items-center tw:justify-between tw:gap-2 tw:text-xs tw:text-muted-foreground">
        <span className="tw:truncate">
          <span className="tw:font-medium tw:text-foreground">{KIND_LABEL[kind]}</span>
          {row && <> · {authorName(row.user)} · {formatDistanceToNow(new Date(row.updated_at), { addSuffix: true })}</>}
          {!row && a.author && <> · {a.author}</>}
        </span>
        {deletable && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete annotation"
            className="tw:-my-1 tw:text-muted-foreground tw:hover:text-destructive"
            onClick={() => void sync.remove(a)}
          >
            <Trash2 />
          </Button>
        )}
      </div>

      {editable && (
        <div className="tw:mb-2 tw:flex tw:gap-1.5" role="radiogroup" aria-label="Colour">
          {colors.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={current === c.value}
              aria-label={c.name}
              title={c.name}
              className={cn(
                "tw:size-6 tw:rounded-full tw:ring-1 tw:ring-black/10 tw:transition-transform tw:hover:scale-110",
                current === c.value && "tw:ring-2 tw:ring-ring tw:ring-offset-2 tw:ring-offset-popover",
              )}
              style={{ background: c.value }}
              onClick={() => void annotation.update(a.ref, { color: c.value })}
            />
          ))}
        </div>
      )}

      {editable ? (
        <div className="tw:space-y-2">
          <Textarea
            autoFocus={a.subtype === "text" && !a.contents}
            value={draft}
            maxLength={10000}
            placeholder={a.subtype === "text" ? "Write a note…" : "Add a comment…"}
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
    </div>
  );
}
