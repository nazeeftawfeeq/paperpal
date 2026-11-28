import { useState, useEffect, useCallback } from 'react';
import { X, Copy, Download, CheckCircle } from 'lucide-react';
import { getCitation } from '../../lib/api';
import type { CitationStyle, Document } from '../../lib/api';
import { useMobile } from '../../hooks/useMobile';

interface CitationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: Document;
}

interface CitationStyleOption {
  value: CitationStyle;
  label: string;
}

const CITATION_STYLES: CitationStyleOption[] = [
  { value: 'apa', label: 'APA (7th edition)' },
  { value: 'mla', label: 'MLA (9th edition)' },
  { value: 'chicago', label: 'Chicago (17th edition)' },
  { value: 'ieee', label: 'IEEE' },
  { value: 'harvard', label: 'Harvard' },
  { value: 'bibtex', label: 'BibTeX' },
];

export function CitationsModal({ isOpen, onClose, document: doc }: CitationsModalProps) {
  const { isMobile } = useMobile();
  const [selectedStyle, setSelectedStyle] = useState<CitationStyle>('apa');
  const [citation, setCitation] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const fetchCitation = useCallback(async (style: CitationStyle) => {
    setLoading(true);
    setError(null);
    try {
      const response = await getCitation(doc.id, style);
      setCitation(response.citation);
    } catch (err) {
      console.error('Failed to fetch citation:', err);
      setError('Unable to generate citation. Some metadata may be missing.');
    } finally {
      setLoading(false);
    }
  }, [doc.id]);

  // Fetch citation when modal opens or style changes
  useEffect(() => {
    if (isOpen) {
      fetchCitation(selectedStyle);
    }
  }, [isOpen, selectedStyle, fetchCitation]);

  // Reset copied state after 2 seconds
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [copied]);

  const handleCopyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(citation);
      setCopied(true);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
    }
  };

  const handleDownloadBib = () => {
    if (selectedStyle !== 'bibtex') return;

    const blob = new Blob([citation], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement('a');
    a.href = url;
    a.download = `${doc.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.bib`;
    window.document.body.appendChild(a);
    a.click();
    window.document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  if (!isOpen) return null;

  const title = doc.extracted_title || doc.title;
  const author = doc.author;
  const year = doc.publication_year;
  const doi = doc.doi;
  const journal = doc.journal;
  const publisher = doc.publisher;

  // Mobile: Full-screen modal
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100"
          style={{
            backgroundColor: "rgba(0,0,0,0.5)",
            zIndex: 1060,
          }}
          onClick={onClose}
        />

        {/* Full-screen modal */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100 bg-body d-flex flex-column"
          style={{
            zIndex: 1061,
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            className="d-flex align-items-center justify-content-between px-3 py-3"
            style={{ borderBottom: "1px solid #e9ecef" }}
          >
            <button
              className="btn btn-sm p-0"
              onClick={onClose}
              style={{
                background: "none",
                border: "none",
                color: "var(--bs-secondary-color)",
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={20} />
            </button>
            <h6 className="mb-0" style={{ fontSize: "1rem", fontWeight: 600 }}>
              Citations
            </h6>
            <div style={{ width: "32px" }} />
          </div>

          {/* Scrollable Content */}
          <div className="flex-fill overflow-auto px-3 py-3">
            {/* Document Information Card */}
            <div className="mb-4">
              <h6 className="fw-semibold mb-2" style={{ fontSize: "0.95rem" }}>
                Document Information
              </h6>
              <div className="bg-body-tertiary rounded-3 p-3">
                <div className="mb-2">
                  <strong style={{ fontSize: "0.875rem" }}>Title:</strong>{' '}
                  <span className="text-muted" style={{ fontSize: "0.875rem" }}>{title}</span>
                </div>
                {author && (
                  <div className="mb-2">
                    <strong style={{ fontSize: "0.875rem" }}>Author(s):</strong>{' '}
                    <span className="text-muted" style={{ fontSize: "0.875rem" }}>{author}</span>
                  </div>
                )}
                {year && (
                  <div className="mb-2">
                    <strong style={{ fontSize: "0.875rem" }}>Year:</strong>{' '}
                    <span className="text-muted" style={{ fontSize: "0.875rem" }}>{year}</span>
                  </div>
                )}
                {doi && (
                  <div className="mb-2">
                    <strong style={{ fontSize: "0.875rem" }}>DOI:</strong>{' '}
                    <span className="text-muted" style={{ fontSize: "0.875rem", wordBreak: "break-all" }}>{doi}</span>
                  </div>
                )}
                {journal && (
                  <div className="mb-2">
                    <strong style={{ fontSize: "0.875rem" }}>Journal:</strong>{' '}
                    <span className="text-muted" style={{ fontSize: "0.875rem" }}>{journal}</span>
                  </div>
                )}
                {publisher && (
                  <div className="mb-2">
                    <strong style={{ fontSize: "0.875rem" }}>Publisher:</strong>{' '}
                    <span className="text-muted" style={{ fontSize: "0.875rem" }}>{publisher}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Citation Style Selector */}
            <div className="mb-3">
              <label htmlFor="citation-style" className="form-label fw-semibold" style={{ fontSize: "0.875rem" }}>
                Citation Style
              </label>
              <select
                id="citation-style"
                className="form-select"
                value={selectedStyle}
                onChange={(e) => setSelectedStyle(e.target.value as CitationStyle)}
                style={{ fontSize: "0.9375rem", padding: "10px" }}
              >
                {CITATION_STYLES.map((style) => (
                  <option key={style.value} value={style.value}>
                    {style.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Citation Preview */}
            <div className="mb-3">
              <label className="form-label fw-semibold" style={{ fontSize: "0.875rem" }}>Preview</label>
              <div
                className={`border rounded-3 p-3 ${error ? 'border-danger' : ''}`}
                style={{
                  minHeight: '120px',
                  fontFamily: 'monospace',
                  fontSize: '0.875rem',
                  backgroundColor: error ? "var(--bs-danger-bg-subtle)" : "var(--bs-tertiary-bg)",
                }}
              >
                {loading && (
                  <div className="text-center text-muted">
                    <div className="spinner-border spinner-border-sm me-2" role="status">
                      <span className="visually-hidden">Loading...</span>
                    </div>
                    Generating citation...
                  </div>
                )}
                {error && (
                  <div className="text-danger">
                    <p className="mb-0" style={{ fontSize: "0.875rem" }}>{error}</p>
                  </div>
                )}
                {!loading && !error && citation && (
                  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {citation}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div
            className="d-flex flex-column gap-2 px-3 py-3"
            style={{ borderTop: "1px solid #e9ecef" }}
          >
            <button
              onClick={handleCopyToClipboard}
              className="btn btn-primary w-100 d-flex align-items-center justify-content-center gap-2"
              disabled={loading || !!error || !citation}
              style={{
                fontSize: "0.9375rem",
                padding: "12px",
                borderRadius: "12px",
                fontWeight: 600,
              }}
            >
              {copied ? (
                <>
                  <CheckCircle size={18} />
                  Copied!
                </>
              ) : (
                <>
                  <Copy size={18} />
                  Copy to Clipboard
                </>
              )}
            </button>
            {selectedStyle === 'bibtex' && (
              <button
                onClick={handleDownloadBib}
                className="btn btn-outline-secondary w-100 d-flex align-items-center justify-content-center gap-2"
                disabled={loading || !!error || !citation}
                style={{
                  fontSize: "0.9375rem",
                  padding: "12px",
                  borderRadius: "12px",
                }}
              >
                <Download size={18} />
                Download .bib
              </button>
            )}
          </div>
        </div>
      </>
    );
  }

  // Desktop: Centered modal
  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        backdropFilter: 'blur(2px)',
        zIndex: 1060,
      }}
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="citations-modal-title"
    >
      <div
        className="bg-body rounded-4 shadow-lg border overflow-hidden"
        style={{
          width: '90%',
          maxWidth: '600px',
          maxHeight: '80vh',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="d-flex justify-content-between align-items-center p-3 border-bottom">
          <h5 className="mb-0 fw-bold" id="citations-modal-title">
            Citations
          </h5>
          <button
            onClick={onClose}
            className="btn btn-sm btn-light border-0"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-3" style={{ overflowY: 'auto', flex: 1 }}>
          {/* Document Information Card */}
          <div className="mb-4">
            <h6 className="fw-semibold mb-2">Document Information</h6>
            <div className="bg-body-tertiary rounded-3 p-3">
              <div className="mb-2">
                <strong>Title:</strong>{' '}
                <span className="text-muted">{title}</span>
              </div>
              {author && (
                <div className="mb-2">
                  <strong>Author(s):</strong>{' '}
                  <span className="text-muted">{author}</span>
                </div>
              )}
              {year && (
                <div className="mb-2">
                  <strong>Year:</strong>{' '}
                  <span className="text-muted">{year}</span>
                </div>
              )}
              {doi && (
                <div className="mb-2">
                  <strong>DOI:</strong>{' '}
                  <span className="text-muted">{doi}</span>
                </div>
              )}
              {journal && (
                <div className="mb-2">
                  <strong>Journal:</strong>{' '}
                  <span className="text-muted">{journal}</span>
                </div>
              )}
              {publisher && (
                <div className="mb-2">
                  <strong>Publisher:</strong>{' '}
                  <span className="text-muted">{publisher}</span>
                </div>
              )}
            </div>
          </div>

          {/* Citation Style Selector */}
          <div className="mb-3">
            <label htmlFor="citation-style" className="form-label fw-semibold">
              Citation Style
            </label>
            <select
              id="citation-style"
              className="form-select"
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value as CitationStyle)}
            >
              {CITATION_STYLES.map((style) => (
                <option key={style.value} value={style.value}>
                  {style.label}
                </option>
              ))}
            </select>
          </div>

          {/* Citation Preview */}
          <div className="mb-3">
            <label className="form-label fw-semibold">Preview</label>
            <div
              className={`border rounded-3 p-3 ${error ? 'border-danger' : ''}`}
              style={{
                minHeight: '100px',
                fontFamily: 'monospace',
                fontSize: '0.9rem',
                backgroundColor: error ? "var(--bs-danger-bg-subtle)" : '#fff',
              }}
            >
              {loading && (
                <div className="text-center text-muted">
                  <div className="spinner-border spinner-border-sm me-2" role="status">
                    <span className="visually-hidden">Loading...</span>
                  </div>
                  Generating citation...
                </div>
              )}
              {error && (
                <div className="text-danger">
                  <p className="mb-0">{error}</p>
                </div>
              )}
              {!loading && !error && citation && (
                <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {citation}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="d-flex justify-content-end gap-2 p-3 border-top">
          {selectedStyle === 'bibtex' && (
            <button
              onClick={handleDownloadBib}
              className="btn btn-outline-secondary"
              disabled={loading || !!error || !citation}
            >
              <Download size={18} className="me-2" />
              Download .bib
            </button>
          )}
          <button
            onClick={handleCopyToClipboard}
            className="btn btn-primary"
            disabled={loading || !!error || !citation}
          >
            {copied ? (
              <>
                <CheckCircle size={18} className="me-2" />
                Copied!
              </>
            ) : (
              <>
                <Copy size={18} className="me-2" />
                Copy to Clipboard
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
