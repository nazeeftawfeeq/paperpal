/**
 * Connecting the Chrome extension to this account, shared by the top bar's extension popover and
 * Settings → Extension: mint a revocable token on the server, then hand it to the extension in
 * this browser through `chrome.runtime.sendMessage`. When the extension can't be reached (not
 * installed here, disabled, another browser), the one-time token is returned for pasting instead.
 */
import axios from "axios";

import {
  API_BASE,
  mintExtensionToken,
  type User,
} from "../../lib/api";
import {
  EXTENSION_ID,
  getChromeRuntime,
  refreshExtensionStatus,
  sendMessageToExtension,
  setExtensionStatus,
} from "../../lib/extensionBridge";

/** The API's absolute URL, which the extension calls from its own origin. */
export function absoluteApiBase(): string {
  if (/^https?:\/\//i.test(API_BASE)) return API_BASE;
  return `${window.location.origin}${API_BASE}`;
}

export type ConnectResult =
  /** The extension in this browser now holds the token. */
  | { kind: "connected" }
  /** It couldn't be reached: the one-time token, shown once, for pasting into the side panel. */
  | { kind: "manual"; token: string };

export async function connectExtension(user: User | null): Promise<ConnectResult> {
  const minted = await mintExtensionToken();
  if (EXTENSION_ID && getChromeRuntime()) {
    const result = await sendMessageToExtension({
      type: "PAPERPAL_EXTENSION_TOKEN",
      token: minted.token,
      apiBase: absoluteApiBase(),
      user,
    });
    if (result.delivered) {
      setExtensionStatus("connected");
      return { kind: "connected" };
    }
  }
  return { kind: "manual", token: minted.token };
}

/** What to tell the user when `connectExtension` throws. */
export function connectErrorMessage(err: unknown): string {
  if (axios.isAxiosError<{ detail?: string }>(err)) {
    if (err.response?.status === 429) {
      return "You've created too many connection tokens recently. Please wait an hour and try again.";
    }
    return err.response?.data?.detail || "Couldn't connect the extension. Please try again.";
  }
  return "Couldn't reach the server. Please try again.";
}

/**
 * After a token is revoked on the server, tell the extension here: it drops its token only if it
 * held that one (or any, without a prefix), then ask it where it stands.
 */
export function disconnectExtensionHere(tokenPrefix?: string): void {
  if (!EXTENSION_ID || !getChromeRuntime()) return;
  void sendMessageToExtension({ type: "PAPERPAL_EXTENSION_DISCONNECT", tokenPrefix }).then(() =>
    refreshExtensionStatus(),
  );
}
