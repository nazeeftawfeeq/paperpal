import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { deleteWebClip, listWebClips, type WebClip } from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import type { ConfirmPrompt } from "./types";

export interface UseWebClipsResult {
  clips: WebClip[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  confirmPrompt: ConfirmPrompt | null;
  dismissConfirm: () => void;
  requestDeleteClip: (clip: WebClip, onDeleted?: () => void) => void;
  requestBulkDeleteClips: (ids: readonly number[], onDeleted?: () => void) => void;
}

/**
 * Lazy loader for the parked `/library/clips` view (D8): fetches `listWebClips()`
 * only when the user visits `/library/clips`, keeping all other library routes
 * free of web-clip traffic.
 */
export function useWebClips(active: boolean): UseWebClipsResult {
  const [clips, setClips] = useState<WebClip[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPrompt | null>(null);
  const seqRef = useRef(0);

  const dismissConfirm = useCallback(() => setConfirmPrompt(null), []);

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const list = await listWebClips();
      if (seq !== seqRef.current) return;
      setClips(list);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(apiErrorMessage(err, "Couldn't load your web clips. Please try again."));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  const requestDeleteClip = useCallback((clip: WebClip, onDeleted?: () => void) => {
    setConfirmPrompt({
      title: "Delete web clip",
      description: `Delete "${clip.title || clip.domain}"?`,
      confirmLabel: "Delete",
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteWebClip(clip.id);
          setClips((prev) => prev.filter((c) => c.id !== clip.id));
          onDeleted?.();
          toast.success("Web clip deleted");
        } catch (err) {
          toast.error(apiErrorMessage(err, "Couldn't delete web clip."));
        }
      },
    });
  }, []);

  const requestBulkDeleteClips = useCallback((ids: readonly number[], onDeleted?: () => void) => {
    if (ids.length === 0) return;
    const count = ids.length;
    setConfirmPrompt({
      title: count === 1 ? "Delete web clip" : `Delete ${count} web clips`,
      description:
        count === 1
          ? "Permanently delete this web clip?"
          : `Permanently delete ${count} selected web clips?`,
      confirmLabel: "Delete",
      variant: "destructive",
      onConfirm: async () => {
        const settled = await Promise.allSettled(ids.map((id) => deleteWebClip(id)));
        const deletedSet = new Set<number>();
        let firstError: string | null = null;
        settled.forEach((res, i) => {
          if (res.status === "fulfilled") deletedSet.add(ids[i]);
          else if (!firstError) firstError = apiErrorMessage(res.reason, "Couldn't delete web clip.");
        });
        if (deletedSet.size > 0) {
          setClips((prev) => prev.filter((c) => !deletedSet.has(c.id)));
          onDeleted?.();
        }
        if (firstError) toast.error(firstError);
        else toast.success(count === 1 ? "Web clip deleted" : `Deleted ${count} web clips`);
      },
    });
  }, []);

  return {
    clips,
    loading,
    error,
    refresh,
    confirmPrompt,
    dismissConfirm,
    requestDeleteClip,
    requestBulkDeleteClips,
  };
}
