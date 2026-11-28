import { createContext, useContext } from "react";

import type { TrackInfo, UploadItem } from "../features/library/uploads/queue";

export interface UploadBatchResult {
  /** Documents the server created (now processing). */
  created: number;
  /** Files that weren't uploaded (refused or the request failed). */
  failed: number;
}

export interface EnqueueOptions {
  /** Called synchronously right after pre-flight checks admit at least one file. */
  onAccepted?: () => void;
}

export interface UploadQueueValue {
  items: UploadItem[];
  /** Upload picked or dropped PDFs into a folder (per-file, max 3 concurrent, with pre-flight checks). */
  enqueue: (files: File[], folderId: number | null, options?: EnqueueOptions) => Promise<UploadBatchResult>;
  /** Upload a folder's PDFs in sequential `max_bulk_files` batches, recreating subfolders from `paths`. */
  enqueueFolder: (
    files: File[],
    paths: string[],
    folderId: number | null,
    options?: EnqueueOptions,
  ) => Promise<UploadBatchResult>;
  /** Queued: drop it. Uploading: abort the request. Processing: cancel_processing (deletes the document). */
  cancel: (key: string) => Promise<void>;
  /** Failed processing: retry_processing. Failed upload: send the File again, if still in memory. */
  retry: (key: string) => Promise<void>;
  /** Dismiss a finished item. */
  remove: (key: string) => void;
  /** Delete a document that failed processing (it still counts against the quotas). */
  deleteFailed: (key: string) => Promise<void>;
  clearFinished: () => void;
  /** A retry started elsewhere (inspector): update the document's item, or add one. */
  track: (docId: number, info: TrackInfo) => void;
  /** A document deleted elsewhere. */
  forget: (docId: number) => void;
  /** Called once for each item that reaches ready. Returns the unsubscribe. */
  onReady: (listener: (item: UploadItem) => void) => () => void;
  /** The tray is on screen (while none is, a ready upload shows a toast instead). Returns the unregister. */
  registerTray: () => () => void;
  /** Whether a failed upload's File is still in memory, so Retry can send it again. */
  canResend: (key: string) => boolean;
}

export const UploadQueueContext = createContext<UploadQueueValue | undefined>(undefined);

export function useUploadQueue(): UploadQueueValue {
  const value = useContext(UploadQueueContext);
  if (!value) throw new Error("useUploadQueue must be used within UploadQueueProvider");
  return value;
}
