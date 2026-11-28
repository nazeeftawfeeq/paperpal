/**
 * The Annotations log panel (specs/viewer.md Phase 4):
 * - one card per annotation (colour bar, quote or area thumbnail, comment, tags, author, page, time);
 * - filters by type, colour/meaning, tag, author and page range, plus text search, sort (page order
 *   or newest) and counts;
 * - two-way sync with the PDF pages (click a card → scroll and flash; select on the page → its card
 *   scrolls into view; `[` / `]` jump between annotations);
 * - inline comment and tag editing, and multi-select bulk delete, recolour, tag and copy as Markdown;
 * - an empty state that teaches the annotation tools.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  Highlighter,
  LayoutList,
  MessageSquarePlus,
  NotebookPen,
  Palette,
  PenLine,
  Search,
  SlidersHorizontal,
  SquareDashed,
  Tag,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAnnotationState } from "@embedpdf/react/annotation";
import { useInteraction } from "@embedpdf/react/interaction";
import { useStage, useStageState } from "@embedpdf/react/stage";

import { Button } from "../../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../../components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../components/ui/popover";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";
import { authorName, canAnnotate, type AnnotationRow } from "../../annotations/sync";
import { useAnnotationRows } from "../../annotations/useAnnotationSync";
import { useColorMeanings } from "../../annotations/ColorMeanings";
import { ANNOTATION_COLORS, INK_COLORS } from "../../annotations/palette";
import { rememberTagNames, useKnownTags } from "../../annotations/TagEditor";
import { domScrollBehavior } from "../../shell/a11y";
import { OVERLAY_QUERY } from "../../shell/layout";
import { useViewer } from "../../store";
import { ConfirmDialog, PanelActions, PanelErrorState } from "../shared";
import { AnnotationCard, KIND_ICON } from "./AnnotationCard";
import {
  KIND_LABEL,
  KIND_ORDER,
  activeFilterCount,
  addTagsToList,
  countFacets,
  filterAnnotations,
  formatAnnotationsMarkdown,
  hasAnyFilter,
  removeTagsFromList,
  stepAnnotation,
  toggleItem,
  type AnnotationSort,
} from "./model";
import { useJumpToAnnotation } from "./useJumpToAnnotation";

function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

/** Empty state that teaches the annotation tools (for annotators) or explains view-only access. */
function EmptyAnnotations({ editable, onPickTool }: { editable: boolean; onPickTool: (toolId: string) => void }) {
  const tools = [
    {
      id: "highlight",
      icon: Highlighter,
      key: "H",
      title: "Highlight & mark up",
      desc: "Select text to highlight, underline, strike through or squiggle.",
    },
    {
      id: "square",
      icon: SquareDashed,
      key: "A",
      title: "Area",
      desc: "Drag a box around figures, tables or scanned pages.",
    },
    {
      id: "note",
      icon: MessageSquarePlus,
      key: "N",
      title: "Comment pin",
      desc: "Pin a comment or discussion anywhere on a page.",
    },
    {
      id: "free-text",
      icon: Type,
      key: "T",
      title: "Text box",
      desc: "Click to type directly onto the page.",
    },
    {
      id: "ink",
      icon: PenLine,
      key: "D",
      title: "Draw",
      desc: "Sketch or circle freehand with the pen.",
    },
  ];

  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:items-center tw:justify-center tw:gap-4 tw:overflow-y-auto tw:px-5 tw:py-8">
      <div className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:text-center">
        <div className="tw:flex tw:size-12 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-muted-foreground">
          <LayoutList className="tw:size-6" />
        </div>
        <p className="tw:text-sm tw:font-semibold">No annotations yet</p>
        <p className="tw:max-w-xs tw:text-xs tw:text-muted-foreground">
          {editable
            ? "Every highlight, note, area and drawing you make appears here so you can filter, search and edit them in one place."
            : "Highlights, notes and markups added by the owner or commenters will appear here."}
        </p>
      </div>

      {editable && (
        <ul className="tw:w-full tw:max-w-xs tw:space-y-1.5" aria-label="Annotation tools">
          {tools.map(({ id, icon: Icon, key, title, desc }) => (
            <li key={id}>
              <button
                type="button"
                className="tw:flex tw:w-full tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:border-border tw:bg-card tw:p-2.5 tw:text-left tw:transition-colors tw:hover:border-primary/40 tw:hover:bg-accent/50"
                onClick={() => onPickTool(id)}
              >
                <span className="tw:mt-0.5 tw:flex tw:size-7 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-md tw:bg-muted tw:text-foreground">
                  <Icon className="tw:size-4" />
                </span>
                <span className="tw:min-w-0 tw:flex-1">
                  <span className="tw:flex tw:items-center tw:justify-between tw:gap-2">
                    <span className="tw:text-xs tw:font-medium tw:text-foreground">{title}</span>
                    <kbd className="tw:hidden tw:h-5 tw:min-w-5 tw:items-center tw:justify-center tw:rounded tw:border tw:border-border tw:bg-muted tw:px-1 tw:font-sans tw:text-[10px] tw:font-medium tw:text-muted-foreground tw:md:inline-flex">
                      {key}
                    </kbd>
                  </span>
                  <span className="tw:mt-0.5 tw:block tw:text-[11px] tw:leading-snug tw:text-muted-foreground">{desc}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Popover for bulk-tagging selected annotations (add or remove a tag across editable rows). */
function BulkTagPopover({
  selectedRows,
  onAddTag,
  onRemoveTag,
  disabled,
}: {
  selectedRows: readonly AnnotationRow[];
  onAddTag: (name: string) => Promise<void>;
  onRemoveTag: (name: string) => Promise<void>;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const knownTags = useKnownTags();

  const sharedTags = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const r of selectedRows) {
      for (const t of r.tags) {
        const key = t.toLowerCase();
        const cur = counts.get(key);
        if (cur) cur.count += 1;
        else counts.set(key, { name: t, count: 1 });
      }
    }
    return [...counts.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }, [selectedRows]);

  const query = input.trim().toLowerCase();
  const suggestions = useMemo(
    () => knownTags.filter((t) => !query || t.toLowerCase().includes(query)).slice(0, 8),
    [knownTags, query],
  );

  const submit = async (raw: string) => {
    const clean = raw.split(/\s+/).filter(Boolean).join(" ").slice(0, 50);
    if (!clean) return;
    setInput("");
    await onAddTag(clean);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label="Tag selected">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="pp-compact-icon tw:size-7" aria-label="Tag selected" disabled={disabled}>
            <Tag className="tw:size-3.5" />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="tw:w-64 tw:space-y-2.5 tw:p-3" aria-label="Bulk tags">
        <p className="tw:text-xs tw:font-medium">Tag selected annotations</p>
        <form
          className="tw:flex tw:gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(input);
          }}
        >
          <input
            aria-label="Tag name"
            value={input}
            maxLength={50}
            placeholder="Add a tag…"
            className="tw:h-8 tw:min-w-0 tw:flex-1 tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2 tw:text-xs tw:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
            onChange={(e) => setInput(e.target.value)}
          />
          <Button type="submit" size="sm" className="pp-compact tw:h-8 tw:px-2.5 tw:text-xs" disabled={!input.trim()}>
            Add
          </Button>
        </form>

        {suggestions.length > 0 && (
          <div className="tw:space-y-1">
            <p className="tw:text-[11px] tw:text-muted-foreground">Your tags</p>
            <div className="tw:flex tw:flex-wrap tw:gap-1">
              {suggestions.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="pp-compact tw:h-6 tw:rounded-full tw:border tw:border-dashed tw:border-border tw:px-2 tw:text-[11px] tw:text-muted-foreground tw:hover:border-solid tw:hover:text-foreground"
                  onClick={() => void submit(t)}
                >
                  + {t}
                </button>
              ))}
            </div>
          </div>
        )}

        {sharedTags.length > 0 && (
          <div className="tw:space-y-1 tw:border-t tw:border-border tw:pt-2">
            <p className="tw:text-[11px] tw:text-muted-foreground">On selected (click to remove)</p>
            <div className="tw:flex tw:flex-wrap tw:gap-1">
              {sharedTags.map(({ name, count }) => (
                <button
                  key={name}
                  type="button"
                  aria-label={`Remove tag ${name} from selected`}
                  className="pp-compact tw:inline-flex tw:h-6 tw:items-center tw:gap-1 tw:rounded-full tw:bg-muted tw:px-2 tw:text-[11px] tw:hover:bg-destructive/15 tw:hover:text-destructive"
                  onClick={() => void onRemoveTag(name)}
                >
                  {name}
                  <span className="tw:text-muted-foreground">({count})</span>
                  <X className="tw:size-3" />
                </button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Popover for bulk-recolouring selected annotations. */
function BulkColorPopover({
  selectedRows,
  onRecolor,
  disabled,
}: {
  selectedRows: readonly AnnotationRow[];
  onRecolor: (color: string) => Promise<void>;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { meaningOf } = useColorMeanings();
  const hasInkOrFreetext = selectedRows.some((r) => r.kind === "ink" || r.kind === "freetext");

  const pick = async (color: string) => {
    setOpen(false);
    await onRecolor(color);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label="Recolour selected">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="pp-compact-icon tw:size-7" aria-label="Recolour selected" disabled={disabled}>
            <Palette className="tw:size-3.5" />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="tw:w-60 tw:space-y-2.5 tw:p-3" aria-label="Bulk colour">
        <p className="tw:text-xs tw:font-medium">Recolour selected</p>
        <div className="tw:space-y-1">
          {ANNOTATION_COLORS.map((c) => {
            const meaning = meaningOf(c.value);
            return (
              <button
                key={c.value}
                type="button"
                aria-label={`Set colour to ${c.name}`}
                className="pp-compact tw:flex tw:w-full tw:items-center tw:gap-2 tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:text-xs tw:hover:bg-accent"
                onClick={() => void pick(c.value)}
              >
                <span className="tw:size-4 tw:shrink-0 tw:rounded-full tw:ring-1 tw:ring-black/15" style={{ background: c.value }} />
                <span className="tw:font-medium">{c.name}</span>
                {meaning && <span className="tw:truncate tw:text-muted-foreground">· {meaning}</span>}
              </button>
            );
          })}
        </div>
        {hasInkOrFreetext && (
          <div className="tw:space-y-1.5 tw:border-t tw:border-border tw:pt-2">
            <p className="tw:text-[11px] tw:text-muted-foreground">Ink & text colours</p>
            <div className="tw:flex tw:items-center tw:gap-1">
              {INK_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  aria-label={`Set colour to ${c.name}`}
                  title={c.name}
                  className="pp-compact-icon tw:flex tw:size-7 tw:items-center tw:justify-center tw:rounded-full tw:hover:bg-accent"
                  onClick={() => void pick(c.value)}
                >
                  <span className="tw:size-4 tw:rounded-full tw:ring-1 tw:ring-black/15" style={{ background: c.value }} />
                </button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function AnnotationsPanel() {
  const {
    doc,
    role,
    askAI,
    addToNotebook,
    openCommentThread,
    setPanelOpen,
    activeAnnotationId,
    setActiveAnnotationId,
    annotationFilters: filters,
    setAnnotationFilters: setFilters,
    resetAnnotationFilters,
  } = useViewer();
  const sync = useAnnotationRows();
  const selectedOnPage = useAnnotationState((s) => s.selected);
  const interaction = useInteraction();
  const stage = useStage();
  const pageCount = useStageState((s) => s.pageCount);
  const { meaningOf, openEditor: openColorMeanings } = useColorMeanings();
  const jumpToAnnotation = useJumpToAnnotation();

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const lastClickedRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const editableDoc = canAnnotate(role);
  const title = doc.extracted_title || doc.title;

  const facets = useMemo(() => countFacets(sync.rows), [sync.rows]);
  const visible = useMemo(() => filterAnnotations(sync.rows, filters, meaningOf), [sync.rows, filters, meaningOf]);
  const filterCount = activeFilterCount(filters);
  const filtered = hasAnyFilter(filters);

  // Two-way sync: selecting an annotation on the PDF page highlights and scrolls to its card.
  const pageSelectedNm = selectedOnPage.length === 1 ? (selectedOnPage[0].nm ?? null) : null;
  useEffect(() => {
    if (!pageSelectedNm) return;
    setActiveAnnotationId(pageSelectedNm);
    if (!listRef.current) return;
    const card = listRef.current.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(pageSelectedNm)}"]`);
    card?.scrollIntoView({ block: "nearest", behavior: domScrollBehavior() });
  }, [pageSelectedNm, setActiveAnnotationId]);

  useEffect(() => {
    if (!activeAnnotationId || !listRef.current) return;
    const card = listRef.current.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(activeAnnotationId)}"]`);
    card?.scrollIntoView({ block: "nearest", behavior: domScrollBehavior() });
  }, [activeAnnotationId, visible.length]);

  // Drop selected ids that no longer exist (deleted via page, eraser, undo or polling).
  useEffect(() => {
    if (!selectedIds.size) return;
    const live = new Set(sync.rows.map((r) => r.client_id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (live.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(next);
  }, [sync.rows, selectedIds]);

  const toggleSelect = (clientId: string, shiftKey: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedRef.current) {
        const a = visible.findIndex((r) => r.client_id === lastClickedRef.current);
        const b = visible.findIndex((r) => r.client_id === clientId);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          for (let i = lo; i <= hi; i++) next.add(visible[i].client_id);
          return next;
        }
      }
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
    lastClickedRef.current = clientId;
  };

  const selectedRows = useMemo(
    () => visible.filter((r) => selectedIds.has(r.client_id)),
    [visible, selectedIds],
  );
  const editableSelected = useMemo(() => selectedRows.filter((r) => sync.canEditRow(r)), [selectedRows, sync]);
  const deletableSelected = useMemo(() => selectedRows.filter((r) => sync.canDeleteRow(r)), [selectedRows, sync]);

  const handleCopyMarkdown = async (targetRows: readonly AnnotationRow[]) => {
    if (!targetRows.length) return;
    const md = formatAnnotationsMarkdown(targetRows, { title, meaningOf });
    const ok = await copyText(md);
    if (ok) {
      toast.success(`Copied ${targetRows.length} annotation${targetRows.length === 1 ? "" : "s"} as Markdown`);
    } else {
      toast.error("Couldn't copy to the clipboard");
    }
  };

  const handleBulkRecolor = async (color: string) => {
    for (const r of editableSelected) {
      await sync.setColor(r, color);
    }
    const skipped = selectedRows.length - editableSelected.length;
    toast.success(
      skipped > 0
        ? `Recoloured ${editableSelected.length} of your annotations (${skipped} belonged to others)`
        : `Recoloured ${editableSelected.length} annotation${editableSelected.length === 1 ? "" : "s"}`,
    );
  };

  const handleBulkAddTag = async (name: string) => {
    rememberTagNames([name]);
    for (const r of editableSelected) {
      const next = addTagsToList(r.tags, [name]);
      if (next.length !== r.tags.length) await sync.setTagsForRow(r, next);
    }
    toast.success(`Added tag “${name}”`);
  };

  const handleBulkRemoveTag = async (name: string) => {
    for (const r of editableSelected) {
      const next = removeTagsFromList(r.tags, [name]);
      if (next.length !== r.tags.length) await sync.setTagsForRow(r, next);
    }
    toast.success(`Removed tag “${name}”`);
  };

  const handleBulkDelete = async () => {
    const targets = [...deletableSelected];
    setSelectedIds(new Set());
    setSelectMode(false);
    for (const r of targets) {
      await sync.removeRow(r);
    }
    toast.success(`Deleted ${targets.length} annotation${targets.length === 1 ? "" : "s"}`);
  };

  const step = (dir: 1 | -1) => {
    const target = stepAnnotation(visible, activeAnnotationId, stage.getCurrentPageIndex(), dir);
    if (target) jumpToAnnotation(target);
  };

  const pickEmptyTool = (toolId: string) => {
    if (interaction.hasTool(toolId)) interaction.activateTool(toolId);
    if (window.matchMedia(OVERLAY_QUERY).matches) setPanelOpen(false);
  };

  // Colours offered in the filter popover: the 5 palette colours (with meanings) plus any ink colours in use.
  const filterColors = useMemo(() => {
    const base = ANNOTATION_COLORS.map((c) => ({ name: c.name, value: c.value, meaning: meaningOf(c.value) }));
    const seen = new Set<string>(base.map((c) => c.value));
    const extras: { name: string; value: string; meaning: string | null }[] = [];
    for (const hex of facets.colors.keys()) {
      if (seen.has(hex)) continue;
      seen.add(hex);
      const ink = INK_COLORS.find((c) => c.value === hex);
      extras.push({ name: ink?.name ?? hex, value: hex, meaning: null });
    }
    for (const hex of filters.colors) {
      const upper = hex.toUpperCase();
      if (seen.has(upper)) continue;
      seen.add(upper);
      extras.push({ name: upper, value: upper, meaning: null });
    }
    return [...base, ...extras];
  }, [facets.colors, filters.colors, meaningOf]);

  const filterKinds = useMemo(
    () => KIND_ORDER.filter((k) => (facets.kinds.get(k) ?? 0) > 0 || filters.kinds.includes(k)),
    [facets.kinds, filters.kinds],
  );

  const countText = !sync.rows.length
    ? "0 annotations"
    : filtered
      ? `${visible.length} of ${sync.rows.length} annotation${sync.rows.length === 1 ? "" : "s"}`
      : `${sync.rows.length} annotation${sync.rows.length === 1 ? "" : "s"}`;

  const allVisibleSelected = visible.length > 0 && visible.every((r) => selectedIds.has(r.client_id));

  return (
    <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col">
      <PanelActions>
        {sync.rows.length > 0 && (
          <Tip label={selectMode ? "Done selecting" : "Select annotations"}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={selectMode ? "Done selecting" : "Select annotations"}
              aria-pressed={selectMode || selectedIds.size > 0}
              className={cn("pp-sheet-btn", (selectMode || selectedIds.size > 0) && "tw:bg-accent tw:text-primary")}
              onClick={() => {
                if (selectMode || selectedIds.size > 0) {
                  setSelectMode(false);
                  setSelectedIds(new Set());
                } else {
                  setSelectMode(true);
                }
              }}
            >
              <CheckSquare />
            </Button>
          </Tip>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="pp-sheet-btn" aria-label="Annotations options">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="tw:w-56">
            <DropdownMenuItem disabled={!visible.length} onSelect={() => void handleCopyMarkdown(visible)}>
              <Copy /> Copy {filtered ? "filtered" : "all"} as Markdown
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={openColorMeanings}>
              <Palette /> Colour meanings…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PanelActions>

      {!sync.loaded ? (
        <div className="tw:space-y-2.5 tw:p-3" aria-busy aria-label="Loading annotations">
          {[0, 1, 2].map((i) => (
            <div key={i} className="tw:space-y-2 tw:rounded-lg tw:border tw:border-border tw:p-3">
              <div className="pp-shimmer tw:h-3 tw:w-1/2 tw:rounded" />
              <div className="pp-shimmer tw:h-3 tw:w-full tw:rounded" />
              <div className="pp-shimmer tw:h-3 tw:w-3/4 tw:rounded" />
            </div>
          ))}
        </div>
      ) : sync.loadError ? (
        <PanelErrorState title="Couldn't load annotations" description={sync.loadError} onRetry={sync.retryLoad} />
      ) : sync.rows.length === 0 ? (
        <EmptyAnnotations editable={editableDoc} onPickTool={pickEmptyTool} />
      ) : (
        <>
          {/* Search + Filter + Sort toolbar */}
          <div className="tw:flex tw:shrink-0 tw:flex-col tw:gap-2 tw:border-b tw:border-border tw:p-2.5">
            <div className="tw:flex tw:items-center tw:gap-1.5">
              <div className="tw:flex tw:h-8 tw:min-w-0 tw:flex-1 tw:items-center tw:gap-1.5 tw:rounded-md tw:border tw:border-input tw:bg-background tw:pr-1 tw:pl-2 tw:focus-within:ring-2 tw:focus-within:ring-ring/50">
                <Search className="tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
                <input
                  type="search"
                  aria-label="Search annotations"
                  placeholder="Search annotations…"
                  value={filters.query}
                  className="tw:h-full tw:min-w-0 tw:flex-1 tw:bg-transparent tw:text-xs tw:outline-none tw:focus-visible:outline-none tw:placeholder:text-muted-foreground tw:[&::-webkit-search-cancel-button]:hidden"
                  onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && filters.query) {
                      e.preventDefault();
                      e.stopPropagation();
                      setFilters((f) => ({ ...f, query: "" }));
                    }
                  }}
                />
                {filters.query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    className="pp-compact-icon tw:flex tw:size-5 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:bg-accent"
                    onClick={() => setFilters((f) => ({ ...f, query: "" }))}
                  >
                    <X className="tw:size-3" />
                  </button>
                )}
              </div>

              {/* Filter popover */}
              <Popover>
                <Tip label="Filter annotations">
                  <PopoverTrigger asChild>
                    <Button
                      variant={filterCount > 0 ? "secondary" : "outline"}
                      size="sm"
                      aria-label="Filter annotations"
                      className={cn(
                        "pp-compact tw:h-8 tw:gap-1 tw:px-2 tw:text-xs",
                        filterCount > 0 && "tw:border-primary/40 tw:bg-primary/10 tw:text-primary",
                      )}
                    >
                      <SlidersHorizontal className="tw:size-3.5" />
                      <span className="tw:hidden tw:sm:inline">Filter</span>
                      {filterCount > 0 && (
                        <span className="tw:rounded-full tw:bg-primary tw:px-1.5 tw:text-[10px] tw:font-semibold tw:text-primary-foreground tw:tabular-nums">
                          {filterCount}
                        </span>
                      )}
                    </Button>
                  </PopoverTrigger>
                </Tip>
                <PopoverContent
                  align="end"
                  className="tw:max-h-[70dvh] tw:w-72 tw:max-w-[calc(100vw-2rem)] tw:space-y-3 tw:overflow-y-auto tw:p-3"
                  aria-label="Annotation filters"
                >
                  <div className="tw:flex tw:items-center tw:justify-between">
                    <span className="tw:text-xs tw:font-semibold">Filters</span>
                    {filterCount > 0 && (
                      <button
                        type="button"
                        className="pp-compact tw:text-xs tw:text-primary tw:hover:underline"
                        onClick={() => setFilters((f) => ({ ...f, kinds: [], colors: [], tags: [], authors: [], pageFrom: null, pageTo: null }))}
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {/* Type */}
                  {filterKinds.length > 0 && (
                    <div className="tw:space-y-1.5">
                      <p className="tw:text-[11px] tw:font-medium tw:text-muted-foreground">Type</p>
                      <div className="tw:flex tw:flex-wrap tw:gap-1">
                        {filterKinds.map((kind) => {
                          const Icon = KIND_ICON[kind];
                          const on = filters.kinds.includes(kind);
                          const count = facets.kinds.get(kind) ?? 0;
                          return (
                            <button
                              key={kind}
                              type="button"
                              aria-pressed={on}
                              className={cn(
                                "pp-compact tw:inline-flex tw:h-7 tw:items-center tw:gap-1 tw:rounded-full tw:border tw:px-2 tw:text-xs tw:transition-colors",
                                on
                                  ? "tw:border-primary tw:bg-primary/10 tw:font-medium tw:text-primary"
                                  : "tw:border-border tw:bg-background tw:text-foreground/80 tw:hover:bg-accent",
                              )}
                              onClick={() => setFilters((f) => ({ ...f, kinds: toggleItem(f.kinds, kind) }))}
                            >
                              <Icon className="tw:size-3" aria-hidden />
                              {KIND_LABEL[kind]}
                              <span className="tw:text-[10px] tw:text-muted-foreground tw:tabular-nums">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Colour / meaning */}
                  <div className="tw:space-y-1.5">
                    <p className="tw:text-[11px] tw:font-medium tw:text-muted-foreground">Colour</p>
                    <div className="tw:flex tw:flex-wrap tw:gap-1">
                      {filterColors.map((c) => {
                        const on = filters.colors.includes(c.value);
                        const count = facets.colors.get(c.value) ?? 0;
                        return (
                          <button
                            key={c.value}
                            type="button"
                            aria-pressed={on}
                            className={cn(
                              "pp-compact tw:inline-flex tw:h-7 tw:items-center tw:gap-1.5 tw:rounded-full tw:border tw:px-2 tw:text-xs tw:transition-colors",
                              on
                                ? "tw:border-primary tw:bg-primary/10 tw:font-medium tw:text-primary"
                                : "tw:border-border tw:bg-background tw:text-foreground/80 tw:hover:bg-accent",
                              count === 0 && !on && "tw:opacity-55",
                            )}
                            onClick={() => setFilters((f) => ({ ...f, colors: toggleItem(f.colors, c.value) }))}
                          >
                            <span
                              aria-hidden
                              className="tw:size-2.5 tw:shrink-0 tw:rounded-full tw:ring-1 tw:ring-black/15"
                              style={{ background: c.value }}
                            />
                            <span>{c.meaning || c.name}</span>
                            <span className="tw:text-[10px] tw:text-muted-foreground tw:tabular-nums">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tags */}
                  {(facets.tags.length > 0 || filters.tags.length > 0) && (
                    <div className="tw:space-y-1.5">
                      <p className="tw:text-[11px] tw:font-medium tw:text-muted-foreground">Tag</p>
                      <div className="tw:flex tw:flex-wrap tw:gap-1">
                        {facets.tags.map(({ name, count }) => {
                          const on = filters.tags.some((t) => t.toLowerCase() === name.toLowerCase());
                          return (
                            <button
                              key={name}
                              type="button"
                              aria-pressed={on}
                              className={cn(
                                "pp-compact tw:inline-flex tw:h-7 tw:items-center tw:gap-1 tw:rounded-full tw:border tw:px-2 tw:text-xs tw:transition-colors",
                                on
                                  ? "tw:border-primary tw:bg-primary/10 tw:font-medium tw:text-primary"
                                  : "tw:border-border tw:bg-background tw:text-foreground/80 tw:hover:bg-accent",
                              )}
                              onClick={() =>
                                setFilters((f) => ({
                                  ...f,
                                  tags: toggleItem(f.tags, name, (a, b) => a.toLowerCase() === b.toLowerCase()),
                                }))
                              }
                            >
                              <Tag className="tw:size-3" aria-hidden />
                              {name}
                              <span className="tw:text-[10px] tw:text-muted-foreground tw:tabular-nums">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Author */}
                  {facets.authors.length > 0 && (
                    <div className="tw:space-y-1.5">
                      <p className="tw:text-[11px] tw:font-medium tw:text-muted-foreground">Author</p>
                      <div className="tw:flex tw:flex-wrap tw:gap-1">
                        {facets.authors.map(({ user, count }) => {
                          const on = filters.authors.includes(user.id);
                          return (
                            <button
                              key={user.id}
                              type="button"
                              aria-pressed={on}
                              className={cn(
                                "pp-compact tw:inline-flex tw:h-7 tw:items-center tw:gap-1 tw:rounded-full tw:border tw:px-2 tw:text-xs tw:transition-colors",
                                on
                                  ? "tw:border-primary tw:bg-primary/10 tw:font-medium tw:text-primary"
                                  : "tw:border-border tw:bg-background tw:text-foreground/80 tw:hover:bg-accent",
                              )}
                              onClick={() => setFilters((f) => ({ ...f, authors: toggleItem(f.authors, user.id) }))}
                            >
                              {authorName(user)}
                              <span className="tw:text-[10px] tw:text-muted-foreground tw:tabular-nums">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Page range */}
                  <div className="tw:space-y-1.5">
                    <p className="tw:text-[11px] tw:font-medium tw:text-muted-foreground">Page range</p>
                    <div className="tw:flex tw:items-center tw:gap-2">
                      <input
                        type="number"
                        min={1}
                        max={pageCount || undefined}
                        aria-label="From page"
                        placeholder="From"
                        value={filters.pageFrom ?? ""}
                        className="tw:h-8 tw:w-20 tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2 tw:text-xs tw:tabular-nums tw:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
                        onChange={(e) => {
                          const n = e.target.value ? Number(e.target.value) : null;
                          setFilters((f) => ({ ...f, pageFrom: n && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null }));
                        }}
                      />
                      <span className="tw:text-xs tw:text-muted-foreground">to</span>
                      <input
                        type="number"
                        min={1}
                        max={pageCount || undefined}
                        aria-label="To page"
                        placeholder="To"
                        value={filters.pageTo ?? ""}
                        className="tw:h-8 tw:w-20 tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2 tw:text-xs tw:tabular-nums tw:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
                        onChange={(e) => {
                          const n = e.target.value ? Number(e.target.value) : null;
                          setFilters((f) => ({ ...f, pageTo: n && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null }));
                        }}
                      />
                    </div>
                  </div>
                </PopoverContent>
              </Popover>

              {/* Sort */}
              <DropdownMenu>
                <Tip label={`Sort: ${filters.sort === "page" ? "Page order" : "Newest"}`}>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon-sm" className="pp-compact-icon tw:size-8 tw:shrink-0" aria-label="Sort annotations">
                      <ArrowUpDown className="tw:size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="end" className="tw:w-44">
                  <DropdownMenuRadioGroup
                    value={filters.sort}
                    onValueChange={(v) => setFilters((f) => ({ ...f, sort: v as AnnotationSort }))}
                  >
                    <DropdownMenuRadioItem value="page">Page order</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="newest">Newest first</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Count + quick prev/next steppers */}
            <div className="tw:flex tw:items-center tw:justify-between tw:gap-2">
              <span className="tw:text-xs tw:text-muted-foreground tw:tabular-nums" data-testid="annotations-count" aria-live="polite">
                {countText}
              </span>
              <div className="tw:flex tw:items-center tw:gap-0.5">
                <Tip label="Previous annotation ([)">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-6"
                    aria-label="Previous annotation"
                    disabled={!visible.length}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft className="tw:size-3.5" />
                  </Button>
                </Tip>
                <Tip label="Next annotation (])">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-6"
                    aria-label="Next annotation"
                    disabled={!visible.length}
                    onClick={() => step(1)}
                  >
                    <ChevronRight className="tw:size-3.5" />
                  </Button>
                </Tip>
              </div>
            </div>

            {/* Active filter pills */}
            {filterCount > 0 && (
              <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-1" aria-label="Active filters">
                {filters.kinds.map((k) => (
                  <button
                    key={`k:${k}`}
                    type="button"
                    className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-primary/10 tw:px-2 tw:text-[11px] tw:text-primary tw:hover:bg-primary/20"
                    onClick={() => setFilters((f) => ({ ...f, kinds: f.kinds.filter((x) => x !== k) }))}
                  >
                    {KIND_LABEL[k]} <X className="tw:size-2.5" />
                  </button>
                ))}
                {filters.colors.map((hex) => (
                  <button
                    key={`c:${hex}`}
                    type="button"
                    className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-primary/10 tw:px-2 tw:text-[11px] tw:text-primary tw:hover:bg-primary/20"
                    onClick={() => setFilters((f) => ({ ...f, colors: f.colors.filter((x) => x !== hex) }))}
                  >
                    <span className="tw:size-2 tw:rounded-full" style={{ background: hex }} />
                    {meaningOf(hex) || ANNOTATION_COLORS.find((c) => c.value === hex)?.name || hex}
                    <X className="tw:size-2.5" />
                  </button>
                ))}
                {filters.tags.map((t) => (
                  <button
                    key={`t:${t}`}
                    type="button"
                    className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-primary/10 tw:px-2 tw:text-[11px] tw:text-primary tw:hover:bg-primary/20"
                    onClick={() => setFilters((f) => ({ ...f, tags: f.tags.filter((x) => x.toLowerCase() !== t.toLowerCase()) }))}
                  >
                    #{t} <X className="tw:size-2.5" />
                  </button>
                ))}
                {filters.authors.map((id) => {
                  const found = facets.authors.find((a) => a.user.id === id);
                  return (
                    <button
                      key={`a:${id}`}
                      type="button"
                      className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-primary/10 tw:px-2 tw:text-[11px] tw:text-primary tw:hover:bg-primary/20"
                      onClick={() => setFilters((f) => ({ ...f, authors: f.authors.filter((x) => x !== id) }))}
                    >
                      {found ? authorName(found.user) : `User ${id}`} <X className="tw:size-2.5" />
                    </button>
                  );
                })}
                {(filters.pageFrom !== null || filters.pageTo !== null) && (
                  <button
                    type="button"
                    className="pp-compact tw:inline-flex tw:h-5 tw:items-center tw:gap-1 tw:rounded-full tw:bg-primary/10 tw:px-2 tw:text-[11px] tw:text-primary tw:hover:bg-primary/20"
                    onClick={() => setFilters((f) => ({ ...f, pageFrom: null, pageTo: null }))}
                  >
                    {filters.pageFrom !== null && filters.pageTo !== null
                      ? `pp. ${filters.pageFrom}–${filters.pageTo}`
                      : filters.pageFrom !== null
                        ? `from p. ${filters.pageFrom}`
                        : `up to p. ${filters.pageTo}`}
                    <X className="tw:size-2.5" />
                  </button>
                )}
                <button
                  type="button"
                  className="pp-compact tw:text-[11px] tw:text-muted-foreground tw:hover:text-foreground tw:hover:underline"
                  onClick={resetAnnotationFilters}
                >
                  Clear all
                </button>
              </div>
            )}
          </div>

          {/* Multi-select action bar */}
          {(selectMode || selectedIds.size > 0) && (
            <div
              role="toolbar"
              aria-label="Bulk annotation actions"
              className="tw:flex tw:shrink-0 tw:items-center tw:gap-1 tw:border-b tw:border-border tw:bg-muted/60 tw:px-2.5 tw:py-1.5"
            >
              <button
                type="button"
                className="pp-compact tw:inline-flex tw:items-center tw:gap-1.5 tw:rounded tw:px-1.5 tw:py-0.5 tw:text-xs tw:font-medium tw:hover:bg-accent"
                onClick={() => {
                  if (allVisibleSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(visible.map((r) => r.client_id)));
                  }
                }}
              >
                <span
                  className={cn(
                    "tw:flex tw:size-3.5 tw:items-center tw:justify-center tw:rounded-[3px] tw:border",
                    allVisibleSelected ? "tw:border-primary tw:bg-primary tw:text-primary-foreground" : "tw:border-input tw:bg-background",
                  )}
                >
                  {allVisibleSelected && <Check className="tw:size-2.5 tw:stroke-[2.5]" />}
                </span>
                <span className="tw:tabular-nums">{selectedRows.length} selected</span>
              </button>

              <div className="tw:ml-auto tw:flex tw:items-center tw:gap-0.5">
                <Tip label="Add selected to notebook">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-7"
                    aria-label="Add selected to notebook"
                    disabled={selectedRows.length === 0}
                    onClick={() => {
                      addToNotebook(selectedRows);
                      setSelectedIds(new Set());
                      setSelectMode(false);
                    }}
                  >
                    <NotebookPen className="tw:size-3.5" />
                  </Button>
                </Tip>
                <Tip label="Copy as Markdown">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-7"
                    aria-label="Copy as Markdown"
                    disabled={selectedRows.length === 0}
                    onClick={() => void handleCopyMarkdown(selectedRows)}
                  >
                    <Copy className="tw:size-3.5" />
                  </Button>
                </Tip>
                <BulkColorPopover
                  selectedRows={editableSelected}
                  disabled={editableSelected.length === 0}
                  onRecolor={handleBulkRecolor}
                />
                <BulkTagPopover
                  selectedRows={editableSelected}
                  disabled={editableSelected.length === 0}
                  onAddTag={handleBulkAddTag}
                  onRemoveTag={handleBulkRemoveTag}
                />
                <Tip label="Delete selected">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-destructive"
                    aria-label="Delete selected"
                    disabled={deletableSelected.length === 0}
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 className="tw:size-3.5" />
                  </Button>
                </Tip>
                <Tip label="Clear selection">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="pp-compact-icon tw:size-7"
                    aria-label="Clear selection"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setSelectMode(false);
                    }}
                  >
                    <X className="tw:size-3.5" />
                  </Button>
                </Tip>
              </div>
            </div>
          )}

          {/* Cards list */}
          <div ref={listRef} className="tw:min-h-0 tw:flex-1 tw:space-y-2 tw:overflow-y-auto tw:p-2.5" role="list" aria-label="Annotations">
            {visible.length === 0 ? (
              <div className="tw:flex tw:flex-col tw:items-center tw:justify-center tw:gap-2 tw:px-4 tw:py-12 tw:text-center">
                <p className="tw:text-sm tw:font-medium">No matching annotations</p>
                <p className="tw:text-xs tw:text-muted-foreground">Try clearing a filter or searching for something else.</p>
                <Button variant="outline" size="sm" className="tw:mt-1" onClick={resetAnnotationFilters}>
                  Clear filters
                </Button>
              </div>
            ) : (
              visible.map((row) => (
                <div key={row.client_id} role="listitem">
                  <AnnotationCard
                    row={row}
                    active={activeAnnotationId === row.client_id}
                    selected={selectedIds.has(row.client_id)}
                    selectMode={selectMode || selectedIds.size > 0}
                    editable={sync.canEditRow(row)}
                    deletable={sync.canDeleteRow(row)}
                    onJump={(r) => jumpToAnnotation(r)}
                    onToggleSelect={toggleSelect}
                    onSaveComment={(r, comment) => sync.setComment(r, comment)}
                    onSaveTags={(r, tags) => sync.setTagsForRow(r, tags)}
                    onDelete={(r) => void sync.removeRow(r)}
                    onTagClick={(tag) =>
                      setFilters((f) => ({
                        ...f,
                        tags: toggleItem(f.tags, tag, (a, b) => a.toLowerCase() === b.toLowerCase()),
                      }))
                    }
                    onAskAI={askAI}
                    onAddToNotebook={addToNotebook}
                    onOpenComments={(r) => openCommentThread(r.client_id)}
                    hasUnreadComments={sync.unreadThreadIds.has(row.id)}
                  />
                </div>
              ))
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={`Delete ${deletableSelected.length} annotation${deletableSelected.length === 1 ? "" : "s"}?`}
        description={
          deletableSelected.length < selectedRows.length
            ? `This deletes ${deletableSelected.length} annotation${deletableSelected.length === 1 ? "" : "s"} you have permission to remove. ${selectedRows.length - deletableSelected.length} belong to someone else and will be kept.`
            : "This removes the selected annotations from the document."
        }
        confirmLabel="Delete"
        onConfirm={() => void handleBulkDelete()}
      />
    </div>
  );
}
