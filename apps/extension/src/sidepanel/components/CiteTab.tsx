import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Download, RotateCcw } from 'lucide-react';
import {
  buildBibtexFilename,
  CITATION_STYLES,
  formatAllCitations,
  type CitationInput,
} from '../../extract/citations';
import type { CitationStyle } from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';

interface CiteTabProps {
  pageData: ExtractedPageData | null;
  restricted: boolean;
}

interface EditableCitationFields {
  title: string;
  author: string;
  publishedDate: string;
  journalOrSite: string;
  isJournal: boolean;
  doi: string;
  url: string;
  accessDate: string;
  domain: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fieldsFromPageData(pageData: ExtractedPageData | null): EditableCitationFields {
  const accessDate = todayIso();
  if (!pageData) {
    return {
      title: '',
      author: '',
      publishedDate: '',
      journalOrSite: '',
      isJournal: false,
      doi: '',
      url: '',
      accessDate,
      domain: '',
      volume: '',
      issue: '',
      pages: '',
      publisher: '',
    };
  }

  const academic = pageData.academic;
  const author =
    academic?.authors && academic.authors.length > 0
      ? academic.authors.join('; ')
      : pageData.metadata.author || '';
  const publishedDate =
    academic?.publicationDate ||
    (academic?.publicationYear ? String(academic.publicationYear) : '') ||
    pageData.metadata.publishedDate ||
    '';
  const hasJournal = Boolean(academic?.journal);
  const journalOrSite = academic?.journal || pageData.metadata.siteName || '';

  return {
    title: pageData.title || '',
    author,
    publishedDate,
    journalOrSite,
    isJournal: hasJournal,
    doi: academic?.doi || '',
    url: pageData.canonicalUrl || pageData.url || '',
    accessDate,
    domain: pageData.metadata.domain || '',
    volume: academic?.volume || '',
    issue: academic?.issue || '',
    pages: academic?.pages || '',
    publisher: academic?.publisher || '',
  };
}

export function CiteTab({ pageData, restricted }: CiteTabProps) {
  const [style, setStyle] = useState<CitationStyle>('apa');
  const [fields, setFields] = useState<EditableCitationFields>(() => fieldsFromPageData(pageData));
  const [edited, setEdited] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Auto-refresh metadata whenever active tab / pageData changes (e.g., Follow mode)
  useEffect(() => {
    setFields(fieldsFromPageData(pageData));
    setEdited(false);
    setCopied(false);
  }, [pageData]);

  const citationInput = useMemo<CitationInput>(() => {
    const useJournal = fields.isJournal || Boolean(fields.doi.trim());
    return {
      url: fields.url,
      title: fields.title,
      author: fields.author,
      publishedDate: fields.publishedDate,
      accessDate: fields.accessDate,
      journal: useJournal ? fields.journalOrSite : undefined,
      siteName: useJournal ? undefined : fields.journalOrSite,
      domain: fields.domain,
      doi: fields.doi,
      volume: fields.volume || undefined,
      issue: fields.issue || undefined,
      pages: fields.pages || undefined,
      publisher: fields.publisher || undefined,
    };
  }, [fields]);

  const allCitations = useMemo(() => formatAllCitations(citationInput), [citationInput]);
  const currentCitation = allCitations[style];

  const updateField = <K extends keyof EditableCitationFields>(
    key: K,
    value: EditableCitationFields[K]
  ) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    setEdited(true);
    setCopied(false);
  };

