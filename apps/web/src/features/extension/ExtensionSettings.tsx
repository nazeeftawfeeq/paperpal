import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  PanelRight,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { Button } from "../../components/ui/button";
import { useUser } from "../../contexts/useUser";
import { useExtensionStatus } from "../../hooks/useExtensionStatus";
import {
  listExtensionTokens,
  logout,
  revokeAllExtensionTokens,
  revokeExtensionToken,
  type ExtensionTokenInfo,
} from "../../lib/api";
import { openExtensionSidePanel } from "../../lib/extensionBridge";
import { cn } from "../../lib/utils";
import { connectErrorMessage, connectExtension, disconnectExtensionHere } from "./connect";
import { InstallSteps, ManualTokenBox } from "./parts";

type Notice = { kind: "success" | "info" | "error"; text: string };

function formatRelative(iso: string | null): string {
  if (!iso) return "Never used";
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return iso;
  }
}

const SHORTCUT_HINT =
  "Click the toolbar icon for quick capture; Alt+Shift+P opens the side panel and Alt+Shift+S quick-saves.";

/**
 * Settings → Extension: this browser's extension (connect, or open its side panel), the one-time
 * token when it can't be reached, every connection on the account with Revoke, and the install
 * steps. The top bar's puzzle popover covers the one-click connect; this tab is for managing.
 */
