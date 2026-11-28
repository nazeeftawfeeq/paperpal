import React, { useState, useEffect } from 'react';
import { STORAGE_KEYS } from '../shared/api/client';
import { CONNECT_URL, WEB_URL } from '../shared/config';
import { User } from '../shared/types/api';
import { AuthStatusData, MessageResponse } from '../shared/types/messages';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clipboard,
  KeyRound,
  Library,
  Loader2,
  MessageSquare,
  Unlink,
} from 'lucide-react';

function getDisplayName(user: User | null): string {
  if (!user) return 'Connected';
  const full = [user.first_name?.trim(), user.last_name?.trim()].filter(Boolean).join(' ');
  return full || user.username || user.email || 'Connected';
}

function getInitials(user: User | null): string {
  const name = getDisplayName(user);
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getExtensionVersion(): string {
  try {
    return chrome.runtime?.getManifest?.().version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export default function Popup() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);
  const [revokedNotice, setRevokedNotice] = useState(false);

  // Manual one-time token fallback (for browsers where externally_connectable is unavailable)
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [manualConnecting, setManualConnecting] = useState(false);
  const [error, setError] = useState('');

  const [clipStatus, setClipStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [clipMessage, setClipMessage] = useState('');

  useEffect(() => {
    void checkAuthStatus();
    void checkClippingStatus();

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;

      if (changes[STORAGE_KEYS.TOKEN]) {
        const nextToken = changes[STORAGE_KEYS.TOKEN].newValue;
        const connected = typeof nextToken === 'string' && nextToken.trim().length > 0;
        setIsAuthenticated(connected);
        if (connected) {
          setRevokedNotice(false);
          setError('');
          setManualToken('');
          setShowManualToken(false);
        } else {
          setUser(null);
        }
      }
      if (changes[STORAGE_KEYS.USER]) {
        setUser((changes[STORAGE_KEYS.USER].newValue as User | null) ?? null);
      }
      if (changes.clippingStatus) {
        setClipStatus(changes.clippingStatus.newValue || 'idle');
      }
      if (changes.clippingMessage) {
        setClipMessage(changes.clippingMessage.newValue || '');
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  const checkAuthStatus = async () => {
    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'getAuthStatus',
        verify: true,
      })) as MessageResponse<AuthStatusData>;
      if (response.success) {
        setIsAuthenticated(response.data.isAuthenticated);
        setUser(response.data.user);
        setRevokedNotice(Boolean(response.data.revoked));
      }
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setLoading(false);
    }
  };

  const checkClippingStatus = async () => {
    try {
      const result = await chrome.storage.local.get(['clippingStatus', 'clippingMessage']);
      if (result.clippingStatus && result.clippingStatus !== 'idle') {
        setClipStatus(result.clippingStatus);
        setClipMessage(result.clippingMessage || '');
      }
    } catch (err) {
      console.error('Failed to check clipping status:', err);
    }
  };

  const handleOpenConnect = () => {
    chrome.tabs.create({ url: CONNECT_URL });
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualToken.trim();
    if (!trimmed) return;

    setError('');
    setManualConnecting(true);
    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'connectWithToken',
        token: trimmed,
      })) as MessageResponse<AuthStatusData>;

      if (response.success) {
        setIsAuthenticated(true);
        setUser(response.data.user);
        setRevokedNotice(false);
        setManualToken('');
        setShowManualToken(false);
      } else {
        setError(response.error || 'Could not verify that token.');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to connect. Please try again.';
      setError(message);
    } finally {
      setManualConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await chrome.runtime.sendMessage({ action: 'disconnect' });
      setIsAuthenticated(false);
      setUser(null);
      setRevokedNotice(false);
    } catch (err) {
      console.error('Disconnect failed:', err);
    } finally {
      setDisconnecting(false);
    }
  };

  const handleClipPage = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab.id) return;

      let response;
      try {
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      } catch {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['src/content/index.ts'],
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      }

      if (!response.success) {
        throw new Error('Failed to extract page data');
      }

      await chrome.runtime.sendMessage({
        action: 'clipPage',
        data: response.data,
      });
    } catch (err: unknown) {
      setClipStatus('error');
      setClipMessage(err instanceof Error ? err.message : 'Error clipping page');
    }
  };

  const handleOpenChat = async () => {
    try {
      const currentWindow = await chrome.windows.getCurrent();
      if (currentWindow.id !== undefined) {
        await chrome.sidePanel.open({ windowId: currentWindow.id });
        window.close();
      }
    } catch (err) {
      console.error('Failed to open side panel:', err);
      setError('Failed to open side panel. Try right-clicking the extension icon.');
    }
  };

  const handleOpenLibrary = () => {
    chrome.tabs.create({ url: `${WEB_URL}/library` });
  };

  if (loading) {
    return (
      <div className="popup-loading" role="status" aria-label="Checking PaperPal connection">
        <Loader2 className="animate-spin" size={16} aria-hidden="true" />
        <span>Checking connection…</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="popup-shell">
        <header className="popup-header">
          <div className="brand-row">
            <span className="brand-mark" aria-hidden="true">
              <BookOpen size={13} />
            </span>
            <span className="brand-name">PaperPal</span>
          </div>
          <span className="popup-version">v{getExtensionVersion()}</span>
        </header>

        <main className="popup-connect-body">
          <div className="popup-connect-copy">
            <h1 className="popup-connect-title">Connect your library</h1>
            <p className="popup-connect-subtitle">
              Clip articles, search your papers, and ask questions about web pages right from
              Chrome.
            </p>
          </div>

          {revokedNotice && (
            <div className="info-message" role="status">
              <AlertCircle size={14} className="alert-icon" aria-hidden="true" />
              <span>Your previous connection was revoked. Connect again to continue.</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleOpenConnect}
            className="btn btn-primary w-full popup-cta"
          >
            <span>Connect PaperPal</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </main>

        <footer className="popup-token-footer">
          <button
            type="button"
            aria-expanded={showManualToken}
            onClick={() => {
              setShowManualToken((prev) => !prev);
              setError('');
            }}
            className="manual-toggle-btn"
          >
            <span className="manual-toggle-label">
              <KeyRound size={12} aria-hidden="true" />
              <span>Paste a one-time token</span>
            </span>
            {showManualToken ? (
              <ChevronUp size={13} aria-hidden="true" />
            ) : (
              <ChevronDown size={13} aria-hidden="true" />
            )}
          </button>

          {showManualToken && (
            <form onSubmit={handleManualConnect} className="manual-connect-form">
              <input
                type="password"
                placeholder="pp_ext_..."
                aria-label="One-time extension token"
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                className="input input-mono"
                autoComplete="off"
                spellCheck={false}
                required
              />

              {error && (
                <div className="error-message" role="alert">
                  <AlertCircle size={14} className="alert-icon" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={manualConnecting || !manualToken.trim()}
                className="btn btn-secondary w-full"
              >
                {manualConnecting ? (
                  <>
                    <Loader2 className="animate-spin" size={13} aria-hidden="true" />
                    <span>Verifying…</span>
                  </>
                ) : (
                  <span>Connect with token</span>
                )}
              </button>
            </form>
          )}
        </footer>
      </div>
    );
  }

  const displayName = getDisplayName(user);

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <div className="brand-row">
          <span className="brand-mark" aria-hidden="true">
            <BookOpen size={13} />
          </span>
          <span className="brand-name">PaperPal</span>
        </div>
        <div
          className="user-avatar"
          title={user?.email ? `${displayName} (${user.email})` : displayName}
          aria-label={displayName}
        >
          {getInitials(user)}
        </div>
      </header>

      <main>
        <section className="popup-clip-section">
          <div className="popup-section-head">
            <h2 className="popup-section-title">Current page</h2>
            <span className="popup-section-hint">Save to library</span>
          </div>

          <button
            type="button"
            onClick={handleClipPage}
            disabled={clipStatus === 'loading' || clipStatus === 'success'}
            className={`btn w-full popup-cta ${
              clipStatus === 'success' ? 'btn-success' : 'btn-primary'
            }`}
          >
            {clipStatus === 'loading' ? (
              <Loader2 className="animate-spin" size={14} aria-hidden="true" />
            ) : clipStatus === 'success' ? (
              <Check size={14} aria-hidden="true" />
            ) : clipStatus === 'error' ? (
              <AlertCircle size={14} aria-hidden="true" />
            ) : (
              <Clipboard size={14} aria-hidden="true" />
            )}
            <span>
              {clipStatus === 'loading'
                ? 'Clipping…'
                : clipStatus === 'success'
                  ? 'Saved to library'
                  : clipStatus === 'error'
                    ? 'Retry clip'
                    : 'Clip to library'}
            </span>
          </button>

          {clipMessage && (
            <div
              role={clipStatus === 'error' ? 'alert' : 'status'}
              className={`clip-status ${
                clipStatus === 'success' ? 'clip-status-success' : 'clip-status-error'
              }`}
            >
              {clipMessage}
            </div>
          )}
        </section>

        <nav className="popup-menu" aria-label="Quick actions">
          <button type="button" className="popup-menu-item" onClick={handleOpenChat}>
            <span className="popup-menu-icon" aria-hidden="true">
              <MessageSquare size={14} />
            </span>
            <span className="popup-menu-text">
              <span className="popup-menu-title">Open side panel</span>
              <span className="popup-menu-desc">Ask, search &amp; cite this page</span>
            </span>
            <ChevronRight size={14} className="popup-menu-trailing" aria-hidden="true" />
          </button>

          <button type="button" className="popup-menu-item" onClick={handleOpenLibrary}>
            <span className="popup-menu-icon" aria-hidden="true">
              <Library size={14} />
            </span>
            <span className="popup-menu-text">
              <span className="popup-menu-title">Open library</span>
              <span className="popup-menu-desc">Browse your saved papers</span>
            </span>
            <ArrowUpRight size={14} className="popup-menu-trailing" aria-hidden="true" />
          </button>
        </nav>

        {error && (
          <div className="popup-inline-error">
            <div className="error-message" role="alert">
              <AlertCircle size={14} className="alert-icon" aria-hidden="true" />
              <span>{error}</span>
            </div>
          </div>
        )}
      </main>

      <footer className="popup-footer">
        <div className="popup-connection" title={user?.email || displayName}>
          <span className="popup-status-dot" aria-hidden="true" />
          <span className="popup-user-name">{displayName}</span>
        </div>
        <button
          type="button"
          onClick={handleDisconnect}
          disabled={disconnecting}
          className="btn btn-danger-ghost popup-disconnect-btn"
          title="Revoke this extension's access token and disconnect"
        >
          {disconnecting ? (
            <Loader2 className="animate-spin" size={12} aria-hidden="true" />
          ) : (
            <Unlink size={12} aria-hidden="true" />
          )}
          <span>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</span>
        </button>
      </footer>
    </div>
  );
}
