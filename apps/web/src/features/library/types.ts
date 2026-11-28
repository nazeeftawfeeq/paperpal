import type { Document, Folder, WebClip } from "../../lib/api";

export type ViewMode = "all" | "home" | "shared-with-me" | "webclips";

export type FilterType = "all" | "recent" | "documents" | "shared" | "webclips";

export type SortField = "title" | "author" | "year" | "date_added" | "domain";

export type SortDirection = "asc" | "desc";

export type SearchMode = "filter" | "semantic";

export type Row =
  | { kind: "folder"; folder: Folder }
  | { kind: "doc"; doc: Document }
  | { kind: "webclip"; clip: WebClip };

export type SelectionItem = { kind: "doc" | "folder" | "webclip"; id: number };

export interface FolderTreeNode {
  folder: Folder;
  children: FolderTreeNode[];
  loaded: boolean;
}

export interface ConfirmPrompt {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: "destructive" | "default";
  onConfirm: () => Promise<void>;
}
