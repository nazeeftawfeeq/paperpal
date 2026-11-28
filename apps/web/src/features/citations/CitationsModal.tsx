import { useCallback, useEffect, useId, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Download, Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Skeleton } from "../../components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  getCitation,
  updateDocumentMetadata,
  type CitationStyle,
  type Document,
  type DocumentMetadataPatch,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";

export interface CitationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: Document;
  onDocumentUpdated?: (updated: Document) => void;
}

const CITATION_STYLES: ReadonlyArray<{ value: CitationStyle; label: string }> = [
  { value: "apa", label: "APA" },
  { value: "mla", label: "MLA" },
  { value: "chicago", label: "Chicago" },
  { value: "ieee", label: "IEEE" },
  { value: "harvard", label: "Harvard" },
  { value: "bibtex", label: "BibTeX" },
];

type MetadataFormState = {
  extracted_title: string;
  author: string;
  publication_year: string;
  doi: string;
  journal: string;
  publisher: string;
  volume: string;
  issue: string;
  pages: string;
  url: string;
};

function formFromDocument(doc: Document): MetadataFormState {
  return {
    extracted_title: doc.extracted_title ?? "",
    author: doc.author ?? "",
    publication_year: doc.publication_year != null ? String(doc.publication_year) : "",
    doi: doc.doi ?? "",
    journal: doc.journal ?? "",
    publisher: doc.publisher ?? "",
    volume: doc.volume ?? "",
    issue: doc.issue ?? "",
    pages: doc.pages ?? "",
    url: doc.url ?? "",
  };
}

