import type { Document, Folder, WebClip } from "../../lib/api";
import type { FilterType, Row, SelectionItem, SortDirection, SortField, ViewMode } from "./types";

export const VIEW_LABELS: Record<ViewMode, string> = {
  all: "All Papers",
  home: "My Library",
  "shared-with-me": "Shared with me",
  webclips: "Web Clips",
};

export function rowKey(row: Row): string {
  if (row.kind === "folder") return `folder:${row.folder.id}`;
  if (row.kind === "doc") return `doc:${row.doc.id}`;
  return `webclip:${row.clip.id}`;
}

export function selectionItemFromRow(row: Row): SelectionItem {
  if (row.kind === "folder") return { kind: "folder", id: row.folder.id };
  if (row.kind === "doc") return { kind: "doc", id: row.doc.id };
  return { kind: "webclip", id: row.clip.id };
}

export function rowsEqual(a: Row | null, b: Row | null): boolean {
  if (!a || !b) return false;
  return rowKey(a) === rowKey(b);
}

export function isItemOwner(item: Pick<Folder | Document, "my_role">): boolean {
  return !item.my_role || item.my_role === "owner";
}

export function isItemShared(item: Pick<Folder | Document, "is_shared" | "my_role">): boolean {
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

export function filterAndSortRows(params: {
  folders: Folder[];
  docs: Document[];
  webclips: WebClip[];
  query: string;
  filterType: FilterType;
  sortField: SortField;
  sortDirection: SortDirection;
  viewMode: ViewMode;
  nowMs?: number;
}): Row[] {
  const {
    folders,
    docs,
    webclips,
    query,
    filterType,
    sortField,
    sortDirection,
    viewMode,
    nowMs = Date.now(),
  } = params;
  const qx = query.trim().toLowerCase();
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const dir = sortDirection === "asc" ? 1 : -1;

  // Folders: hidden in flat views (`all`, `webclips`) and doc/webclip-only filters.
  let filteredFolders: Folder[] = [];
  if (viewMode !== "all" && viewMode !== "webclips" && filterType !== "documents" && filterType !== "webclips") {
    filteredFolders = folders.filter((f) => {
      if (qx && !f.name.toLowerCase().includes(qx)) return false;
      if (filterType === "shared" && !isItemShared(f)) return false;
      if (filterType === "recent") {
        const ts = f.created_at ? Date.parse(f.created_at) : 0;
        if (!Number.isFinite(ts) || ts < sevenDaysAgoMs) return false;
      }
      return true;
    });
  }
  const folderRows: Row[] = [...filteredFolders]
    .sort((a, b) => {
      if (sortField === "date_added") {
        return (Date.parse(a.created_at) - Date.parse(b.created_at)) * dir;
      }
      return a.name.localeCompare(b.name) * dir;
    })
    .map((folder) => ({ kind: "folder", folder }));

  // Documents: live-filter across title, filename, author, and year.
  let filteredDocs: Document[] = [];
  if (viewMode !== "webclips" && filterType !== "webclips") {
    filteredDocs = docs.filter((d) => {
      if (qx) {
        const haystack = [
          d.extracted_title,
          d.title,
          d.author,
          d.publication_year != null ? String(d.publication_year) : "",
          d.journal,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qx)) return false;
      }
      if (filterType === "shared" && !isItemShared(d)) return false;
      if (filterType === "recent") {
        const ts = d.created_at ? Date.parse(d.created_at) : 0;
        if (!Number.isFinite(ts) || ts < sevenDaysAgoMs) return false;
      }
      return true;
    });
  }

  // Web clips
  let filteredWebclips: WebClip[] = [];
  if ((viewMode === "all" || viewMode === "webclips") && filterType !== "documents" && filterType !== "shared") {
    filteredWebclips = webclips.filter((clip) => {
      if (qx) {
        const haystack = [clip.title, clip.domain, clip.author, clip.url]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qx)) return false;
      }
      if (filterType === "recent") {
        const ts = clip.created_at ? Date.parse(clip.created_at) : 0;
        if (!Number.isFinite(ts) || ts < sevenDaysAgoMs) return false;
      }
      return true;
    });
  }

  const contentRows: Row[] = [
    ...filteredDocs.map((doc): Row => ({ kind: "doc", doc })),
    ...filteredWebclips.map((clip): Row => ({ kind: "webclip", clip })),
  ];

  const getTitle = (row: Row) =>
    row.kind === "doc"
      ? row.doc.extracted_title || row.doc.title || ""
      : row.kind === "webclip"
        ? row.clip.title || ""
        : row.folder.name;

  const getAuthor = (row: Row) =>
    row.kind === "doc" ? row.doc.author || "" : row.kind === "webclip" ? row.clip.author || "" : "";

  const getYear = (row: Row) => (row.kind === "doc" ? row.doc.publication_year || 0 : 0);

  const getDomain = (row: Row) => (row.kind === "webclip" ? row.clip.domain || "" : "");

  const getDate = (row: Row) => {
    const iso =
      row.kind === "doc"
        ? row.doc.created_at
        : row.kind === "webclip"
          ? row.clip.created_at
          : row.folder.created_at;
    const ts = iso ? Date.parse(iso) : 0;
    return Number.isFinite(ts) ? ts : 0;
  };

  contentRows.sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case "title":
        cmp = getTitle(a).localeCompare(getTitle(b));
        break;
      case "author":
        cmp = getAuthor(a).localeCompare(getAuthor(b)) || getTitle(a).localeCompare(getTitle(b));
        break;
      case "year":
        cmp = getYear(a) - getYear(b) || getTitle(a).localeCompare(getTitle(b));
        break;
      case "domain":
        cmp = getDomain(a).localeCompare(getDomain(b)) || getTitle(a).localeCompare(getTitle(b));
        break;
      case "date_added":
        cmp = getDate(a) - getDate(b);
        break;
    }
    return cmp * dir;
  });

  return [...folderRows, ...contentRows];
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}
