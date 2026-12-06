import { useState, type MouseEvent } from "react";
import { CheckCircle2, KeyRound, Loader2, LogOut, PanelRight, Puzzle } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Tip } from "../../components/ui/tooltip";
import { useUser } from "../../contexts/useUser";
import { useExtensionStatus } from "../../hooks/useExtensionStatus";
import { logout } from "../../lib/api";
import { displayName, userInitials } from "../../lib/auth";
import { openExtensionSidePanel, type ExtensionStatus } from "../../lib/extensionBridge";
import { cn } from "../../lib/utils";
import { shortcutText } from "../viewer/commands/keys";
import { connectErrorMessage, connectExtension } from "./connect";
import { InstallSteps, ManualTokenBox } from "./parts";

/** Opens the extension's side panel (its `open-side-panel` command in the manifest). */
const SIDE_PANEL_SHORTCUT = "Alt+Shift+P";

const LABELS: Record<ExtensionStatus, string> = {
  unknown: "Chrome extension",
  unavailable: "Get the Chrome extension",
  installed: "Chrome extension · Connect it",
  connected: "Chrome extension · Open side panel",
};

/** Ask the extension to open its side panel; say where the toolbar icon is if Chrome won't. */
function openPanelOrExplain(onManage: () => void): void {
  void openExtensionSidePanel().then((opened) => {
    if (opened) return;
    toast("Open PaperPal from Chrome's toolbar", {
      description: `Click the PaperPal icon next to the address bar for quick capture, or press ${shortcutText(SIDE_PANEL_SHORTCUT)} for the side panel.`,
      action: { label: "Extension settings", onClick: onManage },
    });
  });
}

type ConnectState =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "connected" }
  | { kind: "manual"; token: string }
  | { kind: "error"; message: string };

/**
 * The library top bar's Chrome extension button: Chrome's own sign for an extension, the puzzle
 * piece, in brand colour once connected, with a status dot. Connected, a click asks the extension
 * to open its side panel. Otherwise it opens a popover: one-click Connect when the extension is
 * installed here (then it opens the side panel), the install steps when it isn't, a sign-in
 * prompt for the shared demo account (which never asks the extension). Managing connections
 * lives in Settings → Extension (`onManage`). Desktop and tablet only: the extension runs in
 * desktop Chrome. The popover is controlled so `/connect-extension` can open it.
 */
