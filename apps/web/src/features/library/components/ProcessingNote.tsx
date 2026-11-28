import { useState } from "react";
import { Info } from "lucide-react";

import { apiErrorMessage, retryDocumentProcessing, type Document } from "../../../lib/api";

/**
 * What processing left out of a completed document on purpose (`processing_note`: pages past
 * MAX_PAGES_PER_DOC, the OCR quota, AI paused). When the AI steps were skipped (`ai_skipped`),
 * the owner can run them again once AI is back.
 */
export function ProcessingNote({ doc, onRetried }: { doc: Document; onRetried?: (doc: Document) => void }) {
  const [busy, setBusy] = useState(false);
  if (doc.processing_status !== "completed" || !doc.processing_note) return null;
  const canRetry = Boolean(doc.ai_skipped) && doc.my_role === "owner";

  const retry = async () => {
    setBusy(true);
    try {
      await retryDocumentProcessing(doc.id);
      onRetried?.(doc);
    } catch (e) {
      alert(apiErrorMessage(e, "Failed to retry processing. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="alert alert-warning mb-3" role="status" style={{ fontSize: "0.875rem", padding: "0.75rem" }}>
      <div className="d-flex align-items-start gap-2">
        <Info size={16} className="flex-shrink-0" style={{ marginTop: 2 }} aria-hidden />
        <span>{doc.processing_note}</span>
      </div>
      {canRetry && (
        <button type="button" className="btn btn-sm btn-outline-secondary mt-2" disabled={busy} onClick={() => void retry()}>
          {busy ? "Retrying…" : "Retry processing"}
        </button>
      )}
    </div>
  );
}
