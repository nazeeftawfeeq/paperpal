/** What the library says when an upload is refused or some files are skipped (library/quotas.py). */
import { apiErrorMessage } from "../../lib/errors";

export type SkippedUpload = { name: string; reason: string; code?: string };

/** Files listed at most, so the alert stays readable. */
const MAX_LISTED = 8;

/** "2 files weren't uploaded:" and each file with its reason (too large, document limit, ...). */
export function describeSkippedUploads(skipped: SkippedUpload[]): string {
  const head = skipped.length === 1 ? "1 file wasn't uploaded:" : `${skipped.length} files weren't uploaded:`;
  const lines = skipped.slice(0, MAX_LISTED).map((s) => `• ${s.name}: ${s.reason}`);
  const more = skipped.length > MAX_LISTED ? `\n…and ${skipped.length - MAX_LISTED} more.` : "";
  return `${head}\n${lines.join("\n")}${more}`;
}

/** A failed upload request: its skipped files when the server listed them, else its message. */
export function uploadErrorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { skipped?: SkippedUpload[] } } } | null)?.response?.data;
  if (Array.isArray(data?.skipped) && data.skipped.length) return describeSkippedUploads(data.skipped);
  return apiErrorMessage(error, "Upload failed. Please try again.");
}
