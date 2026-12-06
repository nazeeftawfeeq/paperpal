/**
 * Talking to the PaperPal Chrome extension from the web app through `chrome.runtime.sendMessage`
 * (its manifest's `externally_connectable` lists this site). Chrome exposes `chrome.runtime` to a
 * page only when an installed extension lists that page, so its absence means "not installed here"
 * (or not Chrome). Nothing here touches the network: the extension answers from its own storage.
 */

/** Deterministic Chrome Extension ID derived from apps/extension/manifest.json "key". */
const DEFAULT_EXTENSION_ID = "mmiklkblpnbgbfefbgdlojnmfmnbblip";
export const EXTENSION_ID = (import.meta.env.VITE_EXTENSION_ID || DEFAULT_EXTENSION_ID).trim();

/** How long to wait for the extension's answer before treating it as not installed. */
const PING_TIMEOUT_MS = 1500;

export interface ExtensionResponse {
  ok?: boolean;
  error?: string;
  connected?: boolean;
  lastMutationAt?: number;
}

export interface ChromeRuntime {
  sendMessage?: (
    extensionId: string,
    message: unknown,
    callback?: (response?: ExtensionResponse) => void,
  ) => void;
  lastError?: { message?: string };
}

export function getChromeRuntime(): ChromeRuntime | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as { chrome?: { runtime?: ChromeRuntime } };
  return win.chrome?.runtime?.sendMessage ? win.chrome.runtime : null;
}

export interface SendResult {
  delivered: boolean;
  reason?: string;
  response?: ExtensionResponse;
}

export function sendMessageToExtension(
  payload: unknown,
  runtime: ChromeRuntime | null = getChromeRuntime(),
  extensionId: string = EXTENSION_ID,
): Promise<SendResult> {
  return new Promise((resolve) => {
    if (!runtime?.sendMessage || !extensionId) {
      resolve({ delivered: false, reason: "unavailable" });
      return;
    }
    try {
      runtime.sendMessage(extensionId, payload, (response) => {
        if (runtime.lastError) {
          resolve({ delivered: false, reason: runtime.lastError.message || "not_reachable" });
          return;
        }
        if (response && response.ok === false) {
          resolve({ delivered: false, reason: response.error || "rejected", response });
          return;
        }
        resolve({ delivered: true, response });
      });
    } catch {
      resolve({ delivered: false, reason: "exception" });
    }
  });
}

/**
 * - `unknown`: not asked yet (render nothing extra)
 * - `unavailable`: not installed in this browser, disabled, or not Chrome
 * - `installed`: installed here but not connected to an account
 * - `connected`: installed here and holding a connection token
 */
export type ExtensionStatus = "unknown" | "unavailable" | "installed" | "connected";

export function statusFromPing(result: SendResult): ExtensionStatus {
  if (!result.delivered) return "unavailable";
  return result.response?.connected ? "connected" : "installed";
}

export async function pingExtension(
  runtime: ChromeRuntime | null = getChromeRuntime(),
  timeoutMs: number = PING_TIMEOUT_MS,
): Promise<ExtensionStatus> {
  if (!runtime) return "unavailable";
  const timeout = new Promise<SendResult>((resolve) =>
    setTimeout(() => resolve({ delivered: false, reason: "timeout" }), timeoutMs),
  );
  const result = await Promise.race([
    sendMessageToExtension({ type: "PAPERPAL_EXTENSION_PING" }, runtime),
    timeout,
  ]);
  if (
    result.delivered &&
    typeof result.response?.lastMutationAt === "number" &&
    Number.isFinite(result.response.lastMutationAt)
  ) {
    setExtensionLastMutationAt(result.response.lastMutationAt);
  }
  return statusFromPing(result);
}

/**
 * Ask the extension to open its side panel in this window. Chrome opens a side panel only in
 * response to a user action, so call this straight from a click handler, before any `await`: the
 * message is sent synchronously, carrying the click with it. False when the extension isn't
 * reachable, is an older release without this message, or Chrome refused to open the panel.
 */
export async function openExtensionSidePanel(
  runtime: ChromeRuntime | null = getChromeRuntime(),
  timeoutMs: number = PING_TIMEOUT_MS * 2,
): Promise<boolean> {
  if (!runtime) return false;
  const timeout = new Promise<SendResult>((resolve) =>
    setTimeout(() => resolve({ delivered: false, reason: "timeout" }), timeoutMs),
  );
  const result = await Promise.race([
    sendMessageToExtension({ type: "PAPERPAL_OPEN_SIDE_PANEL" }, runtime),
    timeout,
  ]);
  return result.delivered && result.response?.ok === true;
}

// ---------------------------------------------------------------------------
// A tiny shared store so every view (sidebar, sheet, connect page) shows the same answer.
// ---------------------------------------------------------------------------

let currentStatus: ExtensionStatus = "unknown";
let lastMutationAt: number | null = null;
let inFlight: Promise<ExtensionStatus> | null = null;
const listeners = new Set<() => void>();

export function getExtensionStatus(): ExtensionStatus {
  return currentStatus;
}

export function getExtensionLastMutationAt(): number | null {
  return lastMutationAt;
}

export function setExtensionLastMutationAt(next: number | null): void {
  lastMutationAt = next;
}

export function setExtensionStatus(next: ExtensionStatus): void {
  if (next === currentStatus) return;
  currentStatus = next;
  for (const listener of listeners) listener();
}

export function subscribeExtensionStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ask the extension again (one request at a time) and publish the answer. */
export function refreshExtensionStatus(): Promise<ExtensionStatus> {
  if (!inFlight) {
    inFlight = pingExtension()
      .then((status) => {
        setExtensionStatus(status);
        return status;
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}
