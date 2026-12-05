import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  BookOpen,
  ExternalLink,
  FileDown,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Highlighter,
  Layers,
  Loader2,
  Newspaper,
  NotebookPen,
  Pencil,
  RotateCw,
  Share2,
  TextQuote,
  Trash2,
  UserMinus,
  Users,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import type {
  Document,
  DocumentMetadataPatch,
  IndexDocument,
  IndexFolder,
  IndexWebClip,
  ShareRecord,
  WebClip,
} from "../../lib/api";
import { userInitials } from "../../lib/auth";
import { apiErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";
import { ProcessingNote } from "./components/ProcessingNote";
import { clipDisplayTitle, displayTitle, type IndexFolderNode } from "./libraryIndex";
import {
  formatDateTime,
  formatFileSize,
  formatShortRelativeTime,
  inlineMetadataFormFrom,
  inlineMetadataPatch,
  processingStatusLabel,
  type InlineMetadataForm,
} from "./libraryUtils";

type ShareTargetFn = (target: {
  kind: "folder" | "document";
  id: number;
  name: string;
  readOnly: boolean;
}) => void;

/* ---------------- Shell ---------------- */

interface InspectorChrome {
  /** The docked panel shows its own close button; sheets have the overlay and Escape. */
  showClose: boolean;
  onClose: () => void;
}

const InspectorChromeContext = createContext<InspectorChrome>({
  showClose: false,
  onClose: () => undefined,
});

export interface InspectorPanelProps {
  open: boolean;
  /** Right overlay sheet (tablet tiers, < 1200 px) instead of a docked panel. */
  isOverlay: boolean;
  isPhone: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

/**
 * The Details inspector's frame (specs/library-revamp.md §5.7): a docked `w-80` panel beside the
 * sidebar on desktop (≥ 1200 px), a right overlay sheet on tablets (768–1199 px) so it never
 * collapses the sidebar or shifts the list, and a bottom sheet on phones.
 */
export function InspectorPanel({ open, isOverlay, isPhone, onOpenChange, children }: InspectorPanelProps) {
  const chrome: InspectorChrome = { showClose: !isOverlay && !isPhone, onClose: () => onOpenChange(false) };

  if (isPhone || isOverlay) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side={isPhone ? "bottom" : "right"}
          data-guide="library-inspector"
          className={
            isPhone
              ? "h-[82dvh] gap-0 overflow-hidden p-0"
              : "w-[340px] gap-0 overflow-hidden p-0 sm:max-w-[340px]"
          }
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Item details</SheetTitle>
            <SheetDescription>Summary, metadata, and sharing</SheetDescription>
          </SheetHeader>
          <InspectorChromeContext.Provider value={chrome}>{children}</InspectorChromeContext.Provider>
        </SheetContent>
      </Sheet>
    );
  }

  if (!open) return null;

  return (
    <aside
      aria-label="Details inspector"
      data-guide="library-inspector"
      className="h-full w-80 shrink-0 border-l border-border bg-background"
    >
      <InspectorChromeContext.Provider value={chrome}>{children}</InspectorChromeContext.Provider>
    </aside>
  );
}

function InspectorFrame({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  const { showClose, onClose } = useContext(InspectorChromeContext);
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {icon}
          {label}
        </span>
        {showClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close inspector"
            onClick={onClose}
            className="size-7 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
    </div>
  );
}

function SectionHeading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
        {children}
      </h3>
      {action}
    </div>
  );
}

function personName(s: ShareRecord): string {
  const full = [s.user.first_name, s.user.last_name].filter(Boolean).join(" ").trim();
  return full || s.user.username;
}

