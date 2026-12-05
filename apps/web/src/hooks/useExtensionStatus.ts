import { useEffect, useSyncExternalStore } from "react";

import {
  getExtensionStatus,
  refreshExtensionStatus,
  subscribeExtensionStatus,
  type ExtensionStatus,
} from "../lib/extensionBridge";

/**
 * Whether the PaperPal Chrome extension is installed and connected in this browser. Asks it on
 * mount and again whenever the tab regains focus (the user may have connected or signed out in
 * the side panel meanwhile). A local message to the extension: no network request.
 */
export function useExtensionStatus(enabled = true): ExtensionStatus {
  const status = useSyncExternalStore(
    subscribeExtensionStatus,
    getExtensionStatus,
    getExtensionStatus,
  );

  useEffect(() => {
    if (!enabled) return;
    void refreshExtensionStatus();
    const onFocus = () => void refreshExtensionStatus();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshExtensionStatus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  return enabled ? status : "unknown";
}
