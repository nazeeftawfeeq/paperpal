import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { PaperPalLogo } from "../../components/PaperPalLogo";
import { Tip } from "../../components/ui/tooltip";
import { useUser } from "../../contexts/useUser";
import { useExtensionStatus } from "../../hooks/useExtensionStatus";
import { openExtensionSidePanel, type ExtensionStatus } from "../../lib/extensionBridge";
import { cn } from "../../lib/utils";
import { shortcutText } from "../viewer/commands/keys";

/** Toggles the extension's side panel (its `_execute_action` command in the manifest). */
const SIDE_PANEL_SHORTCUT = "Alt+Shift+P";

const LABELS: Record<ExtensionStatus, string> = {
  unknown: "Chrome extension",
  unavailable: "Get the Chrome extension",
  installed: "Chrome extension · Connect it",
  connected: "Chrome extension · Open side panel",
};

/**
 * The library top bar's Chrome extension button: the PaperPal mark with a status dot. Connected,
 * it asks the extension to open its side panel; otherwise it goes to /connect-extension (install
 * or connect). Desktop and tablet only: the extension runs in desktop Chrome. The shared demo
 * account can't connect, so it never asks the extension and always goes to the install card.
 */
export function ExtensionButton() {
  const navigate = useNavigate();
  const { isDemo } = useUser();
  const status = useExtensionStatus(!isDemo);

  const handleClick = () => {
    if (status !== "connected") {
      navigate("/connect-extension");
      return;
    }
    // Sent straight from the click (no await before it) so Chrome lets the panel open.
    void openExtensionSidePanel().then((opened) => {
      if (opened) return;
      toast("Open PaperPal from Chrome's toolbar", {
        description: `Click the PaperPal icon next to the address bar, or press ${shortcutText(SIDE_PANEL_SHORTCUT)}.`,
        action: {
          label: "Extension settings",
          onClick: () => navigate("/connect-extension"),
        },
      });
    });
  };

  return (
    <Tip label={LABELS[status]}>
      <button
        type="button"
        aria-label={LABELS[status]}
        data-testid="extension-button"
        data-extension-status={status}
        onClick={handleClick}
        className="pp-top-btn relative inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent"
      >
        <PaperPalLogo className="size-5" />
        {(status === "connected" || status === "installed") && (
          <span
            aria-hidden
            className={cn(
              "absolute right-0.5 bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
              status === "connected" ? "bg-emerald-500" : "bg-amber-500",
            )}
          />
        )}
      </button>
    </Tip>
  );
}
