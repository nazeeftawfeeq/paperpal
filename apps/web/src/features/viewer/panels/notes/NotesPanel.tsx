/**
 * The private per-document Notebook panel (specs/viewer.md Phase 5):
 * - Tiptap rich text (headings, bold/italic/underline/strike, lists, quotes, code, links);
 * - debounced autosave with saved/saving/error indicator, flushing on tab switch and page hide;
 * - custom `annotationQuote` blocks added from annotation cards/popovers or drag-and-drop,
 *   jumping back to the annotation's page and position when clicked;
 * - Export as Markdown (download `.md` or copy to clipboard).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { format } from "date-fns";
import { AlertCircle, Check, Copy, Download, Ellipsis, Loader2, Lock, NotebookPen } from "lucide-react";
import { toast } from "sonner";
import { useStage } from "@embedpdf/react/stage";

import { Button } from "../../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../../components/ui/dropdown-menu";
import { Tip } from "../../../../components/ui/tooltip";
import { getDocumentNote, saveDocumentNote, saveDocumentNoteOnExit } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { beginOptimisticDocPatch, patchCachedLibraryDocument } from "../../../library/libraryCache";
import { useAnnotationRows } from "../../annotations/useAnnotationSync";
import { stageScrollBehavior } from "../../shell/a11y";
import { OVERLAY_QUERY } from "../../shell/layout";
import { useViewer } from "../../store";
import { emitGuideEvent, useOptionalGuide } from "../../../guide/GuideContext";
import { useJumpToAnnotation } from "../annotations/useJumpToAnnotation";
import { useShowSource } from "../ai/useShowSource";
import { PanelActions } from "../shared";
import { AnnotationQuote } from "./AnnotationQuoteNode";
import { countWords, isNoteEmpty, noteFilename, tiptapToMarkdown } from "./markdown";
import { NotesToolbar } from "./NotesToolbar";
import {
  ANNOTATION_DRAG_MIME,
  annotationQuoteNodeJSON,
  hasDraggedAnnotation,
  parseDragAnnotation,
  type AnnotationQuoteAttrs,
} from "./quote";

const AUTOSAVE_MS = 800;
const FLASH_PAD = 6;
const SAFE_LINK_RE = /^(https?:|mailto:)/i;
const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

type SaveStatus = "idle" | "saving" | "saved" | "error";

function extractError(err: unknown): string {
  const data = (err as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
  return data?.detail || data?.error || "Couldn't save your notes.";
}

function downloadMarkdown(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

export function NotesPanel() {
  const { doc, me, setFlash, setPanelOpen, pendingNoteNodes, clearNoteInserts } = useViewer();
  const guide = useOptionalGuide();
  const sync = useAnnotationRows();
  const stage = useStage();
  const jumpToAnnotation = useJumpToAnnotation();
  const showSource = useShowSource();
  const title = doc.extracted_title || doc.title;

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const guideUpdateRuntime = guide?.updateRuntime;
  useEffect(() => {
    if (!guideUpdateRuntime) return;
    guideUpdateRuntime({ viewerNotesLoaded: loaded });
    return () => guideUpdateRuntime({ viewerNotesLoaded: false });
  }, [guideUpdateRuntime, loaded]);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const hydratingRef = useRef(true);
  const dirtyRef = useRef(false);
  const latestDocRef = useRef<JSONContent | null>(null);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const needsResaveRef = useRef(false);
  const mountedRef = useRef(true);
  const consumedBatchRef = useRef<readonly JSONContent[] | null>(null);
  const autoFocusedRef = useRef(false);
  const rowsRef = useRef(sync.rows);
  rowsRef.current = sync.rows;
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  // Jump from a quote card (annotation or saved AI citation) back to the PDF page and passage.
  const handleJump = useCallback(
    (attrs: AnnotationQuoteAttrs) => {
      emitGuideEvent("quote-jumped", { page: attrs.pageIndex + 1 });
      const existing = attrs.annotationId
        ? rowsRef.current.find((r) => r.client_id === attrs.annotationId)
        : undefined;
      if (existing) {
        jumpToAnnotation(existing);
        return;
      }
      if (attrs.pageIndex < 0 || attrs.pageIndex >= stage.getPageCount()) return;
      if (attrs.rect && (attrs.rect.width > 0 || attrs.rect.height > 0)) {
        const rect = {
          x: Math.max(0, attrs.rect.x - FLASH_PAD),
          y: Math.max(0, attrs.rect.y - FLASH_PAD),
          width: attrs.rect.width + FLASH_PAD * 2,
          height: attrs.rect.height + FLASH_PAD * 2,
        };
        stage.reveal(attrs.pageIndex, {
          rect,
          align: { x: "center", y: "center" },
          zoom: "keep",
          behavior: stageScrollBehavior(),
        });
        setFlash({ pageIndex: attrs.pageIndex, rect });
      } else if (attrs.quote?.trim()) {
        // Saved AI citation (no stored rect): search the page for the excerpt and flash the passage.
        void showSource({ index: 1, page: attrs.pageIndex + 1, text: attrs.quote });
        return;
      } else {
        stage.goToPage(attrs.pageIndex, { arrivalAlign: { y: "start" } });
        setFlash({ pageIndex: attrs.pageIndex });
      }
      if (window.matchMedia(OVERLAY_QUERY).matches) setPanelOpen(false);
    },
    [jumpToAnnotation, stage, setFlash, setPanelOpen, showSource],
  );

  const jumpRef = useRef(handleJump);
  jumpRef.current = handleJump;

  const flushSave = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current || !latestDocRef.current) return;
    if (savingRef.current) {
      needsResaveRef.current = true;
      return;
    }

    savingRef.current = true;
    const payload = latestDocRef.current;
    dirtyRef.current = false;
    if (mountedRef.current) {
      setStatus("saving");
      setErrorMsg(null);
    }

    const overlay = beginOptimisticDocPatch(me.id, doc.id, {
      has_note: !isNoteEmpty(payload),
    });

    try {
      const saved = await saveDocumentNote(doc.id, payload);
      overlay.settle();
      if (mountedRef.current) {
        setSavedAt(new Date(saved.updated_at));
        if (!dirtyRef.current && !needsResaveRef.current) {
          setStatus("saved");
        }
      }
    } catch (err) {
      overlay.rollback();
      dirtyRef.current = true;
      const msg = extractError(err);
      if (mountedRef.current) {
        setStatus("error");
        setErrorMsg(msg);
        toast.error(msg);
      }
    } finally {
      savingRef.current = false;
      if (needsResaveRef.current) {
        needsResaveRef.current = false;
        if (dirtyRef.current) void flushSave();
      }
    }
  }, [doc.id, me.id]);

  const scheduleSave = useCallback(
    (json: JSONContent) => {
      latestDocRef.current = json;
      dirtyRef.current = true;
      setStatus("saving");
      setErrorMsg(null);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flushSave();
      }, AUTOSAVE_MS);
    },
    [flushSave],
  );

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        dropcursor: { color: "var(--primary)", width: 2 },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          protocols: ["http", "https", "mailto"],
          HTMLAttributes: {
            rel: "noopener noreferrer",
            target: "_blank",
          },
        },
      }),
      Placeholder.configure({
        placeholder: "Write notes on this paper… Type # for headings, > for quotes, or add highlights from Annotations.",
      }),
      AnnotationQuote.configure({
        onJump: (attrs) => jumpRef.current(attrs),
      }),
    ],
    [],
  );

  const editor = useEditor({
    extensions,
    content: EMPTY_DOC,
    editorProps: {
      attributes: {
        class: "pp-notes min-h-full outline-none",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Document notebook",
      },
      handleClick(_view, _pos, event) {
        const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]");
        if (!anchor) return false;
        const href = anchor.getAttribute("href") ?? "";
        if (SAFE_LINK_RE.test(href)) {
          window.open(href, "_blank", "noopener,noreferrer");
          return true;
        }
        return false;
      },
      handleDrop(view, event) {
        const raw = event.dataTransfer?.getData(ANNOTATION_DRAG_MIME);
        if (!raw) return false;
        const attrs = parseDragAnnotation(raw);
        if (!attrs) return false;
        event.preventDefault();
        setDragOver(false);

        const nodeType = view.state.schema.nodes.annotationQuote;
        if (!nodeType) return false;
        const node = nodeType.create(attrs);
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        let insertPos = view.state.doc.content.size;
        if (coords) {
          const $pos = view.state.doc.resolve(coords.pos);
          // Insert at a top-level block boundary so we don't try to place a block node inside text.
          insertPos = $pos.depth > 0 ? $pos.after(1) : coords.pos;
        }
        const tr = view.state.tr.insert(insertPos, node);
        view.dispatch(tr.scrollIntoView());
        view.focus();
        return true;
      },
    },
    onUpdate({ editor: ed }) {
      if (hydratingRef.current) return;
      emitGuideEvent("note-edited");
      scheduleSave(ed.getJSON());
    },
  });

  // Load the saved notebook on mount / document change.
  useEffect(() => {
    mountedRef.current = true;
    let alive = true;
    setLoaded(false);
    setLoadError(false);
    setStatus("idle");
    setSavedAt(null);
    setErrorMsg(null);
    hydratingRef.current = true;
    autoFocusedRef.current = false;
    dirtyRef.current = false;
    latestDocRef.current = null;

    getDocumentNote(doc.id)
      .then((note) => {
        if (!alive) return;
        const content = (note?.content as JSONContent | undefined) ?? EMPTY_DOC;
        if (editor && !editor.isDestroyed) {
          editor.commands.setContent(content, { emitUpdate: false });
        }
        latestDocRef.current = content;
        if (note?.updated_at) {
          setSavedAt(new Date(note.updated_at));
          setStatus("saved");
        }
        hydratingRef.current = false;
        setLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        hydratingRef.current = false;
        setLoadError(true);
        setLoaded(true);
      });

    return () => {
      alive = false;
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Switching to another right-panel tab unmounts NotesPanel: flush any unsaved edit immediately.
      if (dirtyRef.current && latestDocRef.current) {
        const snapshot = latestDocRef.current;
        dirtyRef.current = false;
        const overlay = beginOptimisticDocPatch(me.id, doc.id, {
          has_note: !isNoteEmpty(snapshot),
        });
        void saveDocumentNote(doc.id, snapshot)
          .then(() => {
            overlay.settle();
          })
          .catch(() => {
            overlay.rollback();
          });
      }
    };
  }, [doc.id, editor, me.id]);

  // Flush dirty edits when the browser tab hides or closes.
  useEffect(() => {
    const flushOnExit = () => {
      if (!dirtyRef.current || !latestDocRef.current) return;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const snapshot = latestDocRef.current;
      dirtyRef.current = false;
      patchCachedLibraryDocument(me.id, doc.id, { has_note: !isNoteEmpty(snapshot) });
      saveDocumentNoteOnExit(doc.id, snapshot);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushOnExit();
    };
    window.addEventListener("pagehide", flushOnExit);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushOnExit);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [doc.id, me.id]);

  // Place the cursor in the notebook as soon as it opens and finishes loading.
  useEffect(() => {
    if (!loaded || loadError || !editor || editor.isDestroyed || autoFocusedRef.current) return;
    if (pendingNoteNodes.length > 0) return;
    autoFocusedRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.commands.focus("end");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loaded, loadError, editor, pendingNoteNodes.length]);

  // Consume queued notebook inserts (annotation quotes or saved AI answers) once loaded.
  useEffect(() => {
    if (!loaded || loadError || !editor || editor.isDestroyed || pendingNoteNodes.length === 0) return;
    if (consumedBatchRef.current === pendingNoteNodes) return;
    consumedBatchRef.current = pendingNoteNodes;

    const nodes = [...pendingNoteNodes];
    clearNoteInserts();

    const empty = isNoteEmpty(editor.getJSON());
    if (empty) {
      editor.chain().focus("end").setContent({ type: "doc", content: [...nodes, { type: "paragraph" }] }).run();
    } else {
      const end = editor.state.doc.content.size;
      editor
        .chain()
        .focus("end")
        .insertContentAt(end, [...nodes, { type: "paragraph" }])
        .run();
    }
    window.requestAnimationFrame(() => {
      if (scrollAreaRef.current) {
        scrollAreaRef.current.scrollTop = scrollAreaRef.current.scrollHeight;
      }
    });
  }, [loaded, loadError, editor, pendingNoteNodes, clearNoteInserts]);

  const editorMetrics = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed || ed.isDestroyed || !ed.schema) return { empty: true, words: 0 };
      const json = ed.getJSON();
      return {
        empty: isNoteEmpty(json),
        words: countWords(ed.getText()),
      };
    },
  });

  const handleDownloadMarkdown = () => {
    const md = tiptapToMarkdown(editor.getJSON(), { title });
    if (!md) return;
    downloadMarkdown(noteFilename(title), md);
    toast.success("Downloaded notebook as Markdown");
  };

  const handleCopyMarkdown = async () => {
    const md = tiptapToMarkdown(editor.getJSON(), { title });
    if (!md) return;
    const ok = await copyText(md);
    if (ok) toast.success("Copied notebook as Markdown");
    else toast.error("Couldn't copy to the clipboard");
  };

  const handleContainerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedAnnotation(e.dataTransfer)) return;
    // ProseMirror's handleDrop handles drops inside .ProseMirror (with exact cursor placement)
    // and marks defaultPrevented. If dropped on padding below the editor, append to the end.
    setDragOver(false);
    if (e.defaultPrevented) return;
    const attrs = parseDragAnnotation(e.dataTransfer.getData(ANNOTATION_DRAG_MIME));
    if (!attrs || !loaded || editor.isDestroyed) return;
    e.preventDefault();
    const end = editor.state.doc.content.size;
    editor
      .chain()
      .focus("end")
      .insertContentAt(end, [annotationQuoteNodeJSON(attrs), { type: "paragraph" }])
      .run();
  };

  return (
    <div
      data-guide="panel-notes"
      className={cn(
        "relative flex min-h-0 flex-1 flex-col transition-colors",
        dragOver && "bg-primary/5",
      )}
      onDragOver={(e) => {
        if (!hasDraggedAnnotation(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleContainerDrop}
    >
      <PanelActions>
        <Tip label="Export as Markdown">
          <Button
            variant="ghost"
            size="icon-sm"
            className="pp-sheet-btn"
            aria-label="Export notebook as Markdown"
            disabled={!loaded || editorMetrics.empty}
            onClick={handleDownloadMarkdown}
          >
            <Download />
          </Button>
        </Tip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="pp-sheet-btn" aria-label="Notebook options">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem disabled={!loaded || editorMetrics.empty} onSelect={handleDownloadMarkdown}>
              <Download /> Download as Markdown
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!loaded || editorMetrics.empty} onSelect={() => void handleCopyMarkdown()}>
              <Copy /> Copy as Markdown
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PanelActions>

      {!loaded ? (
        <div className="space-y-3 p-4" aria-busy aria-label="Loading notebook">
          <div className="pp-shimmer h-4 w-1/2 rounded" />
          <div className="pp-shimmer h-3 w-full rounded" />
          <div className="pp-shimmer h-3 w-5/6 rounded" />
          <div className="pp-shimmer h-3 w-2/3 rounded" />
        </div>
      ) : loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <AlertCircle className="size-6 text-destructive" />
          <p className="text-sm font-medium">Couldn't load your notes</p>
          <p className="text-xs text-muted-foreground">Check your connection and try again.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setLoadError(false);
              setLoaded(false);
              hydratingRef.current = true;
              getDocumentNote(doc.id)
                .then((note) => {
                  const content = (note?.content as JSONContent | undefined) ?? EMPTY_DOC;
                  editor.commands.setContent(content, { emitUpdate: false });
                  latestDocRef.current = content;
                  if (note?.updated_at) {
                    setSavedAt(new Date(note.updated_at));
                    setStatus("saved");
                  }
                  hydratingRef.current = false;
                  setLoaded(true);
                })
                .catch(() => {
                  hydratingRef.current = false;
                  setLoadError(true);
                  setLoaded(true);
                });
            }}
          >
            Retry
          </Button>
        </div>
      ) : (
        <>
          <NotesToolbar editor={editor} />

          <div
            ref={scrollAreaRef}
            className="min-h-0 flex-1 cursor-text overflow-y-auto px-3.5 py-3"
            onClick={(e) => {
              if (e.target === e.currentTarget) editor.commands.focus("end");
            }}
          >
            <EditorContent editor={editor} className="flex min-h-full flex-col" />
          </div>

          {dragOver && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-2 z-20 flex items-end justify-center rounded-lg border-2 border-dashed border-primary/60 bg-primary/5 pb-4"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground shadow-sm">
                <NotebookPen className="size-3.5" /> Drop to add quote to notebook
              </span>
            </div>
          )}

          {/* Footer: privacy reminder, word count and autosave status */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 truncate">
              <Lock className="size-3 shrink-0" aria-hidden />
              <span>Private to you</span>
              {editorMetrics.words > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span className="tabular-nums">
                    {editorMetrics.words} {editorMetrics.words === 1 ? "word" : "words"}
                  </span>
                </>
              )}
            </span>

            <span className="flex shrink-0 items-center gap-1.5" data-testid="note-save-status" aria-live="polite">
              {status === "saving" && (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  <span>Saving…</span>
                </>
              )}
              {status === "saved" && (
                <span
                  className="inline-flex items-center gap-1"
                  title={savedAt ? `Saved at ${format(savedAt, "PPpp")}` : "Saved"}
                >
                  <Check className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  <span>Saved</span>
                </span>
              )}
              {status === "error" && (
                <span className="inline-flex items-center gap-1 text-destructive" title={errorMsg ?? undefined}>
                  <AlertCircle className="size-3" aria-hidden />
                  <span>Save failed</span>
                  <button
                    type="button"
                    className="underline hover:opacity-80"
                    onClick={() => void flushSave()}
                  >
                    Retry
                  </button>
                </span>
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
