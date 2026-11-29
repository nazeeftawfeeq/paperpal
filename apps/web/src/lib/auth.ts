/**
 * Pure auth, CSRF cookie, redirect-safety, and user display helpers.
 * Kept DOM-light and side-effect-free where possible so they are easy to unit-test.
 */

export type SocialProviderId = "google" | "github";

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS", "TRACE"]);

export function isUnsafeMethod(method?: string): boolean {
  if (!method) return false;
  return !SAFE_HTTP_METHODS.has(method.toUpperCase());
}

/** Extract a single cookie value by exact name from a `document.cookie` string. */
export function parseCookie(cookieString: string, name: string): string | null {
  if (!cookieString) return null;
  const parts = cookieString.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const raw = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

/** Read Django's `csrftoken` cookie from the browser, or null in non-browser environments. */
export function getCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  return parseCookie(document.cookie, "csrftoken");
}

/**
 * Whether the `csrftoken` cookie this page can read is the API's: only when the API is on the page's
 * own origin (the dev proxy, or a same-host deploy). With the API on another host of the same site
 * (`paperpal.<domain>` → `paperpal-api.<domain>`) its cookies are host-only and unreadable here, and
 * a `csrftoken` the page *can* read belongs to some other app on the parent domain. Then the token
 * comes from the `GET accounts/csrf/` response body instead.
 */
export function canReadApiCsrfCookie(apiBase: string, pageOrigin: string): boolean {
  const apiOrigin = resolveApiOrigin(apiBase);
  return apiOrigin === "" || apiOrigin === pageOrigin;
}

/** A 403 from Django's CSRF check (DRF: "CSRF Failed: ..."), which a fresh token can fix. */
export function isCsrfFailure(status: number | undefined, data: unknown): boolean {
  if (status !== 403 || !data || typeof data !== "object") return false;
  const detail = (data as { detail?: unknown }).detail;
  return typeof detail === "string" && /^CSRF Failed/i.test(detail);
}

/**
 * Derive the API origin from `VITE_API_BASE` so `/_allauth/...` targets the same backend host:
 * - Relative `/api/v1` (dev Vite proxy) -> `""` (same origin)
 * - Absolute `https://paperpal-api.example.com/api/v1` (prod) -> `"https://paperpal-api.example.com"`
 */
export function resolveApiOrigin(apiBase: string): string {
  const trimmed = apiBase.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).origin;
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Validate a post-login redirect target (`?next=...`) so it can only point inside this app.
 * Rejects protocol-relative URLs (`//evil.com`), full external URLs, control chars, and `/login`.
 */
export function safeNextPath(
  raw: string | null | undefined,
  fallback = "/library",
): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  // Reject newlines/tabs or embedded schemes
  if (/[\r\n\t]/.test(trimmed)) return fallback;
  const pathOnly = trimmed.split(/[?#]/, 1)[0];
  if (pathOnly === "/login" || pathOnly === "/login/") {
    return fallback;
  }
  return trimmed;
}

/** Build a `/login` URL that returns the user to `pathname + search` after signing in. */
export function loginRedirectUrl(pathname: string, search = ""): string {
  const target = `${pathname}${search}`;
  const safe = safeNextPath(target, "");
  if (!safe || safe === "/" || safe === "/library") {
    return "/login";
  }
  return `/login?next=${encodeURIComponent(safe)}`;
}

/** Map `?error=` query codes from allauth social callbacks to calm, actionable user copy. */
export function loginErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  switch (code.trim().toLowerCase()) {
    case "unverified_email":
      return "Your provider didn't share a verified email address. Please verify your email with Google or GitHub and try again.";
    case "social":
      return "Sign-in with your provider couldn't be completed. Please try again or use another option.";
    case "cancelled":
    case "access_denied":
      return "Sign-in was cancelled. You can try again whenever you're ready.";
    default:
      return "Sign-in couldn't be completed. Please try again.";
  }
}

export function isDemoUser(user: { username?: string } | null | undefined): boolean {
  return Boolean(user && user.username === "demo");
}

export function displayName(
  user: { username: string; first_name?: string; last_name?: string } | null | undefined,
): string {
  if (!user) return "User";
  const full = [user.first_name?.trim(), user.last_name?.trim()].filter(Boolean).join(" ");
  return full || user.username;
}

export function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Submit a real HTML form POST to django-allauth's headless provider redirect endpoint
 * so the browser follows the 302 redirect to Google or GitHub with session + CSRF cookies intact.
 */
export function submitProviderRedirectForm(params: {
  action: string;
  provider: SocialProviderId;
  callbackUrl: string;
  csrfToken: string;
  process?: "login" | "connect";
}): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = params.action;
  form.style.display = "none";

  const fields: Record<string, string> = {
    provider: params.provider,
    callback_url: params.callbackUrl,
    process: params.process ?? "login",
    csrfmiddlewaretoken: params.csrfToken,
  };

  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
}
