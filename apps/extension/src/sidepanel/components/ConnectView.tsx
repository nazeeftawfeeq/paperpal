import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  KeyRound,
  Loader2,
  Quote,
  Sparkles,
} from 'lucide-react';
import { CONNECT_URL } from '../../shared/config';
import type { User } from '../../shared/types/api';
import type { AuthStatusData, MessageResponse } from '../../shared/types/messages';

interface ConnectViewProps {
  revoked?: boolean;
  compact?: boolean;
  onConnected: (user: User | null) => void;
}

export function ConnectView({ revoked = false, compact = false, onConnected }: ConnectViewProps) {
  const [showManual, setShowManual] = useState(false);
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenConnect = () => {
    void chrome.tabs.create({ url: CONNECT_URL });
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'connectWithToken',
        token: trimmed,
      })) as MessageResponse<AuthStatusData> | undefined;

      if (response?.success && response.data.isAuthenticated) {
        setToken('');
        onConnected(response.data.user);
      } else {
        setError(
          response && !response.success
            ? response.error
            : 'Invalid or revoked token. Please generate a new one.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`flex flex-col items-center justify-center overflow-y-auto bg-background text-foreground ${
        compact ? 'w-[340px] px-4 py-4' : 'h-screen px-5 py-6'
      }`}
    >
      <div className={`flex w-full flex-col ${compact ? 'gap-3' : 'max-w-[300px] gap-4'}`}>
        {/* Brand header */}
        <div className="flex items-center gap-2">
          <span
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
            aria-hidden="true"
          >
            <BookOpen className="size-4" />
          </span>
          <span className="text-[14px] font-semibold tracking-tight text-foreground">
            PaperPal
          </span>
        </div>

        {/* Revoked token notice */}
        {revoked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-xs leading-relaxed text-foreground"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>
              Your previous extension connection was revoked or expired. Connect again to resume.
            </span>
          </div>
        )}

        {/* Editorial headline + value copy */}
        <div className="space-y-1.5">
          <h1 className="font-serif text-[21px] font-medium leading-tight tracking-tight text-foreground">
            Your reading &amp; research companion
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Capture academic papers and web articles into your library, ask AI grounded in your
            collection, and copy instant citations.
          </p>
        </div>

        {/* Capabilities list (omitted in compact popup to keep height tight) */}
        {!compact && (
          <ul className="space-y-2 rounded-lg border border-border bg-card/60 px-3 py-2.5 text-xs text-muted-foreground">
            <li className="flex items-center gap-2">
              <FileText className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>1-click PDF &amp; article capture into folders</span>
            </li>
            <li className="flex items-center gap-2">
              <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>Streaming Q&amp;A cross-checked with your library</span>
            </li>
            <li className="flex items-center gap-2">
              <Quote className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>Instant APA, MLA, Chicago, IEEE, Harvard &amp; BibTeX</span>
            </li>
          </ul>
        )}

        {/* Primary Connect CTA */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={handleOpenConnect}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <span>Connect PaperPal</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </button>
          <p className="text-center text-[11px] text-muted-foreground">
            Opens PaperPal to pair automatically. This panel unlocks on its own.
          </p>
        </div>

        {/* Collapsible manual token fallback */}
        <div className="border-t border-border pt-3">
          <button
            type="button"
            onClick={() => {
              setShowManual((prev) => !prev);
              setError(null);
            }}
            aria-expanded={showManual}
            className="flex w-full items-center gap-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {showManual ? (
              <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <KeyRound className="size-3 shrink-0" aria-hidden="true" />
            <span>Paste a one-time token</span>
          </button>

          {showManual && (
            <form onSubmit={handleManualConnect} className="mt-2.5 space-y-2">
              <input
                type="text"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="pp_ext_..."
                aria-label="One-time extension token"
                autoComplete="off"
                spellCheck={false}
                disabled={submitting}
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
              {error && (
                <p role="alert" className="flex items-start gap-1.5 text-[11px] text-destructive">
                  <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}
              <button
                type="submit"
                disabled={submitting || !token.trim()}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    <span>Connecting…</span>
                  </>
                ) : (
                  <span>Connect with token</span>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