export function ExtensionButton({
  open,
  onOpenChange,
  onManage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onManage: () => void;
}) {
  const { currentUser, isDemo, setCurrentUser } = useUser();
  const status = useExtensionStatus(!isDemo);
  const [connect, setConnect] = useState<ConnectState>({ kind: "idle" });

  const handleOpenChange = (next: boolean) => {
    if (next) setConnect({ kind: "idle" });
    onOpenChange(next);
  };

  const handleTriggerClick = (e: MouseEvent) => {
    if (status !== "connected" || isDemo) return;
    // Connected: open the side panel straight from this click (Chrome needs the user action),
    // and keep Radix from opening the popover.
    e.preventDefault();
    openPanelOrExplain(onManage);
  };

  const manage = () => {
    onOpenChange(false);
    onManage();
  };

  const handleConnect = async () => {
    setConnect({ kind: "connecting" });
    try {
      const result = await connectExtension(currentUser);
      if (result.kind === "manual") {
        setConnect({ kind: "manual", token: result.token });
        return;
      }
      setConnect({ kind: "connected" });
      // Straight away, while the Connect click still counts as a user action for Chrome.
      if (await openExtensionSidePanel()) {
        onOpenChange(false);
        toast.success("Extension connected", {
          description: "PaperPal is open in Chrome's side panel.",
        });
      }
    } catch (err) {
      setConnect({ kind: "error", message: connectErrorMessage(err) });
    }
  };

  const signOutForOAuth = async () => {
    try {
      await logout();
    } catch {
      /* ignore */
    }
    setCurrentUser(null);
    window.location.replace("/login");
  };

  const name = displayName(currentUser);
  // What the popover shows (the demo never asks the extension, so it never connects).
  const view = isDemo
    ? "demo"
    : connect.kind === "connected" || status === "connected"
      ? "connected"
      : connect.kind === "manual"
        ? "manual"
        : status === "installed"
          ? "connect"
          : "install";

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Tip label={LABELS[status]}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={LABELS[status]}
            aria-expanded={open}
            data-testid="extension-button"
            data-extension-status={status}
            onClick={handleTriggerClick}
            className={cn(
              "pp-top-btn relative inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent",
              status === "connected" ? "text-primary" : "text-muted-foreground hover:text-foreground",
              open && "bg-accent text-foreground",
            )}
          >
            <Puzzle className="size-4" aria-hidden />
            {(status === "connected" || status === "installed") && (
              <span
                aria-hidden
                className={cn(
                  "absolute right-1 bottom-1 size-2 rounded-full ring-2 ring-background",
                  status === "connected" ? "bg-emerald-500" : "bg-amber-500",
                )}
              />
            )}
          </button>
        </PopoverTrigger>
      </Tip>

      <PopoverContent
        align="end"
        sideOffset={8}
        data-testid="extension-popover"
        data-view={view}
        className="w-80 p-4"
      >
        <div className="flex items-start gap-2.5">
          <span
            aria-hidden
            className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground"
          >
            <Puzzle className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {view === "install"
                ? "Get PaperPal for Chrome"
                : view === "connected"
                  ? "Extension connected"
                  : "PaperPal for Chrome"}
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Save papers and articles from the toolbar popup, or open Chrome&apos;s side panel for
              Ask AI, library search and citations.
            </p>
          </div>
        </div>

        <div className="mt-3.5 space-y-3">
          {view === "demo" && (
            <>
              <p className="rounded-lg border border-border bg-muted/45 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                The shared demo account can&apos;t connect the extension. Sign in with Google or
                GitHub to save into your own library.
              </p>
              <InstallSteps />
              <Button type="button" className="w-full" onClick={() => void signOutForOAuth()}>
                <LogOut className="size-4" aria-hidden />
                <span>Sign in with Google or GitHub</span>
              </Button>
            </>
          )}

          {view === "install" && (
            <InstallSteps afterInstall="Then click this puzzle icon again to connect it." />
          )}

          {view === "connect" && (
            <>
              <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2">
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/12 text-[11px] font-semibold text-primary"
                >
                  {userInitials(name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-foreground">{name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    The extension will save into this library.
                  </p>
                </div>
              </div>
              {connect.kind === "error" && (
                <p role="alert" className="text-xs leading-relaxed text-destructive">
                  {connect.message}
                </p>
              )}
              <Button
                type="button"
                className="w-full"
                data-testid="extension-connect"
                disabled={connect.kind === "connecting"}
                onClick={() => void handleConnect()}
              >
                {connect.kind === "connecting" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <KeyRound className="size-4" aria-hidden />
                )}
                <span>{connect.kind === "connecting" ? "Connecting…" : "Connect extension"}</span>
              </Button>
            </>
          )}

          {view === "connected" && (
            <>
              <p
                role="status"
                className="flex items-start gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 text-xs leading-relaxed text-foreground"
              >
                <CheckCircle2 className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
                <span>
                  {connect.kind === "connected"
                    ? `Connected as ${name}.`
                    : "The extension in this browser is connected."}{" "}
                  Open the side panel here or with {shortcutText(SIDE_PANEL_SHORTCUT)}, and click
                  the PaperPal toolbar icon for quick capture.
                </span>
              </p>
              <Button
                type="button"
                className="w-full"
                data-testid="extension-open-panel"
                onClick={() => {
                  onOpenChange(false);
                  openPanelOrExplain(onManage);
                }}
              >
                <PanelRight className="size-4" aria-hidden />
                <span>Open side panel</span>
              </Button>
            </>
          )}

          {view === "manual" && connect.kind === "manual" && (
            <>
              <p role="status" className="text-xs leading-relaxed text-muted-foreground">
                We couldn&apos;t reach the extension in this browser. Paste this token into its
                popup or side panel instead.
              </p>
              <ManualTokenBox token={connect.token} />
            </>
          )}
        </div>

        {view !== "demo" && (
          <div className="mt-3.5 border-t border-border pt-2.5">
            <button
              type="button"
              data-testid="extension-manage"
              onClick={manage}
              className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Manage connections
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
