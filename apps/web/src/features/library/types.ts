import type { IndexDocument, IndexFolder, IndexWebClip } from "../../lib/api";

export type LibraryDensity = "comfortable" | "compact";

export type LibraryRow =
  | { kind: "folder"; folder: IndexFolder }
  | { kind: "doc"; doc: IndexDocument }
  | { kind: "webclip"; clip: IndexWebClip };

export interface ConfirmPrompt {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: "destructive" | "default";
  onConfirm: () => Promise<void>;
}
