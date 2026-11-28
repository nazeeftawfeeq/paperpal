import { useState } from "react";
import { Info, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../../components/ui/button";
import { apiErrorMessage, retryDocumentProcessing, type Document } from "../../../lib/api";

/**
 * What processing left out of a completed document on purpose (`processing_note`: pages past
 * MAX_PAGES_PER_DOC, the OCR quota, AI paused). When the AI steps were skipped (`ai_skipped`),
 * the owner can run them again once AI is back.
 */
export function ProcessingNote({
  doc,
  onRetried,
}: {
  doc: Document;
  onRetried?: (doc: Document) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (doc.processing_status !== "completed" || !doc.processing_note) return null;
  const canRetry = Boolean(doc.ai_skipped) && doc.my_role === "owner";

  const retry = async () => {
    setBusy(true);
    try {
      await retryDocumentProcessing(doc.id);
      toast.success("Queued document for reprocessing");
      onRetried?.(doc);
    } catch (e) {
      toast.error(apiErrorMessage(e, "Failed to retry processing. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="tw:rounded-lg tw:border tw:border-amber-500/30 tw:bg-amber-500/10 tw:p-3 tw:text-xs tw:leading-relaxed tw:text-foreground"
    >
      <div className="tw:flex tw:items-start tw:gap-2">
        <Info className="tw:mt-0.5 tw:size-3.5 tw:shrink-0 tw:text-amber-600 tw:dark:text-amber-400" aria-hidden />
        <span>{doc.processing_note}</span>
      </div>
      {canRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void retry()}
          className="pp-compact tw:mt-2.5 tw:h-7 tw:px-2.5 tw:text-xs"
        >
          {busy ? (
            <Loader2 className="tw:size-3 tw:animate-spin" aria-hidden />
          ) : (
            <RotateCw className="tw:size-3" aria-hidden />
          )}
          {busy ? "Retrying…" : "Retry processing"}
        </Button>
      )}
    </div>
  );
}