export function ExtensionSettings() {
  const { currentUser, isDemo, setCurrentUser } = useUser();
  const status = useExtensionStatus(!isDemo);

  const [tokens, setTokens] = useState<ExtensionTokenInfo[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(!isDemo);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [revokingId, setRevokingId] = useState<number | "all" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [manualToken, setManualToken] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoadingTokens(true);
    setLoadError(null);
    try {
      setTokens(await listExtensionTokens());
    } catch {
      setLoadError("Couldn't load your active extension connections.");
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  useEffect(() => {
    if (!isDemo) void loadTokens();
  }, [isDemo, loadTokens]);

  if (isDemo) {
    const signOut = async () => {
      try {
        await logout();
      } catch {
        /* ignore */
      }
      setCurrentUser(null);
      window.location.replace("/login");
    };
    return (
      <div className="space-y-4" data-testid="extension-settings">
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-foreground/70" aria-hidden />
          <p>
            The shared demo account can&apos;t connect the browser extension. Sign in with Google or
            GitHub to save papers and articles into your own library.
          </p>
        </div>
        <Button type="button" className="w-full" onClick={() => void signOut()}>
          <LogOut className="size-4" aria-hidden />
          <span>Sign out and use Google or GitHub</span>
        </Button>
        <InstallSteps afterInstall="Then sign in and click the puzzle icon at the top right to connect it." />
      </div>
    );
  }

  const busy = connecting || revokingId !== null;

  const handleConnect = async () => {
    setNotice(null);
    setManualToken(null);
    setConnecting(true);
    try {
      const result = await connectExtension(currentUser);
      if (result.kind === "connected") {
        // Straight away, while the click still counts as a user action for Chrome.
        const opened = await openExtensionSidePanel();
        void loadTokens();
        setNotice({
          kind: "success",
          text: opened
            ? "Connected. PaperPal is open in Chrome's side panel."
            : "Connected. Click the PaperPal toolbar icon for quick capture, or press Alt+Shift+P for the side panel.",
        });
      } else {
        void loadTokens();
        setManualToken(result.token);
        setNotice({
          kind: "info",
          text: "We couldn't reach the PaperPal extension in this browser. Make sure it's installed and enabled, or paste the one-time token below into its popup or side panel.",
        });
      }
    } catch (err) {
      setNotice({ kind: "error", text: connectErrorMessage(err) });
    } finally {
      setConnecting(false);
    }
  };

  const handleOpenPanel = () => {
    void openExtensionSidePanel().then((opened) => {
      if (!opened) {
        setNotice({
          kind: "info",
          text: "Chrome didn't open the panel. Press Alt+Shift+P or click the PaperPal toolbar icon instead.",
        });
      }
    });
  };

  const handleRevokeOne = async (id: number) => {
    setNotice(null);
    setRevokingId(id);
    const target = tokens.find((t) => t.id === id);
    try {
      await revokeExtensionToken(id);
      setTokens((prev) => prev.filter((t) => t.id !== id));
      setManualToken(null);
      disconnectExtensionHere(target?.token_prefix);
      setNotice({ kind: "info", text: "Connection revoked." });
    } catch {
      setNotice({ kind: "error", text: "Couldn't revoke that connection. Please try again." });
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAll = async () => {
    setNotice(null);
    setRevokingId("all");
    try {
      const { revoked } = await revokeAllExtensionTokens();
      setTokens([]);
      setManualToken(null);
      disconnectExtensionHere();
      setNotice({
        kind: "info",
        text:
          revoked === 1
            ? "Disconnected 1 extension session."
            : `Disconnected ${revoked} extension sessions.`,
      });
    } catch {
      setNotice({ kind: "error", text: "Couldn't disconnect the extension. Please try again." });
    } finally {
      setRevokingId(null);
    }
  };

  const connectButton = (label: string, variant: "default" | "outline" = "default") => (
    <Button
      type="button"
      variant={variant}
      disabled={busy}
      onClick={() => void handleConnect()}
      className="shrink-0"
    >
      {connecting ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <KeyRound className="size-4" aria-hidden />
      )}
      <span>{connecting ? "Connecting…" : label}</span>
    </Button>
  );

  return (
    <div className="space-y-5" data-testid="extension-settings">
      {/* This browser */}
      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          This browser
        </h3>
        <div
          data-testid="extension-browser-status"
          data-extension-status={status}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                status === "connected"
                  ? "bg-emerald-500"
                  : status === "installed"
                    ? "bg-amber-500"
                    : "bg-muted-foreground/40",
              )}
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {status === "connected"
                  ? "Connected"
                  : status === "installed"
                    ? "Installed, not connected"
                    : "Not installed in this browser"}
              </p>
              <p className="text-xs text-muted-foreground">
                {status === "connected"
                  ? SHORTCUT_HINT
                  : status === "installed"
                    ? "Connect it to save into your library from Chrome."
                    : "The extension runs in desktop Chrome."}
              </p>
            </div>
          </div>
          {status === "connected" ? (
            <Button type="button" variant="outline" onClick={handleOpenPanel} className="shrink-0">
              <PanelRight className="size-4" aria-hidden />
              <span>Open side panel</span>
            </Button>
          ) : status === "installed" ? (
            connectButton("Connect")
          ) : null}
        </div>

        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={cn(
              "flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed",
              notice.kind === "success" && "border-primary/25 bg-primary/5 text-foreground",
              notice.kind === "error" && "border-destructive/30 bg-destructive/5 text-destructive",
              notice.kind === "info" && "border-border bg-muted/50 text-foreground",
            )}
          >
            {notice.kind === "success" ? (
              <CheckCircle2 className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
            ) : (
              <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {manualToken && <ManualTokenBox token={manualToken} />}

        {status !== "connected" && status !== "installed" && (
          <>
            <InstallSteps afterInstall="Then click the puzzle icon at the top right of your library to connect it." />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Installed in another browser or profile?
              </p>
              {connectButton("Create a one-time token", "outline")}
            </div>
          </>
        )}
      </section>

      {/* Every connection on the account */}
      <section className="space-y-2.5 border-t border-border pt-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Active connections{" "}
            {!loadingTokens && <span className="tabular-nums">({tokens.length})</span>}
          </h3>
          {tokens.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void handleRevokeAll()}
              className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              {revokingId === "all" && <Loader2 className="size-3 animate-spin" aria-hidden />}
              <span>Disconnect all</span>
            </Button>
          )}
        </div>

        {loadingTokens ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            <span>Loading connections…</span>
          </div>
        ) : loadError ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            <span>{loadError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadTokens()}
              className="h-7 px-2 text-xs"
            >
              <RefreshCw className="size-3" />
              <span>Retry</span>
            </Button>
          </div>
        ) : tokens.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            No active extension connections yet.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-foreground">
                    {t.token_prefix}…
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                    Created {formatRelative(t.created_at)} ·{" "}
                    {t.last_used_at ? `Last used ${formatRelative(t.last_used_at)}` : "Never used"}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleRevokeOne(t.id)}
                  aria-label={`Revoke connection ${t.token_prefix}`}
                  className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  {revokingId === t.id ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Trash2 className="size-3.5" aria-hidden />
                  )}
                  <span>Revoke</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="pt-1 text-xs leading-relaxed text-muted-foreground">
          What the extension sends: see{" "}
          <Link
            to="/privacy#chrome-extension"
            className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            Privacy
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