function SharesList({
  shares,
  loading,
  privateText,
}: {
  shares: readonly ShareRecord[];
  loading: boolean;
  privateText: string;
}) {
  if (loading) {
    return (
      <div className="mt-2 space-y-2" aria-busy aria-label="Loading collaborators">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-6 w-32" />
      </div>
    );
  }
  if (shares.length === 0) {
    return <p className="mt-1.5 text-xs text-muted-foreground">{privateText}</p>;
  }
  return (
    <ul className="mt-2 space-y-1.5" aria-label="Collaborators">
      {shares.map((share) => {
        const name = personName(share);
        return (
          <li key={share.id} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground/80"
            >
              {userInitials(name)}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground">{name}</span>
            <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] capitalize">
              {share.role}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0 truncate text-right text-foreground">{children}</dd>
    </div>
  );
}

/* ---------------- Empty ---------------- */

export function EmptyInspector() {
  return (
    <InspectorFrame icon={null} label="Details">
      <div className="flex h-full flex-col items-center justify-center py-10 text-center">
        <BookOpen className="size-6 text-muted-foreground/50" aria-hidden />
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Select a paper, article, or folder to see its summary, details and collaborators.
        </p>
      </div>
    </InspectorFrame>
  );
}

/* ---------------- Document ---------------- */

/** AI summary clamped to 5 lines (CSS, never mid-word), with Show more only when it overflows. */
function ClampedSummary({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className="mt-1.5">
      <p
        ref={ref}
        data-testid="inspector-summary"
        className={cn(
          "text-xs leading-relaxed whitespace-pre-line text-foreground/90",
          !expanded && "line-clamp-5",
        )}
      >
        {text}
      </p>
      {(overflowing || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 text-xs font-medium text-primary hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

const METADATA_FIELDS: ReadonlyArray<{
  key: keyof InlineMetadataForm;
  label: string;
  placeholder: string;
  inputMode?: "numeric";
}> = [
  { key: "extracted_title", label: "Title", placeholder: "Paper title" },
  { key: "author", label: "Authors", placeholder: "Ada Lovelace, Alan Turing" },
  { key: "publication_year", label: "Year", placeholder: "2024", inputMode: "numeric" },
  { key: "journal", label: "Venue", placeholder: "Journal or conference" },
  { key: "doi", label: "DOI", placeholder: "10.1234/abcd" },
];

function MetadataEditor({
  doc,
  onSave,
  onDone,
}: {
  doc: IndexDocument;
  onSave: (patch: DocumentMetadataPatch) => Promise<unknown>;
  onDone: () => void;
}) {
  const [form, setForm] = useState<InlineMetadataForm>(() => inlineMetadataFormFrom(doc));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = inlineMetadataPatch(form);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(result.patch);
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, "Couldn't save metadata. Check the fields and try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      aria-label="Edit metadata"
      onSubmit={(e) => void submit(e)}
      className="mt-2 space-y-2"
    >
      {METADATA_FIELDS.map((field) => (
        <label key={field.key} className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
            {field.label}
          </span>
          <Input
            value={form[field.key]}
            inputMode={field.inputMode}
            placeholder={field.placeholder}
            disabled={saving}
            autoFocus={field.key === "extracted_title"}
            onChange={(e) => {
              const value = e.target.value;
              setForm((prev) => ({ ...prev, [field.key]: value }));
              if (error) setError(null);
            }}
            className="h-8 text-xs"
          />
        </label>
      ))}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          Save
        </Button>
      </div>
    </form>
  );
}

function doiHref(doi: string): string | null {
  const trimmed = doi.trim();
  return /^10\.\d{4,9}\/\S+$/.test(trimmed) ? `https://doi.org/${trimmed}` : null;
}

export interface DocumentInspectorProps {
  /** Instant fields from the library index (rendered before the detail fetch returns). */
  doc: IndexDocument;
  /** The lazily fetched full document (summary, key terms, processing note), or null while loading. */
  detail: Document | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  shares: readonly ShareRecord[];
  locationLabel: string;
  isDemo: boolean;
  aiPaused: boolean;
  aiPausedMessage?: string | null;
  onOpen: (doc: IndexDocument) => void;
  onCite: (doc: IndexDocument) => void;
  onExport: (doc: IndexDocument) => void;
  onShare: ShareTargetFn;
  onDelete: (doc: IndexDocument) => void;
  onRemoveShared: (doc: IndexDocument) => void;
  onRetryProcessing: (docId: number) => void;
  onCancelProcessing: (docId: number) => void;
  onRetried: (doc: Document) => void;
  /** Runs a semantic search for a key term. */
  onSearchTerm: (term: string) => void;
  onSaveMetadata: (docId: number, patch: DocumentMetadataPatch) => Promise<unknown>;
}

/** The paper inspector. Mount with `key={doc.id}` so the editor and toggles reset per paper. */
export function DocumentInspector(props: DocumentInspectorProps) {
  const { doc, detail } = props;
  const [editing, setEditing] = useState(false);

  const owned = doc.my_role === "owner";
  const title = displayTitle(doc);
  const status = doc.processing_status;
  const isProcessing = status !== "completed" && status !== "failed";
  const isFailed = status === "failed";
  const progress =
    detail && detail.processing_status === status ? detail.processing_progress : undefined;
  const needsShares = doc.is_shared || !owned;
  const summary = detail?.summary?.trim() ?? "";
  const keyTerms = (detail?.key_terms ?? []).filter((t) => t.trim()).slice(0, 8);
  const canEdit = owned && !props.isDemo;

  const lastReadPage = doc.last_read_page;
  const hasProgress = lastReadPage !== null && lastReadPage > 0;
  const readPct =
    hasProgress && doc.page_count > 0
      ? Math.min(100, Math.max(3, Math.round((lastReadPage / doc.page_count) * 100)))
      : 0;
  const doi = doc.doi.trim();
  const doiLink = doi ? doiHref(doi) : null;

  return (
    <InspectorFrame icon={<FileText className="size-3.5" aria-hidden />} label="Details">
      {/* Title & citation line (instant from the index) */}
      <div>
        <h2 className="font-serif text-[1.125rem] leading-snug font-normal text-foreground">
          {title}
        </h2>
        {doc.extracted_title && doc.extracted_title !== doc.title && (
          <p className="mt-1 truncate text-xs text-muted-foreground" title={doc.title}>
            {doc.title}
          </p>
        )}
        {doc.author && (
          <p className="mt-1.5 text-xs leading-snug text-foreground/85">{doc.author}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {doc.publication_year !== null && <span>{doc.publication_year}</span>}
          {doc.page_count > 0 && (
            <span>
              {doc.page_count} {doc.page_count === 1 ? "page" : "pages"}
            </span>
          )}
          {doc.size_bytes > 0 && <span>{formatFileSize(doc.size_bytes)}</span>}
          {detail?.was_ocr_processed && (
            <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
              OCR
            </Badge>
          )}
          {doc.my_role !== "owner" && (
            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] capitalize">
              {doc.my_role}
            </Badge>
          )}
        </div>
      </div>

      {/* Reading progress & study cues */}
      {(hasProgress || doc.annotation_count > 0 || doc.has_note) && (
        <div data-testid="inspector-reading" className="space-y-2">
          {hasProgress && (
            <div>
              <div
                role="progressbar"
                aria-label="Reading progress"
                aria-valuemin={0}
                aria-valuemax={doc.page_count || undefined}
                aria-valuenow={lastReadPage}
                className="h-1 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${readPct}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
                Page {lastReadPage}
                {doc.page_count > 0 ? ` of ${doc.page_count}` : ""}
                {doc.last_read_at ? ` · Last read ${formatShortRelativeTime(doc.last_read_at)}` : ""}
              </p>
            </div>
          )}
          {(doc.annotation_count > 0 || doc.has_note) && (
            <div className="flex flex-wrap gap-1.5">
              {doc.annotation_count > 0 && (
                <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[11px] font-normal tabular-nums">
                  <Highlighter className="size-3" aria-hidden />
                  {doc.annotation_count} {doc.annotation_count === 1 ? "annotation" : "annotations"}
                </Badge>
              )}
              {doc.has_note && (
                <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[11px] font-normal">
                  <NotebookPen className="size-3" aria-hidden />
                  Notebook
                </Badge>
              )}
            </div>
          )}
        </div>
      )}

      {/* Primary & secondary quick actions */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={() => props.onOpen(doc)} className="flex-1">
            <BookOpen className="size-3.5" aria-hidden />
            {/* Resuming on page 1 is just opening it. */}
            {hasProgress && lastReadPage > 1 ? `Resume on p. ${lastReadPage}` : "Open PDF"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => props.onCite(doc)}>
            <TextQuote className="size-3.5" aria-hidden />
            Cite
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => props.onExport(doc)}
            className="h-7 flex-1 px-2 text-xs"
          >
            <FileDown className="size-3.5" aria-hidden />
            Export
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={owned && props.isDemo}
            onClick={() =>
              props.onShare({ kind: "document", id: doc.id, name: title, readOnly: !owned })
            }
            className="h-7 flex-1 px-2 text-xs"
          >
            <Share2 className="size-3.5" aria-hidden />
            {owned ? "Share" : "Access"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.isDemo}
            aria-label={owned ? "Delete document" : "Remove from shared"}
            title={owned ? "Delete document" : "Remove from shared"}
            onClick={() => (owned ? props.onDelete(doc) : props.onRemoveShared(doc))}
            className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      {/* Processing status banner (non-completed only) */}
      {(isProcessing || isFailed) && (
        <div
          role="status"
          className={cn(
            "rounded-lg border p-3 text-xs",
            isFailed ? "border-destructive/30 bg-destructive/5" : "border-primary/25 bg-primary/5",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium">
              {isFailed ? (
                <AlertCircle className="size-3.5 text-destructive" aria-hidden />
              ) : (
                <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
              )}
              {processingStatusLabel(status)}
            </span>
            {isProcessing && progress !== undefined && (
              <span className="text-muted-foreground tabular-nums">{progress}%</span>
            )}
          </div>
          {isProcessing && progress !== undefined && (
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
            </div>
          )}
          {doc.processing_error && <p className="mt-1.5 text-destructive">{doc.processing_error}</p>}
          {owned && !props.isDemo && (
            <div className="mt-2.5 flex gap-2">
              {isFailed ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => props.onRetryProcessing(doc.id)}
                  className="h-7 px-2.5 text-xs"
                >
                  <RotateCw className="size-3" aria-hidden />
                  Retry processing
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => props.onCancelProcessing(doc.id)}
                  className="h-7 px-2.5 text-xs"
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {detail && <ProcessingNote doc={detail} onRetried={props.onRetried} />}

      {props.error && !detail && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs"
        >
          <span className="text-destructive">{props.error}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.onRetry}
            className="h-6 shrink-0 px-2 text-[11px]"
          >
            Retry
          </Button>
        </div>
      )}

      <Separator />

      {/* AI summary (lazy) */}
      <div>
        <SectionHeading>AI Summary</SectionHeading>
        {summary ? (
          <ClampedSummary text={summary} />
        ) : !detail && props.loading ? (
          <div className="mt-2 space-y-1.5" aria-busy aria-label="Loading summary">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-[92%]" />
            <Skeleton className="h-3 w-[80%]" />
          </div>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {isProcessing
              ? "Summary will appear once processing finishes."
              : "No summary available for this paper."}
          </p>
        )}
      </div>

      {/* Key terms (lazy): each runs a semantic search */}
      {keyTerms.length > 0 && (
        <div>
          <SectionHeading>Key Terms</SectionHeading>
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Key terms">
            {keyTerms.map((term) => (
              <button
                key={term}
                type="button"
                disabled={props.aiPaused}
                title={
                  props.aiPaused
                    ? props.aiPausedMessage || "AI is paused"
                    : `Search passages about “${term}”`
                }
                onClick={() => props.onSearchTerm(term)}
                className="max-w-full truncate rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-foreground/85 transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
              >
                {term}
              </button>
            ))}
          </div>
        </div>
      )}

      <Separator />

      {/* Metadata (inline editor for the owner) */}
      <div>
        <SectionHeading
          action={
            canEdit && !editing ? (
              <button
                type="button"
                aria-label="Edit metadata"
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <Pencil className="size-3" aria-hidden />
                Edit
              </button>
            ) : null
          }
        >
          Metadata
        </SectionHeading>

        {editing ? (
          <MetadataEditor
            doc={doc}
            onSave={(patch) => props.onSaveMetadata(doc.id, patch)}
            onDone={() => setEditing(false)}
          />
        ) : (
          <dl className="mt-2 space-y-1.5 text-xs">
            <DetailRow label="Owner">{owned ? "You" : doc.owner_name || "Shared"}</DetailRow>
            <DetailRow label="Location">
              <span className="inline-flex max-w-full items-center gap-1">
                <FolderIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{props.locationLabel}</span>
              </span>
            </DetailRow>
            {doc.journal && <DetailRow label="Venue">{doc.journal}</DetailRow>}
            {doi && (
              <DetailRow label="DOI">
                {doiLink ? (
                  <a
                    href={doiLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[11px] text-primary hover:underline"
                  >
                    {doi}
                  </a>
                ) : (
                  <span className="font-mono text-[11px]">{doi}</span>
                )}
              </DetailRow>
            )}
            <DetailRow label={owned ? "Added" : "Shared"}>
              <span className="tabular-nums">{formatDateTime(doc.created_at)}</span>
            </DetailRow>
          </dl>
        )}
      </div>

      <Separator />

      {/* Shared with (fetched only when the paper is shared) */}
      <div>
        <SectionHeading
          action={
            owned && !props.isDemo ? (
              <button
                type="button"
                onClick={() =>
                  props.onShare({ kind: "document", id: doc.id, name: title, readOnly: false })
                }
                className="text-xs font-medium text-primary hover:underline"
              >
                Manage
              </button>
            ) : null
          }
        >
          <Users className="size-3" aria-hidden />
          Shared with {props.shares.length > 0 ? `(${props.shares.length})` : ""}
        </SectionHeading>
        <SharesList
          shares={props.shares}
          loading={needsShares && props.loading && props.shares.length === 0}
          privateText={
            owned
              ? "Private — only you have access."
              : `Shared with you by ${doc.owner_name || "its owner"}.`
          }
        />
      </div>
    </InspectorFrame>
  );
}

/* ---------------- Folder ---------------- */

export interface FolderInspectorProps {
  folder: IndexFolder;
  node: IndexFolderNode | null;
  /** Where the folder lives ("My Library", "Shared with me" or its parent's path). */
  locationLabel: string;
  shares: readonly ShareRecord[];
  sharesLoading: boolean;
  isDemo: boolean;
  onOpen: (folder: IndexFolder) => void;
  onNewSubfolder: (folder: IndexFolder) => void;
  onRename: (folder: IndexFolder) => void;
  onMove: (folder: IndexFolder) => void;
  onShare: ShareTargetFn;
  onDelete: (folder: IndexFolder) => void;
  onRemoveShared: (folder: IndexFolder) => void;
}

export function FolderInspector(props: FolderInspectorProps) {
  const { folder, node } = props;
  const owned = folder.my_role === "owner";
  const subfolders = node?.children.length ?? 0;
  const direct = node?.directDocCount ?? 0;
  const total = node?.totalDocCount ?? 0;

  return (
    <InspectorFrame icon={<FolderIcon className="size-3.5" aria-hidden />} label="Folder">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/10">
          <FolderIcon className="size-5 text-amber-600/85 dark:text-amber-400/85" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="font-serif text-[1.125rem] leading-snug font-normal break-words text-foreground">
            {folder.name}
          </h2>
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={props.locationLabel}>
            in {props.locationLabel}
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center" aria-label="Folder contents">
        {[
          { label: subfolders === 1 ? "Subfolder" : "Subfolders", value: subfolders },
          { label: direct === 1 ? "Paper here" : "Papers here", value: direct },
          { label: "In total", value: total },
        ].map((stat) => (
          <div key={stat.label} className="rounded-lg border border-border bg-muted/30 px-2 py-2">
            <dd className="m-0 text-base font-medium text-foreground tabular-nums">{stat.value}</dd>
            <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
          </div>
        ))}
      </dl>

      <div className="space-y-2">
        <Button type="button" size="sm" onClick={() => props.onOpen(folder)} className="w-full">
          <FolderOpen className="size-3.5" aria-hidden />
          Open folder
        </Button>
        {owned ? (
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isDemo}
              onClick={() => props.onNewSubfolder(folder)}
              className="h-7 px-2 text-xs"
            >
              <FolderPlus className="size-3.5" aria-hidden />
              Subfolder
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isDemo}
              onClick={() => props.onRename(folder)}
              className="h-7 px-2 text-xs"
            >
              <Pencil className="size-3.5" aria-hidden />
              Rename
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isDemo}
              onClick={() => props.onMove(folder)}
              className="h-7 px-2 text-xs"
            >
              <FolderInput className="size-3.5" aria-hidden />
              Move
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isDemo}
              onClick={() =>
                props.onShare({ kind: "folder", id: folder.id, name: folder.name, readOnly: false })
              }
              className="h-7 px-2 text-xs"
            >
              <Share2 className="size-3.5" aria-hidden />
              Share
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={props.isDemo}
              onClick={() => props.onDelete(folder)}
              className="col-span-2 h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
              Delete folder
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                props.onShare({ kind: "folder", id: folder.id, name: folder.name, readOnly: true })
              }
              className="h-7 px-2 text-xs"
            >
              <Users className="size-3.5" aria-hidden />
              Shared with
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onRemoveShared(folder)}
              className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <UserMinus className="size-3.5" aria-hidden />
              Remove
            </Button>
          </div>
        )}
      </div>

      <Separator />

      <dl className="space-y-1.5 text-xs">
        <DetailRow label="Owner">{owned ? "You" : folder.owner_name || "Shared"}</DetailRow>
        {!owned && (
          <DetailRow label="Your role">
            <span className="capitalize">{folder.my_role}</span>
          </DetailRow>
        )}
        <DetailRow label={owned ? "Created" : "Shared"}>
          <span className="tabular-nums">{formatDateTime(folder.created_at)}</span>
        </DetailRow>
      </dl>

      <Separator />

      <div>
        <SectionHeading
          action={
            owned && !props.isDemo ? (
              <button
                type="button"
                onClick={() =>
                  props.onShare({ kind: "folder", id: folder.id, name: folder.name, readOnly: false })
                }
                className="text-xs font-medium text-primary hover:underline"
              >
                Manage
              </button>
            ) : null
          }
        >
          <Users className="size-3" aria-hidden />
          Shared with {props.shares.length > 0 ? `(${props.shares.length})` : ""}
        </SectionHeading>
        <SharesList
          shares={props.shares}
          loading={props.sharesLoading}
          privateText={
            owned
              ? "Private — only you have access."
              : `Shared with you by ${folder.owner_name || "its owner"}.`
          }
        />
      </div>
    </InspectorFrame>
  );
}

/* ---------------- Multi-select ---------------- */

export interface SelectionBreakdown {
  total: number;
  folders: number;
  papers: number;
  clips: number;
  ownedCount: number;
  sharedCount: number;
  /** Sum of the selected papers' file sizes. */
  totalBytes: number;
  /** The first few selected names, for a glance at what is selected. */
  sampleNames: string[];
}

export function MultiSelectInspector({
  selection,
  canMove,
  isDemo,
  onMove,
  onDelete,
  onClear,
}: {
  selection: SelectionBreakdown;
  canMove: boolean;
  isDemo: boolean;
  onMove: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const parts: string[] = [];
  if (selection.folders > 0) parts.push(`${selection.folders} ${selection.folders === 1 ? "folder" : "folders"}`);
  if (selection.papers > 0) parts.push(`${selection.papers} ${selection.papers === 1 ? "paper" : "papers"}`);
  if (selection.clips > 0) parts.push(`${selection.clips} ${selection.clips === 1 ? "article" : "articles"}`);
  const removeOnly = selection.ownedCount === 0 && selection.sharedCount > 0;
  const more = selection.total - selection.sampleNames.length;

  return (
    <InspectorFrame icon={<Layers className="size-3.5" aria-hidden />} label="Selection">
      <div>
        <h2 className="font-serif text-[1.125rem] leading-snug font-normal text-foreground">
          {selection.total} items selected
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">{parts.join(" · ")}</p>
      </div>

      <dl className="space-y-1.5 text-xs">
        {selection.totalBytes > 0 && (
          <DetailRow label="Total size">
            <span className="tabular-nums">{formatFileSize(selection.totalBytes)}</span>
          </DetailRow>
        )}
        <DetailRow label="Yours">
          <span className="tabular-nums">{selection.ownedCount}</span>
        </DetailRow>
        {selection.sharedCount > 0 && (
          <DetailRow label="Shared with you">
            <span className="tabular-nums">{selection.sharedCount}</span>
          </DetailRow>
        )}
      </dl>

      {selection.sampleNames.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-border bg-muted/25 p-2.5 text-xs" aria-label="Selected items">
          {selection.sampleNames.map((name, i) => (
            <li key={`${i}:${name}`} className="truncate text-foreground/85">
              {name}
            </li>
          ))}
          {more > 0 && <li className="text-muted-foreground">and {more} more</li>}
        </ul>
      )}

      <div className="space-y-1.5">
        {canMove && (
          <Button type="button" size="sm" onClick={onMove} className="w-full">
            <FolderInput className="size-3.5" aria-hidden />
            Move{selection.sharedCount > 0 ? ` ${selection.ownedCount} of yours` : ""}
          </Button>
        )}
        <div className="flex gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDemo}
            onClick={onDelete}
            className="h-7 flex-1 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" aria-hidden />
            {removeOnly ? "Remove" : "Delete"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onClear} className="h-7 flex-1 px-2 text-xs">
            <X className="size-3.5" aria-hidden />
            Clear selection
          </Button>
        </div>
      </div>
    </InspectorFrame>
  );
}

/* ---------------- Article (WebClip) ---------------- */

export interface WebClipInspectorProps {
  clip: IndexWebClip;
  detail: WebClip | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  locationLabel: string;
  isDemo: boolean;
  onRead: (clipId: number) => void;
  onMove: (clip: IndexWebClip) => void;
  onCite: (clip: IndexWebClip) => void;
  onDelete: (clip: IndexWebClip) => void;
  onRemoveShared: (clip: IndexWebClip) => void;
}

export function WebClipInspector({
  clip,
  detail,
  loading,
  error,
  onRetry,
  locationLabel,
  isDemo,
  onRead,
  onMove,
  onCite,
  onDelete,
  onRemoveShared,
}: WebClipInspectorProps) {
  const owned = clip.my_role === "owner";
  const title = clipDisplayTitle(clip);
  const sourceLabel = clip.site_name || clip.domain;
  const summary = detail?.summary?.trim() ?? "";
  const isProcessing =
    clip.processing_status !== "completed" && clip.processing_status !== "failed";
  const isFailed = clip.processing_status === "failed";

  return (
    <InspectorFrame icon={<Newspaper className="size-3.5" aria-hidden />} label="Article">
      <div>
        <h2 className="font-serif text-[1.125rem] leading-snug font-normal text-foreground">
          {title}
        </h2>
        {clip.author && (
          <p className="mt-1.5 text-xs leading-snug text-foreground/85">{clip.author}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {sourceLabel && <span className="truncate">{sourceLabel}</span>}
          {clip.published_date && <span>{clip.published_date}</span>}
          {clip.reading_time_minutes > 0 && <span>{clip.reading_time_minutes} min read</span>}
          {!owned && (
            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] capitalize">
              {clip.my_role}
            </Badge>
          )}
        </div>
      </div>

      {/* Primary & secondary quick actions */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={() => onRead(clip.id)} className="flex-1">
            <BookOpen className="size-3.5" aria-hidden />
            Read article
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => window.open(clip.url, "_blank", "noopener,noreferrer")}
            title="Open original URL"
          >
            <ExternalLink className="size-3.5" aria-hidden />
            Original
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onCite(clip)}
            className="h-7 flex-1 px-2 text-xs"
          >
            <TextQuote className="size-3.5" aria-hidden />
            Cite
          </Button>
          {owned && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDemo}
              onClick={() => onMove(clip)}
              className="h-7 flex-1 px-2 text-xs"
            >
              <FolderInput className="size-3.5" aria-hidden />
              Move
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDemo}
            aria-label={owned ? "Delete article" : "Remove from shared"}
            title={owned ? "Delete article" : "Remove from shared"}
            onClick={() => (owned ? onDelete(clip) : onRemoveShared(clip))}
            className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {owned ? (
              <Trash2 className="size-3.5" aria-hidden />
            ) : (
              <UserMinus className="size-3.5" aria-hidden />
            )}
          </Button>
        </div>
      </div>

      {isFailed && (
        <div
          role="status"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
        >
          Indexing failed for this article. You can still read it or open the original URL.
        </div>
      )}

      {error && !detail && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs"
        >
          <span className="text-destructive">{error}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="h-6 shrink-0 px-2 text-[11px]"
          >
            Retry
          </Button>
        </div>
      )}

      <Separator />

      <div>
        <SectionHeading>AI Summary</SectionHeading>
        {summary ? (
          <ClampedSummary text={summary} />
        ) : !detail && loading ? (
          <div className="mt-2 space-y-1.5" aria-busy aria-label="Loading summary">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-[92%]" />
            <Skeleton className="h-3 w-[78%]" />
          </div>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {isProcessing
              ? "Summary will appear once indexing finishes."
              : "No summary available for this article."}
          </p>
        )}
      </div>

      {clip.excerpt && (
        <>
          <Separator />
          <div>
            <SectionHeading>Excerpt</SectionHeading>
            <p className="mt-1.5 line-clamp-5 text-xs leading-relaxed text-muted-foreground">
              {clip.excerpt}
            </p>
          </div>
        </>
      )}

      <Separator />

      <dl className="space-y-1.5 text-xs">
        <DetailRow label="Owner">{owned ? "You" : clip.owner_name || "Shared"}</DetailRow>
        <DetailRow label="Location">
          <span className="inline-flex max-w-full items-center gap-1">
            <FolderIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{locationLabel}</span>
          </span>
        </DetailRow>
        {clip.domain && <DetailRow label="Domain">{clip.domain}</DetailRow>}
        {clip.published_date && <DetailRow label="Published">{clip.published_date}</DetailRow>}
        <DetailRow label={owned ? "Saved" : "Shared"}>
          <span className="tabular-nums">{formatDateTime(clip.created_at)}</span>
        </DetailRow>
      </dl>
    </InspectorFrame>
  );
}
