import React, { useState, useEffect } from 'react';
import { authApi } from '../shared/api/client';
import { User } from '../shared/types/api';

export default function Popup() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  useEffect(() => {
    checkAuthStatus();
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
        alert('Failed to extract page data');
        return;
      }

      // Send to background to clip
      const clipResponse = await chrome.runtime.sendMessage({
        action: 'clipPage',
        data: response.data
      });

      if (clipResponse.success) {
        const message = clipResponse.data.is_duplicate
          ? '✓ This page was already in your library!'
          : '✓ Page clipped successfully!';
        alert(message);
      } else {
        alert('Failed to clip page: ' + clipResponse.error);
      }
    } catch (err: any) {
      alert('Error: ' + err.message + '\n\nTip: Try reloading the page first.');
    }
  };

  const handleOpenChat = async () => {
    try {
      // Try to open side panel directly first
      const currentWindow = await chrome.windows.getCurrent();
      if (currentWindow.id !== undefined) {
        await chrome.sidePanel.open({ windowId: currentWindow.id });
      }
    } catch (error) {
      console.error('Failed to open side panel:', error);
      setError('Failed to open side panel. Please try right-clicking the extension icon.');
    }
  };

  const handleOpenLibrary = () => {
    chrome.tabs.create({ url: 'http://localhost:5173/library' });
  };

  if (loading) {
    return (
      <div style={{ width: '350px', padding: '20px', textAlign: 'center' }}>
        Loading...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div style={{ width: '350px', padding: '20px' }}>
        <h2 style={{ margin: '0 0 20px 0' }}>🎓 PaperPal</h2>
        <p style={{ marginBottom: '20px', color: '#666' }}>Login to start</p>

        <form onSubmit={handleLogin}>
          <div style={{ marginBottom: '15px' }}>
            <input
              type="text"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{
                width: '100%',
                padding: '10px',
                border: '1px solid #ddd',
                borderRadius: '4px',
                fontSize: '14px'
              }}
              required
            />
          </div>

          <div style={{ marginBottom: '15px' }}>
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{
                width: '100%',
                padding: '10px',
                border: '1px solid #ddd',
                borderRadius: '4px',
                fontSize: '14px'
              }}
              required
            />
          </div>

          {error && (
            <div style={{ color: 'red', marginBottom: '15px', fontSize: '13px' }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loginLoading}
            style={{
              width: '100%',
              padding: '10px',
              backgroundColor: '#0d6efd',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              fontSize: '14px',
              cursor: loginLoading ? 'not-allowed' : 'pointer',
              opacity: loginLoading ? 0.6 : 1
            }}
          >
            {loginLoading ? 'Logging in...' : 'Login'}
          </button>
        </form>

        <div style={{ marginTop: '15px', fontSize: '13px', textAlign: 'center', color: '#666' }}>
          Backend: <span style={{ color: '#198754' }}>localhost:8000</span>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      width: '360px',
      minHeight: '280px',
      backgroundColor: 'white',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      position: 'relative'
    }}>
      {/* Floating clip button - top right */}
      <button
        onClick={handleClipPage}
        title="Clip This Page"
        style={{
          position: 'absolute',
          top: '16px',
          right: '16px',
          padding: '10px',
          fontSize: '18px',
          backgroundColor: 'rgba(37, 99, 235, 0.08)',
          color: '#2563eb',
          border: '1px solid rgba(37, 99, 235, 0.2)',
          borderRadius: '10px',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10,
          backdropFilter: 'blur(10px)'
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = 'rgba(37, 99, 235, 0.15)';
          e.currentTarget.style.transform = 'scale(1.05)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = 'rgba(37, 99, 235, 0.08)';
          e.currentTarget.style.transform = 'scale(1)';
        }}
      >
        📋
      </button>

      {/* Header */}
      <div style={{ padding: '24px 24px 20px 24px' }}>
        <h2 style={{
          margin: '0 0 6px 0',
          fontSize: '22px',
          fontWeight: '600',
          color: '#1f2937',
          letterSpacing: '-0.02em'
        }}>
          🎓 PaperPal
        </h2>
        <div style={{ fontSize: '13px', color: '#6b7280' }}>
          {user?.email}
        </div>
      </div>

      {/* Main content */}
      <div style={{ padding: '0 24px 24px 24px' }}>
        {/* Primary action */}
        <div
          onClick={handleOpenChat}
          style={{
            padding: '16px',
            backgroundColor: '#f9fafb',
            border: '1px solid #e5e7eb',
            borderRadius: '10px',
            cursor: 'pointer',
            marginBottom: '12px',
            transition: 'all 0.2s ease',
            textAlign: 'left'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#f3f4f6';
            e.currentTarget.style.borderColor = '#2563eb';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = '#f9fafb';
            e.currentTarget.style.borderColor = '#e5e7eb';
          }}
        >
          <div style={{ fontSize: '15px', fontWeight: '600', color: '#1f2937', marginBottom: '4px' }}>
            🤖 Open Side Panel
          </div>
          <div style={{ fontSize: '12px', color: '#6b7280', lineHeight: '1.5' }}>
            Chat • Search • Citations
          </div>
        </div>

        {/* Secondary action */}
        <button
          onClick={handleOpenLibrary}
          style={{
            width: '100%',
            padding: '14px 16px',
            backgroundColor: 'white',
            border: '1px solid #e5e7eb',
            borderRadius: '10px',
            cursor: 'pointer',
            fontSize: '14px',
            fontWeight: '500',
            color: '#4b5563',
            textAlign: 'left',
            transition: 'all 0.2s ease',
            marginBottom: '16px'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#f9fafb';
            e.currentTarget.style.borderColor = '#d1d5db';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'white';
            e.currentTarget.style.borderColor = '#e5e7eb';
          }}
        >
          📚 Open Library
        </button>

        {/* Status footer */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingTop: '16px',
          borderTop: '1px solid #f3f4f6'
        }}>
          <div style={{
            fontSize: '11px',
            color: '#059669',
            fontWeight: '500',
            display: 'flex',
            alignItems: 'center',
            gap: '4px'
          }}>
            <span style={{ fontSize: '8px' }}>●</span> Connected
          </div>
          <button
            onClick={handleLogout}
            style={{
              padding: '6px 10px',
              fontSize: '11px',
              backgroundColor: 'transparent',
              color: '#dc2626',
              border: '1px solid #fecaca',
              borderRadius: '6px',
              cursor: 'pointer',
              fontWeight: '500',
              transition: 'all 0.2s ease'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = '#fef2f2';
              e.currentTarget.style.borderColor = '#dc2626';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.borderColor = '#fecaca';
            }}
          >
            Logout
          </button>
        </div>
      </div>
    </div>
  );
}
