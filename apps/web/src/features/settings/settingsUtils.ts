import type { QuotaUsage } from "../../lib/api";
import { formatFileSize } from "../library/libraryUtils";

export const DELETE_CONFIRM_PHRASE = "DELETE";

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  github: "GitHub",
};

/** Format an allauth provider ID (e.g. "google", "github") for display. */
export function providerLabel(id: string): string {
  const key = id.trim().toLowerCase();
  return PROVIDER_LABELS[key] || (key ? key[0].toUpperCase() + key.slice(1) : "");
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Validate profile display-name fields before submitting PATCH /accounts/me/. */
export function validateDisplayName(firstName: string, lastName: string): string | null {
  const first = firstName.trim();
  const last = lastName.trim();
  if (!first && !last) {
    return "Please enter at least a first or last name.";
  }
  if (hasControlChars(first) || hasControlChars(last)) {
    return "Name cannot contain control characters.";
  }
  if (first.length > 150 || last.length > 150) {
    return "Each name field must be 150 characters or fewer.";
  }
  return null;
}

/** Format a quota's used / limit text (handles bytes and unlimited quotas). */
export function formatQuotaAmount(quota: QuotaUsage): { used: string; limit: string | null } {
  if (quota.unit === "bytes") {
    return {
      used: formatFileSize(quota.used),
      limit: quota.limit !== null ? formatFileSize(quota.limit) : null,
    };
  }
  return {
    used: quota.used.toLocaleString(),
    limit: quota.limit !== null ? quota.limit.toLocaleString() : null,
  };
}

/** Compute clamped 0..100 usage percentage for a quota, or null when unlimited. */
export function quotaPercent(quota: QuotaUsage): number | null {
  if (quota.limit === null) return null;
  if (quota.limit <= 0) return quota.used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((quota.used / quota.limit) * 100)));
}

/** Format an ISO UTC reset timestamp as a readable local time string (e.g. "6:00 AM"). */
export function formatResetTime(iso: string | null | undefined): string {
  if (!iso) return "00:00 UTC";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "00:00 UTC";
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return "00:00 UTC";
  }
}

/** Format a user's join date as Month Year (e.g. "Nov 2026"). */
export function formatJoinedDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return "";
  }
}
