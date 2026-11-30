/**
 * One toast per move (drag-and-drop, the Move dialog, bulk Move): a spinner with a live
 * "2 of 5" count that turns into the result in place. Moves that finish within
 * `MOVE_LOADING_DELAY_MS` skip the spinner, so a quick move shows only "Moved…".
 */
import { toast } from "sonner";

export const MOVE_LOADING_DELAY_MS = 150;

export interface MoveCounts {
  docs: number;
  folders: number;
}

/** "paper", "folder", "3 papers", "2 folders" or "5 items". */
export function moveSubject({ docs, folders }: MoveCounts): string {
  const total = docs + folders;
  if (folders === 0) return total === 1 ? "paper" : `${total} papers`;
  if (docs === 0) return total === 1 ? "folder" : `${total} folders`;
  return `${total} items`;
}

/** Spinner text: "Moving paper to Thesis…" or "Moving 5 items to Thesis… 2 of 5". */
export function movingLabel(counts: MoveCounts, done: number, destName: string): string {
  const total = counts.docs + counts.folders;
  const base = `Moving ${moveSubject(counts)} to ${destName}…`;
  return total > 1 ? `${base} ${Math.min(done, total)} of ${total}` : base;
}

/** Result text: "Document moved to Thesis", "Folder moved to My Library", "Moved 3 items to Thesis". */
export function movedLabel(counts: MoveCounts, moved: number, destName: string): string {
  const total = counts.docs + counts.folders;
  if (total === 1 && moved === 1) {
    return `${counts.folders === 1 ? "Folder" : "Document"} moved to ${destName}`;
  }
  if (moved === total) return `Moved ${moveSubject(counts)} to ${destName}`;
  return `Moved ${moved} of ${total} items to ${destName}`;
}

let toastSeq = 0;

export interface MoveProgressToast {
  /** One item finished (moved, refused or failed); updates the count. */
  tick: () => void;
  success: (message: string) => void;
  error: (message: string) => void;
  /** Closes the toast without a result (e.g. the unshare question takes over). */
  dismiss: () => void;
}

export function startMoveProgressToast(counts: MoveCounts, destName: string): MoveProgressToast {
  const id = `library-move-${++toastSeq}`;
  let done = 0;
  let shown = false;
  let finished = false;

  const show = () => {
    shown = true;
    toast.loading(movingLabel(counts, done, destName), { id });
  };
  const timer = window.setTimeout(() => {
    if (!finished) show();
  }, MOVE_LOADING_DELAY_MS);

  const finish = () => {
    finished = true;
    window.clearTimeout(timer);
  };

  return {
    tick: () => {
      done += 1;
      if (shown && !finished && counts.docs + counts.folders > 1) show();
    },
    success: (message) => {
      finish();
      toast.success(message, { id });
    },
    error: (message) => {
      finish();
      toast.error(message, { id });
    },
    dismiss: () => {
      finish();
      if (shown) toast.dismiss(id);
    },
  };
}
