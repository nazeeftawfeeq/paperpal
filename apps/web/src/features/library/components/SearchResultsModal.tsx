import { X, FileText, Folder as FolderIcon, Globe } from "lucide-react";
import type { CombinedSearchResult } from "../../../lib/api";

type Props = {
  open: boolean;
  query: string;
  results: CombinedSearchResult[];
  onClose: () => void;
  onOpenDocument: (docId: number) => void;
};

export default function SearchResultsModal({
  open,
  query,
  results,
  onClose,
  onOpenDocument,
}: Props) {
  if (!open) return null;

  const handleBackdropClick = () => {
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    }
  };

  const formatSimilarity = (score: number) => {
    return `${Math.round(score * 100)}%`;
  };

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
      onClick={handleBackdropClick}
      onKeyDown={handleKeyDown}
      tabIndex={-1}
    >
      <div
        className="bg-white rounded-3 shadow"
        style={{ width: 700, maxWidth: "92vw", maxHeight: "85vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="d-flex align-items-center justify-content-between p-3 border-bottom"
          style={{ backgroundColor: "#f8f9fa" }}
        >
          <div>
            <h5 className="mb-1" style={{ fontSize: "1rem", fontWeight: 600 }}>
              Search Results
            </h5>
            <p className="mb-0 text-muted" style={{ fontSize: "0.875rem" }}>
              {results.length} {results.length === 1 ? "result" : "results"} for "{query}"
            </p>
          </div>
          <button
            onClick={onClose}
            className="btn btn-sm p-0 border-0 bg-transparent"
            style={{ width: 28, height: 28 }}
            title="Close"
          >
            <X size={20} color="#6c757d" />
          </button>
        </div>

        {/* Results List */}
        <div className="p-3" style={{ maxHeight: "calc(85vh - 80px)", overflowY: "auto" }}>
          {results.length === 0 ? (
            <div className="text-center py-5">
              <p className="text-muted mb-0">No results found for "{query}"</p>
              <p className="text-muted small mt-2">
                Try different keywords or check if documents have been processed
              </p>
            </div>
          ) : (
            <div className="d-flex flex-column gap-3">
              {results.map((result) => (
                <div
                  key={`${result.type}-${result.id}`}
                  className="border rounded p-3"
                  style={{ backgroundColor: "#fff" }}
                >
                  {/* Document/WebClip Title and Similarity */}
                  <div className="d-flex align-items-start justify-content-between gap-2 mb-2">
                    <div className="d-flex align-items-start gap-2 flex-grow-1" style={{ minWidth: 0 }}>
                      {result.type === 'document' ? (
                        <FileText size={18} className="mt-1 flex-shrink-0" color="#0d6efd" />
                      ) : (
                        <Globe size={18} className="mt-1 flex-shrink-0" color="#17a2b8" />
                      )}
                      <div className="flex-grow-1" style={{ minWidth: 0 }}>
                        <div className="d-flex align-items-center gap-2 mb-1">
                          <h6
                            className="mb-0"
                            style={{
                              fontSize: "0.9375rem",
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              wordBreak: "break-word"
                            }}
                          >
                            {result.extracted_title || result.title}
                          </h6>
                          {result.type === 'web_clip' && (
                            <span
                              className="badge bg-info text-white flex-shrink-0"
                              style={{ fontSize: "0.65rem" }}
                            >
                              Web Clip
                            </span>
                          )}
                        </div>
                        {result.type === 'document' && result.folder_path && (
                          <div className="d-flex align-items-center gap-1 text-muted small mb-1">
                            <FolderIcon size={12} className="flex-shrink-0" />
                            <span className="text-truncate">{result.folder_path}</span>
                          </div>
                        )}
                        {result.type === 'web_clip' && result.domain && (
                          <div className="text-muted small mb-1">
                            <span>{result.domain}</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <div
                      className="badge bg-primary flex-shrink-0"
                      style={{ fontSize: "0.75rem", alignSelf: "flex-start" }}
                    >
                      {formatSimilarity(result.similarity_score)} match
                    </div>
                  </div>

                  {/* Matching Chunks */}
                  {result.matching_chunks && result.matching_chunks.length > 0 && (
                    <div className="mb-2">
                      {result.matching_chunks.map((chunk, idx) => (
                        <div
                          key={idx}
                          className="p-2 mb-2 rounded position-relative"
                          style={{
                            backgroundColor: "#f8f9fa",
                            fontSize: "0.8125rem",
                            lineHeight: "1.5",
                            color: "#495057",
                          }}
                        >
                          {result.type === 'document' && chunk.page_number !== undefined && (
                            <div className="d-flex justify-content-between align-items-start mb-1">
                              <span className="badge bg-secondary" style={{ fontSize: "0.7rem" }}>
                                Page {chunk.page_number + 1}
                              </span>
                            </div>
                          )}
                          {chunk.text}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Metadata */}
                  <div className="d-flex align-items-center justify-content-between">
                    <div className="text-muted small">
                      {result.author && <span>{result.author}</span>}
                      {result.author && result.publication_year && <span> • </span>}
                      {result.publication_year && <span>{result.publication_year}</span>}
                      {(result.author || result.publication_year) && result.page_count && result.page_count > 0 && (
                        <span> • </span>
                      )}
                      {result.page_count && result.page_count > 0 && (
                        <span>{result.page_count} pages</span>
                      )}
                      {result.type === 'web_clip' && (
                        <span className="text-truncate" style={{ maxWidth: '300px' }}>
                          {new Date(result.created_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    {result.type === 'document' ? (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onOpenDocument(result.id);
                        }}
                        style={{ fontSize: "0.8125rem" }}
                      >
                        Open
                      </button>
                    ) : (
                      <button
                        className="btn btn-sm btn-info text-white"
                        onClick={() => {
                          if (result.url) {
                            window.open(result.url, '_blank');
                          }
                        }}
                        style={{ fontSize: "0.8125rem" }}
                      >
                        Open URL
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
