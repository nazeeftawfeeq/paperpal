import { useCallback, useEffect, useState } from 'react';
import type { QuotaEntry, UsageSummary } from '../../shared/types/api';
import type { MessageResponse } from '../../shared/types/messages';

export function formatQuotaPair(entry: QuotaEntry | undefined): string {
  if (!entry) return '—';
  if (entry.limit === null || entry.limit === undefined) {
    return `${entry.used}`;
  }
  return `${entry.used}/${entry.limit}`;
}

export function formatQuotaSummary(usage: UsageSummary | null): string | null {
  if (!usage) return null;
  const ai = formatQuotaPair(usage.quotas.ai_questions);
  const articles = formatQuotaPair(usage.quotas.clips);
  return `${ai} AI · ${articles} Articles`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 100 ? 1 : 0)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatResetTime(resetsAt?: string | null, nowMs: number = Date.now()): string {
  if (!resetsAt) return '';
  const target = Date.parse(resetsAt);
  if (Number.isNaN(target)) return '';
  const diffMs = target - nowMs;
  if (diffMs <= 60_000) {
    return 'Resets soon';
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 1) {
    return minutes > 0 ? `Resets in ${hours}h ${minutes}m` : `Resets in ${hours}h`;
  }
  return `Resets in ${minutes}m`;
}

export function getAskBlockedReason(usage: UsageSummary | null): string | null {
  if (!usage) return null;
  if (usage.ai && !usage.ai.enabled) {
    return usage.ai.message || 'AI features are temporarily unavailable.';
  }
  if (!usage.exempt && usage.quotas.ai_questions.remaining === 0) {
    const reset = formatResetTime(usage.resets_at);
    return reset
      ? `Daily AI question limit reached (${usage.quotas.ai_questions.used}/${usage.quotas.ai_questions.limit}). ${reset}.`
      : 'Daily AI question limit reached.';
  }
  return null;
}

export function getSaveBlockedReason(
  usage: UsageSummary | null,
  kind: 'pdf' | 'article'
): string | null {
  if (!usage) return null;
  if (kind === 'pdf') {
    if (usage.uploads && !usage.uploads.enabled) {
      return usage.uploads.message || 'Uploads are currently paused.';
    }
    if (!usage.exempt && usage.quotas.documents.remaining === 0) {
      return `Library paper limit reached (${usage.quotas.documents.used}/${usage.quotas.documents.limit}).`;
    }
    if (!usage.exempt && usage.quotas.storage.remaining === 0) {
      return 'Storage limit reached. Delete a paper to free space.';
    }
    return null;
  }

  if (!usage.exempt && usage.quotas.clips.remaining === 0) {
    const reset = formatResetTime(usage.resets_at);
    return reset
      ? `Daily article save limit reached (${usage.quotas.clips.used}/${usage.quotas.clips.limit}). ${reset}.`
      : 'Daily article save limit reached.';
  }
  return null;
}

export interface UseUsageResult {
  usage: UsageSummary | null;
  loading: boolean;
  error: string | null;
  refresh: (force?: boolean) => Promise<UsageSummary | null>;
}

export function useUsage(enabled: boolean): UseUsageResult {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (force = false): Promise<UsageSummary | null> => {
      if (!enabled) return null;
      setLoading(true);
      setError(null);
      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'getUsage',
          force,
        })) as MessageResponse<UsageSummary> | undefined;

        if (response?.success && response.data) {
          setUsage(response.data);
          return response.data;
        }
        setError(response && !response.success ? response.error : 'Failed to load usage.');
        return null;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load usage.');
        return null;
      } finally {
        setLoading(false);
      }
    },
    [enabled]
  );

  useEffect(() => {
    if (!enabled) {
      setUsage(null);
      setError(null);
      setLoading(false);
      return;
    }
    void refresh(false);
  }, [enabled, refresh]);

  return { usage, loading, error, refresh };
}
