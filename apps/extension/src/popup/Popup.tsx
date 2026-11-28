import React, { useState, useEffect } from 'react';
import { authApi } from '../shared/api/client';
import { WEB_URL } from '../shared/config';
import { User } from '../shared/types/api';
import { LogOut, MessageSquare, Library, Clipboard, Check, AlertCircle, Loader2 } from 'lucide-react';

export default function Popup() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [clipStatus, setClipStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [clipMessage, setClipMessage] = useState('');

  useEffect(() => {
    checkAuthStatus();
    checkClippingStatus();

    // Listen for storage changes to update clipping status in real-time
    const handleStorageChange = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
      if (areaName === 'local') {
        if (changes.clippingStatus) {
          setClipStatus(changes.clippingStatus.newValue || 'idle');
        }
        if (changes.clippingMessage) {
          setClipMessage(changes.clippingMessage.newValue || '');
        }
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);

    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  const checkAuthStatus = async () => {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getAuthStatus' });
      if (response.success) {
        setIsAuthenticated(response.data.isAuthenticated);
        setUser(response.data.user);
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

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoginLoading(true);

    try {
      await authApi.login(username, password);
      const userData = await authApi.getCurrentUser();
      setUser(userData);
      setIsAuthenticated(true);
      setUsername('');
      setPassword('');
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Login failed. Please check your credentials.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await chrome.runtime.sendMessage({ action: 'logout' });
      setIsAuthenticated(false);
      setUser(null);
    } catch (err) {
      console.error('Logout failed:', err);
    }
  };

  const handleClipPage = async () => {
    // The background script will manage the status in chrome.storage
    // which will be reflected here via the storage listener

    try {
      // Get current tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab.id) return;

      // Try to extract page data via content script
      let response;
      try {
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      } catch (err) {
        // Content script not loaded - inject it
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['src/content/index.ts']
        });
        // Wait a bit for script to load
        await new Promise(resolve => setTimeout(resolve, 100));
        // Try again
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      }

      if (!response.success) {
        throw new Error('Failed to extract page data');
      }

      // Send to background to clip - it will handle status updates
      await chrome.runtime.sendMessage({
        action: 'clipPage',
        data: response.data
      });

      // Status will be updated via storage listener
    } catch (err: any) {
      // Update status directly on error
      setClipStatus('error');
      setClipMessage(err.message || 'Error clipping page');
    }
  };

  const handleOpenChat = async () => {
    try {
      // Try to open side panel directly first
      const currentWindow = await chrome.windows.getCurrent();
      if (currentWindow.id !== undefined) {
        await chrome.sidePanel.open({ windowId: currentWindow.id });
        window.close(); // Close popup
      }
    } catch (error) {
      console.error('Failed to open side panel:', error);
      setError('Failed to open side panel. Please try right-clicking the extension icon.');
    }
  };

  const handleOpenLibrary = () => {
    chrome.tabs.create({ url: `${WEB_URL}/library` });
  };

  if (loading) {
    return (
      <div className="auth-container" style={{ width: '360px', minHeight: '400px' }}>
        <Loader2 className="animate-spin" size={24} color="#2563eb" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="auth-container" style={{ width: '360px', minHeight: '450px' }}>
        <div className="auth-icon">
          🎓
        </div>
        <h2 className="auth-title">Welcome Back</h2>
        <p className="auth-subtitle">
          Sign in to access your research library and AI assistant
        </p>

        <form onSubmit={handleLogin} className="w-full">
          <div className="form-group">
            <input
              type="text"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="input"
              required
            />
          </div>

          <div className="form-group">
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
              required
            />
          </div>

          {error && (
            <div className="error-message">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loginLoading}
            className="btn btn-primary w-full"
            style={{ padding: '10px' }}
          >
            {loginLoading ? (
              <>
                <Loader2 className="animate-spin" size={16} style={{ marginRight: '8px' }} />
                Signing in...
              </>
            ) : 'Sign In'}
          </button>
        </form>
        
        <div style={{ marginTop: 'auto', paddingTop: '20px', fontSize: '12px', color: '#9ca3af' }}>
          PaperPal Extension v1.0
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-gray-50" style={{ width: '360px', minHeight: '400px' }}>
      {/* Header */}
      <div className="popup-header">
        <div className="brand">
          <span>🎓</span>
          <span>PaperPal</span>
        </div>
        <div className="user-avatar">
          {user?.username?.charAt(0).toUpperCase()}
        </div>
      </div>

      {/* Main Content */}
      <div className="dashboard-content">
        {/* Clip Card */}
        <div className="card clip-card">
          <div className="clip-header">
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '600', color: '#111827' }}>Current Page</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#4b5563' }}>Save this page to your library</p>
            </div>
            <div className="clip-icon">
              <Clipboard size={20} />
            </div>
          </div>
          
          <button
            onClick={handleClipPage}
            disabled={clipStatus === 'loading' || clipStatus === 'success'}
            className={`btn w-full justify-center ${
              clipStatus === 'success' ? 'btn-success' : 
              clipStatus === 'error' ? 'btn-primary' : // Use primary for error to allow retry
              'btn-primary'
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
            {clipStatus === 'loading' ? 'Clipping...' : 
             clipStatus === 'success' ? 'Saved!' : 
             clipStatus === 'error' ? 'Retry Clip' : 
             'Clip to Library'}
          </button>
          
          {clipMessage && (
            <div style={{ 
              marginTop: '8px', 
              fontSize: '12px', 
              textAlign: 'center',
              color: clipStatus === 'success' ? '#059669' : '#dc2626'
            }}>
              {clipMessage}
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="action-grid">
          <div className="card action-card card-hover" onClick={handleOpenChat}>
            <div className="action-icon-wrapper" style={{ backgroundColor: '#f3e8ff', color: '#9333ea' }}>
              <MessageSquare size={20} />
            </div>
            <span style={{ fontSize: '13px', fontWeight: '500', color: '#111827' }}>AI Chat</span>
          </div>

          <div className="card action-card card-hover" onClick={handleOpenLibrary}>
            <div className="action-icon-wrapper" style={{ backgroundColor: '#ffedd5', color: '#ea580c' }}>
              <Library size={20} />
            </div>
            <span style={{ fontSize: '13px', fontWeight: '500', color: '#111827' }}>Library</span>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="popup-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#059669', fontWeight: '500' }}>
          <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#059669' }}></div>
          Connected
        </div>
        <button 
          onClick={handleLogout}
          className="btn-ghost"
          style={{ padding: '4px 8px', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px' }}
        >
          <LogOut size={14} />
          Logout
        </button>
      </div>
    </div>
  );
}
