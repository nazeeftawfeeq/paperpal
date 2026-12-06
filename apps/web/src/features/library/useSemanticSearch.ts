import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { semanticSearch, type CombinedSearchResult } from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";

export interface UseSemanticSearchResult {
  results: CombinedSearchResult[];
  loading: boolean;
  error: string | null;
  activeQuery: string;
  activeFolderId: number | null;
  showing: boolean;
  /** Monotonic counter incremented each time a semantic search resolves. */
  completedSeq: number;
  run: (query: string, folderId?: number | null) => Promise<void>;
  clear: () => void;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "CanceledError" || e.code === "ERR_CANCELED";
}

/**
 * Manages inline semantic search state with AbortController cancellation so stale
 * in-flight requests are dropped when the user runs a new query or navigates away.
 */
export function useSemanticSearch(): UseSemanticSearchResult {
  const [results, setResults] = useState<CombinedSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeQuery, setActiveQuery] = useState("");
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [showing, setShowing] = useState(false);
  const [completedSeq, setCompletedSeq] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    seqRef.current += 1;
    setShowing(false);
    setLoading(false);
    setError(null);
    setActiveQuery("");
    setActiveFolderId(null);
    setResults([]);
  }, []);

  const run = useCallback(async (rawQuery: string, folderId?: number | null) => {
    const q = rawQuery.trim();
    if (!q) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setActiveQuery(q);
    setActiveFolderId(folderId ?? null);
    setShowing(true);
    setLoading(true);
    setError(null);

    try {
      const res = await semanticSearch(q, folderId ?? null, 20, controller.signal);
      if (seq !== seqRef.current) return;
      setResults(res.results);
      setCompletedSeq((n) => n + 1);
    } catch (err) {
      if (seq !== seqRef.current || isAbortError(err)) return;
      const msg = apiErrorMessage(err, "Semantic search failed. Please try again.");
      setError(msg);
      toast.error(msg);
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  return {
    results,
    loading,
    error,
    activeQuery,
    activeFolderId,
    showing,
    completedSeq,
    run,
    clear,
  };
}