export function CitationsModal({
  isOpen,
  onClose,
  document: docProp,
  onDocumentUpdated,
}: CitationsModalProps) {
  const formId = useId();
  const [currentDoc, setCurrentDoc] = useState<Document>(docProp);
  const [selectedStyle, setSelectedStyle] = useState<CitationStyle>("apa");
  const [citationsByStyle, setCitationsByStyle] = useState<Partial<Record<CitationStyle, string>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<MetadataFormState>(() => formFromDocument(docProp));
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const canEdit = currentDoc.my_role === "owner";

  // Sync with prop when opening or switching documents.
  useEffect(() => {
    setCurrentDoc(docProp);
    setForm(formFromDocument(docProp));
    setMetaError(null);
    setEditOpen(false);
    setCitationsByStyle({});
  }, [docProp]);

  const loadCitations = useCallback(async (docId: number, style: CitationStyle) => {
    setLoading(true);
    setError(null);
    try {
      const response = await getCitation(docId, style);
      setCitationsByStyle((prev) => ({
        ...prev,
        ...(response.citations ?? {}),
        [style]: response.citation,
      }));
    } catch (err) {
      setError(apiErrorMessage(err, "Unable to generate citation right now."));
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch once on open (or when switching to a style that wasn't returned in bulk).
  useEffect(() => {
    if (!isOpen) return;
    if (citationsByStyle[selectedStyle]) return;
    void loadCitations(currentDoc.id, selectedStyle);
  }, [isOpen, currentDoc.id, selectedStyle, citationsByStyle, loadCitations]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const activeCitation = citationsByStyle[selectedStyle] ?? "";
  const title = currentDoc.extracted_title || currentDoc.title;

  const handleCopy = async () => {
    if (!activeCitation) return;
    try {
      await navigator.clipboard.writeText(activeCitation);
      setCopied(true);
      toast.success("Citation copied");
    } catch {
      toast.error("Couldn't copy citation to clipboard.");
    }
  };

  const handleDownloadBib = () => {
    if (selectedStyle !== "bibtex" || !activeCitation) return;
    const blob = new Blob([activeCitation], { type: "application/x-bibtex;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement("a");
    a.href = url;
    const safeName = (title || "citation").replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").toLowerCase();
    a.download = `${safeName || "citation"}.bib`;
    window.document.body.appendChild(a);
    a.click();
    window.document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Downloaded .bib file");
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaError(null);

    const yearRaw = form.publication_year.trim();
    let parsedYear: number | null = null;
    if (yearRaw) {
      if (!/^\d{4}$/.test(yearRaw)) {
        setMetaError("Publication year must be a 4-digit year (1000–2100).");
        return;
      }
      parsedYear = Number(yearRaw);
      if (parsedYear < 1000 || parsedYear > 2100) {
        setMetaError("Publication year must be between 1000 and 2100.");
        return;
      }
    }

    const patch: DocumentMetadataPatch = {
      extracted_title: form.extracted_title.trim(),
      author: form.author.trim(),
      publication_year: parsedYear,
      doi: form.doi.trim(),
      journal: form.journal.trim(),
      publisher: form.publisher.trim(),
      volume: form.volume.trim(),
      issue: form.issue.trim(),
      pages: form.pages.trim(),
      url: form.url.trim(),
    };

    setSavingMeta(true);
    try {
      const updated = await updateDocumentMetadata(currentDoc.id, patch);
      setCurrentDoc(updated);
      setForm(formFromDocument(updated));
      onDocumentUpdated?.(updated);
      setCitationsByStyle({});
      setEditOpen(false);
      toast.success("Metadata updated");
      await loadCitations(updated.id, selectedStyle);
    } catch (err) {
      setMetaError(apiErrorMessage(err, "Couldn't save metadata. Check your fields and try again."));
    } finally {
      setSavingMeta(false);
    }
  };

  const updateField = (key: keyof MetadataFormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (metaError) setMetaError(null);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tw:sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Cite</DialogTitle>
          <DialogDescription className="tw:flex tw:items-baseline tw:gap-1.5 tw:truncate">
            <span className="tw:truncate tw:text-foreground/80">{title}</span>
            {currentDoc.publication_year && (
              <span className="tw:shrink-0 tw:tabular-nums">· {currentDoc.publication_year}</span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Segmented style tabs */}
        <Tabs
          value={selectedStyle}
          onValueChange={(val) => setSelectedStyle(val as CitationStyle)}
          className="tw:gap-3"
        >
          <div className="tw:overflow-x-auto tw:-mx-1 tw:px-1">
            <TabsList className="tw:h-auto tw:min-h-9 tw:w-full tw:min-w-max">
              {CITATION_STYLES.map((style) => (
                <TabsTrigger
                  key={style.value}
                  value={style.value}
                  className="pp-compact tw:px-2.5 tw:text-xs"
                >
                  {style.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          {/* Citation preview box */}
          <div
            className={cn(
              "tw:min-h-28 tw:rounded-lg tw:border tw:p-3.5",
              error
                ? "tw:border-destructive/40 tw:bg-destructive/5 tw:text-destructive"
                : "tw:border-border tw:bg-muted/40 tw:text-foreground",
            )}
          >
            {loading && !activeCitation ? (
              <div className="tw:space-y-2" aria-busy aria-label="Generating citation">
                <Skeleton className="tw:h-3.5 tw:w-11/12" />
                <Skeleton className="tw:h-3.5 tw:w-4/5" />
                <Skeleton className="tw:h-3.5 tw:w-3/5" />
              </div>
            ) : error ? (
              <p role="alert" className="tw:text-sm">
                {error}
              </p>
            ) : selectedStyle === "bibtex" ? (
              <pre className="tw:m-0 tw:overflow-x-auto tw:font-mono tw:text-xs tw:leading-relaxed tw:whitespace-pre-wrap tw:break-words tw:select-all">
                {activeCitation}
              </pre>
            ) : (
              <p className="tw:text-sm tw:leading-relaxed tw:whitespace-pre-wrap tw:break-words tw:select-all">
                {activeCitation}
              </p>
            )}
          </div>
        </Tabs>

        {/* Owner-only collapsible metadata editor */}
        {canEdit && (
          <div className="tw:border-t tw:border-border tw:pt-3">
            <button
              type="button"
              onClick={() => setEditOpen((v) => !v)}
              aria-expanded={editOpen}
              className="pp-compact tw:flex tw:w-full tw:items-center tw:justify-between tw:rounded-md tw:px-1 tw:py-1 tw:text-xs tw:font-medium tw:text-muted-foreground tw:transition-colors tw:hover:text-foreground"
            >
              <span className="tw:inline-flex tw:items-center tw:gap-1.5">
                <Pencil className="tw:size-3.5" aria-hidden />
                Edit metadata
              </span>
              {editOpen ? (
                <ChevronUp className="tw:size-4" aria-hidden />
              ) : (
                <ChevronDown className="tw:size-4" aria-hidden />
              )}
            </button>

            {editOpen && (
              <form
                id={formId}
                onSubmit={(e) => void handleSaveMetadata(e)}
                className="tw:mt-3 tw:grid tw:gap-3"
              >
                {metaError && (
                  <p
                    role="alert"
                    className="tw:rounded-md tw:border tw:border-destructive/30 tw:bg-destructive/5 tw:px-3 tw:py-2 tw:text-xs tw:text-destructive"
                  >
                    {metaError}
                  </p>
                )}

                <div className="tw:grid tw:gap-1">
                  <label htmlFor={`${formId}-title`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                    Title
                  </label>
                  <Input
                    id={`${formId}-title`}
                    value={form.extracted_title}
                    onChange={(e) => updateField("extracted_title", e.target.value)}
                    placeholder={currentDoc.title}
                    maxLength={500}
                    disabled={savingMeta}
                  />
                </div>

                <div className="tw:grid tw:gap-1">
                  <label htmlFor={`${formId}-author`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                    Authors
                  </label>
                  <Input
                    id={`${formId}-author`}
                    value={form.author}
                    onChange={(e) => updateField("author", e.target.value)}
                    placeholder="First Last, First Last"
                    maxLength={500}
                    disabled={savingMeta}
                  />
                </div>

                <div className="tw:grid tw:grid-cols-1 tw:gap-3 tw:sm:grid-cols-2">
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-year`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Year
                    </label>
                    <Input
                      id={`${formId}-year`}
                      inputMode="numeric"
                      value={form.publication_year}
                      onChange={(e) => updateField("publication_year", e.target.value)}
                      placeholder="2024"
                      maxLength={4}
                      className="tw:tabular-nums"
                      disabled={savingMeta}
                    />
                  </div>
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-doi`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      DOI
                    </label>
                    <Input
                      id={`${formId}-doi`}
                      value={form.doi}
                      onChange={(e) => updateField("doi", e.target.value)}
                      placeholder="10.1000/xyz123"
                      maxLength={100}
                      disabled={savingMeta}
                    />
                  </div>
                </div>

                <div className="tw:grid tw:grid-cols-1 tw:gap-3 tw:sm:grid-cols-2">
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-journal`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Journal / Venue
                    </label>
                    <Input
                      id={`${formId}-journal`}
                      value={form.journal}
                      onChange={(e) => updateField("journal", e.target.value)}
                      placeholder="Nature, NeurIPS…"
                      maxLength={300}
                      disabled={savingMeta}
                    />
                  </div>
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-publisher`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Publisher
                    </label>
                    <Input
                      id={`${formId}-publisher`}
                      value={form.publisher}
                      onChange={(e) => updateField("publisher", e.target.value)}
                      placeholder="Springer, IEEE…"
                      maxLength={300}
                      disabled={savingMeta}
                    />
                  </div>
                </div>

                <div className="tw:grid tw:grid-cols-3 tw:gap-2.5">
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-volume`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Volume
                    </label>
                    <Input
                      id={`${formId}-volume`}
                      value={form.volume}
                      onChange={(e) => updateField("volume", e.target.value)}
                      maxLength={50}
                      disabled={savingMeta}
                    />
                  </div>
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-issue`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Issue
                    </label>
                    <Input
                      id={`${formId}-issue`}
                      value={form.issue}
                      onChange={(e) => updateField("issue", e.target.value)}
                      maxLength={50}
                      disabled={savingMeta}
                    />
                  </div>
                  <div className="tw:grid tw:gap-1">
                    <label htmlFor={`${formId}-pages`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      Pages
                    </label>
                    <Input
                      id={`${formId}-pages`}
                      value={form.pages}
                      onChange={(e) => updateField("pages", e.target.value)}
                      placeholder="1–12"
                      maxLength={50}
                      disabled={savingMeta}
                    />
                  </div>
                </div>

                <div className="tw:grid tw:gap-1">
                  <label htmlFor={`${formId}-url`} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                    URL
                  </label>
                  <Input
                    id={`${formId}-url`}
                    type="url"
                    value={form.url}
                    onChange={(e) => updateField("url", e.target.value)}
                    placeholder="https://…"
                    maxLength={200}
                    disabled={savingMeta}
                  />
                </div>

                <div className="tw:flex tw:items-center tw:justify-end tw:gap-2 tw:pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingMeta}
                    onClick={() => {
                      setForm(formFromDocument(currentDoc));
                      setMetaError(null);
                      setEditOpen(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={savingMeta}>
                    {savingMeta && <Loader2 className="tw:size-3.5 tw:animate-spin" aria-hidden />}
                    {savingMeta ? "Saving…" : "Save metadata"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        <DialogFooter>
          {selectedStyle === "bibtex" && (
            <Button
              type="button"
              variant="outline"
              onClick={handleDownloadBib}
              disabled={loading || !!error || !activeCitation}
            >
              <Download className="tw:size-4" aria-hidden />
              Download .bib
            </Button>
          )}
          <Button
            type="button"
            onClick={() => void handleCopy()}
            disabled={loading || !!error || !activeCitation}
          >
            {copied ? (
              <>
                <Check className="tw:size-4" aria-hidden />
                Copied
              </>
            ) : (
              <>
                <Copy className="tw:size-4" aria-hidden />
                Copy citation
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
