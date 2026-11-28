/**
 * What the AI tab says about the user's limits (GET /accounts/usage/, library/quotas.py):
 * how many questions are left today, and why asking (or voice) is paused right now.
 */
import type { UsageSummary } from "../../../../lib/api";

/** "18 of 30 questions left today" (the demo's pool is shared), or null when unlimited or unknown. */
export function questionsLeftText(usage: UsageSummary | null): string | null {
  const q = usage?.quotas.ai_questions;
  if (!q || q.limit === null || q.remaining === null) return null;
  const noun = q.limit === 1 ? "question" : "questions";
  return usage.shared_pool
    ? `${q.remaining} of ${q.limit} shared demo ${noun} left today`
    : `${q.remaining} of ${q.limit} ${noun} left today`;
}

/** Why the AI tab can't take a question now (AI paused, or none left today), else null. */
export function askBlockedReason(usage: UsageSummary | null): string | null {
  if (!usage) return null;
  if (!usage.ai.enabled) return usage.ai.message || "PaperPal's AI is paused right now.";
  const q = usage.quotas.ai_questions;
  if (q.limit !== null && q.remaining === 0) {
    return usage.shared_pool
      ? `The demo's ${q.limit} shared questions for today are used up. They reset at 00:00 UTC, or sign in to get your own.`
      : `You've used all ${q.limit} of today's questions. They reset at 00:00 UTC.`;
  }
  return null;
}

/** Why voice questions are off now (AI paused, or none left today), else null. */
export function voiceBlockedReason(usage: UsageSummary | null): string | null {
  if (!usage) return null;
  if (!usage.ai.enabled) return usage.ai.message || "PaperPal's AI is paused right now.";
  const v = usage.quotas.voice;
  if (v.limit !== null && v.remaining === 0) {
    return `You've used today's ${v.limit} voice questions. You can still type your question.`;
  }
  return null;
}

/** Milliseconds until daily quotas reset (for refreshing the usage then), or null. */
export function msUntilReset(usage: UsageSummary | null, now: number = Date.now()): number | null {
  if (!usage) return null;
  const at = Date.parse(usage.resets_at);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}
