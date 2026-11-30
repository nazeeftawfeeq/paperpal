import type { Document, Folder, IndexDocument, IndexFolder } from "../../lib/api";
import type { LibraryRow } from "./types";

export function rowKey(row: LibraryRow): string {
  if (row.kind === "folder") return `folder:${row.folder.id}`;
  if (row.kind === "doc") return `doc:${row.doc.id}`;
  return `webclip:${row.clip.id}`;
}

export function rowsEqual(a: LibraryRow | null, b: LibraryRow | null): boolean {
  if (!a || !b) return false;
  return rowKey(a) === rowKey(b);
}

export function isItemOwner(item: Pick<Folder | Document | IndexFolder | IndexDocument, "my_role">): boolean {
  return !item.my_role || item.my_role === "owner";
}

export function isItemShared(
  item: Pick<Folder | Document | IndexFolder | IndexDocument, "is_shared" | "my_role">,
): boolean {
  return Boolean(item.is_shared || (item.my_role && item.my_role !== "owner"));
}

export function ownerDisplayName(
  item: Pick<Folder | Document, "my_role" | "owner" | "owner_display_name" | "share_info">,
): string {
  if (!item.my_role || item.my_role === "owner") return "You";
  return (
    item.owner_display_name ||
    item.share_info?.shared_by_display_name ||
    item.owner ||
    item.share_info?.shared_by ||
    "Shared"
  );
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? Math.round(val) : Math.round(val * 10) / 10} ${units[idx]}`;
}

export function formatRelativeDate(iso: string, nowMs: number = Date.now()): string {
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return "";
  const diffDays = Math.floor(Math.max(0, nowMs - ts) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Compact relative time for reading continuity ("Just now", "25m ago", "2h ago", "Yesterday", "3d ago"). */
export function formatShortRelativeTime(iso: string, nowMs: number = Date.now()): string {
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return "";
  const diffMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  const nowYear = new Date(nowMs).getFullYear();
  return date.toLocaleDateString(
    undefined,
    date.getFullYear() === nowYear
      ? { month: "short", day: "numeric" }
      : { month: "short", day: "numeric", year: "numeric" },
  );
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function processingStatusLabel(status: Document["processing_status"]): string {
  switch (status) {
    case "pending":
      return "Queued";
    case "extracting":
      return "Extracting text";
    case "ocr":
      return "Running OCR";
    case "metadata":
      return "Extracting metadata";
    case "summarizing":
      return "Summarizing";
    case "embeddings":
      return "Indexing";
    case "completed":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return "Processing";
  }
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/**
 * Shorten long comma/semicolon-separated author lists for compact list rows
 * ("John Jumper, Richard Evans, Alexander Pritzel, ... et al." -> "John Jumper, Richard Evans et al.").
 * Leaves 1–2 author strings and single-entry consortium/et al. strings untouched.
 */
export function formatShortAuthors(raw: string | null | undefined, maxAuthors = 2): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const sep = trimmed.includes(";") ? ";" : ",";
  const parts = trimmed
    .split(sep)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= maxAuthors) return trimmed;
  const lead = parts.slice(0, maxAuthors).join(", ");
  return /\bet\s+al\.?/i.test(lead) ? lead : `${lead} et al.`;
}

/**
 * Lightweight fallback adapter from `IndexDocument` to `Document` while lazy detail
 * data (`getDocument`) is loading for `InspectorPanel` or `CitationsModal`.
 */
export function indexDocToDocumentStub(doc: IndexDocument, folderPath = ""): Document {
  return {
    id: doc.id,
    title: doc.title,
    extracted_title: doc.extracted_title || undefined,
    author: doc.author || undefined,
    publication_year: doc.publication_year ?? undefined,
    journal: doc.journal || undefined,
    doi: doc.doi || undefined,
    folder: doc.folder,
    folder_path: folderPath || undefined,
    file: "",
    file_url: "",
    mime: "application/pdf",
    size_bytes: doc.size_bytes,
    page_count: doc.page_count,
    owner: doc.owner_name ?? "",
    owner_display_name: doc.owner_name ?? undefined,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    my_role: doc.my_role,
    is_shared: doc.is_shared,
    processing_status: doc.processing_status,
    ai_skipped: doc.ai_skipped,
    processing_error: doc.processing_error || undefined,
  };
}