  const handleReset = () => {
    setFields(fieldsFromPageData(pageData));
    setEdited(false);
    setCopied(false);
  };

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(currentCitation);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write may fail if document is unfocused
    }
  }, [currentCitation]);

  const handleDownloadBib = useCallback(() => {
    const blob = new Blob([allCitations.bibtex], { type: 'application/x-bibtex;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = buildBibtexFilename(fields.title || 'citation');
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }, [allCitations.bibtex, fields.title]);

  const hasContent = Boolean(fields.title.trim() || fields.url.trim());

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-3.5 py-3">
      {restricted && !hasContent ? (
        <div className="mb-3 rounded-lg border border-dashed border-border px-3 py-4 text-center">
          <p className="text-xs font-medium text-foreground">No page metadata to cite</p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
            Open an article or paper tab to generate a citation automatically, or fill in metadata
            manually below.
          </p>
        </div>
      ) : null}

      {/* Style pills */}
      <div className="space-y-3">
        <div
          role="radiogroup"
          aria-label="Citation style"
          className="flex flex-wrap gap-1.5"
        >
          {CITATION_STYLES.map((item) => {
            const active = style === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setStyle(item.id);
                  setCopied(false);
                }}
                className={`rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card text-foreground hover:bg-accent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Live citation preview */}
        {hasContent && (
          <>
            <div className="rounded-lg border border-border bg-card p-3">
              <pre
                data-testid="citation-preview"
                className={`m-0 whitespace-pre-wrap break-words leading-relaxed text-foreground select-all ${
                  style === 'bibtex' ? 'font-mono text-[11.5px]' : 'font-sans text-[12.5px]'
                }`}
              >
                {currentCitation}
              </pre>
            </div>

            {/* Primary actions: Copy + Download .bib */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                {copied ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>Copy Citation</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadBib}
                title="Download BibTeX (.bib)"
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>.bib</span>
              </button>
            </div>
          </>
        )}

        {/* Collapsible Edit metadata drawer */}
        <div className="border-t border-border pt-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-expanded={drawerOpen}
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {drawerOpen ? (
                <ChevronDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5" aria-hidden="true" />
              )}
              <span>Edit metadata</span>
            </button>

            {edited && pageData && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <RotateCcw className="size-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {drawerOpen && (
            <div className="mt-2.5 space-y-2.5">
              <div className="space-y-1">
                <label htmlFor="cite-title" className="block text-[11px] font-medium text-muted-foreground">
                  Title
                </label>
                <input
                  id="cite-title"
                  type="text"
                  value={fields.title}
                  onChange={(e) => updateField('title', e.target.value)}
                  placeholder="Paper or article title"
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="cite-authors" className="block text-[11px] font-medium text-muted-foreground">
                  Authors
                </label>
                <input
                  id="cite-authors"
                  type="text"
                  value={fields.author}
                  onChange={(e) => updateField('author', e.target.value)}
                  placeholder="First Last; Second Author"
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label htmlFor="cite-date" className="block text-[11px] font-medium text-muted-foreground">
                    Date / Year
                  </label>
                  <input
                    id="cite-date"
                    type="text"
                    value={fields.publishedDate}
                    onChange={(e) => updateField('publishedDate', e.target.value)}
                    placeholder="2025-03-14 or 2025"
                    className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="cite-access" className="block text-[11px] font-medium text-muted-foreground">
                    Access Date
                  </label>
                  <input
                    id="cite-access"
                    type="date"
                    value={fields.accessDate}
                    onChange={(e) => updateField('accessDate', e.target.value)}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label htmlFor="cite-venue" className="block text-[11px] font-medium text-muted-foreground">
                    Journal / Site
                  </label>
                  <input
                    id="cite-venue"
                    type="text"
                    value={fields.journalOrSite}
                    onChange={(e) => updateField('journalOrSite', e.target.value)}
                    placeholder="Nature or Lil'Log"
                    className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="cite-doi" className="block text-[11px] font-medium text-muted-foreground">
                    DOI
                  </label>
                  <input
                    id="cite-doi"
                    type="text"
                    value={fields.doi}
                    onChange={(e) => updateField('doi', e.target.value)}
                    placeholder="10.1000/xyz123"
                    className="h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="cite-url" className="block text-[11px] font-medium text-muted-foreground">
                  URL
                </label>
                <input
                  id="cite-url"
                  type="url"
                  value={fields.url}
                  onChange={(e) => updateField('url', e.target.value)}
                  placeholder="https://..."
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
