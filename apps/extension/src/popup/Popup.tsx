import React, { useState, useEffect } from 'react';
import { STORAGE_KEYS } from '../shared/api/client';
import { CONNECT_URL, WEB_URL } from '../shared/config';
import { User } from '../shared/types/api';
import { AuthStatusData, MessageResponse } from '../shared/types/messages';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  ExternalLink,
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
    } catch (err: any) {
      setError(err?.message || 'Failed to connect. Please try again.');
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
    } catch (err: any) {
      setClipStatus('error');
      setClipMessage(err.message || 'Error clipping page');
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
      setError('Failed to open side panel. Please try right-clicking the extension icon.');
    }
  };

  const handleOpenLibrary = () => {
    chrome.tabs.create({ url: `${WEB_URL}/library` });
  };

  if (loading) {
    return (
      <div className="auth-container" style={{ width: '360px', minHeight: '360px' }}>
        <Loader2 className="animate-spin" size={24} color="#2563eb" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="auth-container" style={{ width: '360px', minHeight: '380px' }}>
        <div className="auth-icon" aria-hidden="true">
          <BookOpen size={28} color="#2563eb" />
        </div>
        <h2 className="auth-title">Connect PaperPal</h2>
        <p className="auth-subtitle">
          Sign in with Google or GitHub in PaperPal to clip pages, search your library, and chat
          with articles.
        </p>

        {revokedNotice && (
          <div className="info-message w-full">
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>Your previous connection was revoked. Connect again to continue.</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleOpenConnect}
          className="btn btn-primary w-full"
          style={{ padding: '10px 16px', gap: '8px' }}
        >
          <ExternalLink size={16} />
          Connect to PaperPal
        </button>

        <div className="manual-connect-section w-full">
          <button
            type="button"
            onClick={() => {
              setShowManualToken((prev) => !prev);
              setError('');
            }}
            className="manual-toggle-btn"
          >
            <KeyRound size={13} />
            <span>Have a one-time token? Paste manually</span>
            {showManualToken ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {showManualToken && (
            <form onSubmit={handleManualConnect} className="manual-connect-form">
              <input
                type="password"
                placeholder="pp_ext_..."
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                className="input"
                autoComplete="off"
                spellCheck={false}
                required
              />

              {error && (
                <div className="error-message" style={{ marginTop: '8px', marginBottom: 0 }}>
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={manualConnecting || !manualToken.trim()}
                className="btn btn-secondary w-full"
                style={{ marginTop: '8px', padding: '8px 12px', gap: '6px' }}
              >
                {manualConnecting ? (
                  <>
                    <Loader2 className="animate-spin" size={14} />
                    Verifying...
                  </>
                ) : (
                  'Connect with token'
                )}
              </button>
            </form>
          )}
        </div>

        <div style={{ marginTop: 'auto', paddingTop: '20px', fontSize: '12px', color: '#9ca3af' }}>
          PaperPal Extension v1.0.0
        </div>
      </div>
    );
  }

  const displayName = getDisplayName(user);

  return (
    <div className="flex flex-col h-full bg-gray-50" style={{ width: '360px', minHeight: '400px' }}>
      {/* Header */}
      <div className="popup-header">
        <div className="brand">
          <BookOpen size={18} color="#2563eb" />
          <span>PaperPal</span>
        </div>
        <div
          className="user-avatar"
          title={user?.email ? `${displayName} (${user.email})` : displayName}
        >
          {getInitials(user)}
        </div>
      </div>

      {/* Main Content */}
      <div className="dashboard-content">
        {/* Clip Card */}
        <div className="card clip-card">
          <div className="clip-header">
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '600', color: '#111827' }}>
                Current Page
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#4b5563' }}>
                Save this page to your library
              </p>
            </div>
            <div className="clip-icon">
              <Clipboard size={20} />
            </div>
          </div>

          <button
            onClick={handleClipPage}
            disabled={clipStatus === 'loading' || clipStatus === 'success'}
            className={`btn w-full justify-center ${
              clipStatus === 'success' ? 'btn-success' : 'btn-primary'
            }`}
            style={{ padding: '10px' }}
          >
            {clipStatus === 'loading' ? (
              <Loader2 className="animate-spin" size={16} style={{ marginRight: '8px' }} />
            ) : clipStatus === 'success' ? (
              <Check size={16} style={{ marginRight: '8px' }} />
            ) : clipStatus === 'error' ? (
              <AlertCircle size={16} style={{ marginRight: '8px' }} />
            ) : (
              <Clipboard size={16} style={{ marginRight: '8px' }} />
            )}
            {clipStatus === 'loading'
              ? 'Clipping...'
              : clipStatus === 'success'
                ? 'Saved!'
                : clipStatus === 'error'
                  ? 'Retry Clip'
                  : 'Clip to Library'}
          </button>

          {clipMessage && (
            <div
              style={{
                marginTop: '8px',
                fontSize: '12px',
                textAlign: 'center',
                color: clipStatus === 'success' ? '#059669' : '#dc2626',
              }}
            >
              {clipMessage}
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="action-grid">
          <div className="card action-card card-hover" onClick={handleOpenChat}>
            <div
              className="action-icon-wrapper"
              style={{ backgroundColor: '#f3e8ff', color: '#9333ea' }}
            >
              <MessageSquare size={20} />
            </div>
            <span style={{ fontSize: '13px', fontWeight: '500', color: '#111827' }}>AI Chat</span>
          </div>

          <div className="card action-card card-hover" onClick={handleOpenLibrary}>
            <div
              className="action-icon-wrapper"
              style={{ backgroundColor: '#ffedd5', color: '#ea580c' }}
            >
              <Library size={20} />
            </div>
            <span style={{ fontSize: '13px', fontWeight: '500', color: '#111827' }}>Library</span>
          </div>
        </div>

        {error && (
          <div className="error-message" style={{ marginBottom: 0 }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="popup-footer">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            color: '#059669',
            fontWeight: '500',
            minWidth: 0,
          }}
          title={user?.email || displayName}
        >
          <div
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: '#059669',
              flexShrink: 0,
            }}
          />
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {displayName}
          </span>
        </div>
        <button
          type="button"
          onClick={handleDisconnect}
          disabled={disconnecting}
          className="btn-ghost"
          style={{
            padding: '4px 8px',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            flexShrink: 0,
          }}
          title="Revoke this extension's access token and disconnect"
        >
          {disconnecting ? <Loader2 className="animate-spin" size={14} /> : <Unlink size={14} />}
          {disconnecting ? 'Disconnecting...' : 'Disconnect'}
        </button>
      </div>
    </div>
  );
}
