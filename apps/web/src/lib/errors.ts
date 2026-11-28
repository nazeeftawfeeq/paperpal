/**
 * The message to show for a failed request: the server's `detail` / `error` (quota, rate-limit
 * and validation errors are written for people), else `fallback`. Axios's own messages
 * ("Request failed with status code 429") are never shown.
 */
export function apiErrorMessage(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { detail?: unknown; error?: unknown } } } | null;
  const data = err?.response?.data;
  if (data && typeof data.detail === "string" && data.detail) return data.detail;
  if (data && typeof data.error === "string" && data.error) return data.error;
  if (!err?.response && e instanceof Error && e.message && !/status code \d+|Network Error/i.test(e.message)) {
    return e.message;
  }
  return fallback;
}
