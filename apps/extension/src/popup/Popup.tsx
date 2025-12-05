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
    <div style={{ width: '350px', padding: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <h2 style={{ margin: 0 }}>🎓 PaperPal</h2>
        <button
          onClick={handleLogout}
          style={{
            padding: '5px 10px',
            fontSize: '12px',
            backgroundColor: '#dc3545',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer'
          }}
        >
          Logout
        </button>
      </div>

      <div style={{ marginBottom: '20px', padding: '10px', backgroundColor: '#f8f9fa', borderRadius: '4px' }}>
        <div style={{ fontSize: '13px', color: '#666' }}>
          ● {user?.email}
        </div>
        <div style={{ fontSize: '12px', color: '#198754', marginTop: '5px' }}>
          Connected to localhost:8000 ✓
        </div>
      </div>

      <div style={{ marginBottom: '20px' }}>
        <h3 style={{ fontSize: '14px', marginBottom: '10px' }}>Quick Actions</h3>

        <button
          onClick={handleClipPage}
          style={{
            width: '100%',
            padding: '12px',
            marginBottom: '10px',
            backgroundColor: 'white',
            border: '1px solid #ddd',
            borderRadius: '4px',
            cursor: 'pointer',
            fontSize: '14px',
            textAlign: 'left'
          }}
        >
          📋 Clip This Page
        </button>

        <button
          onClick={handleOpenChat}
          style={{
            width: '100%',
            padding: '12px',
            marginBottom: '10px',
            backgroundColor: 'white',
            border: '1px solid #ddd',
            borderRadius: '4px',
            cursor: 'pointer',
            fontSize: '14px',
            textAlign: 'left'
          }}
        >
          🤖 Chat with Page
        </button>

        <button
          onClick={handleOpenLibrary}
          style={{
            width: '100%',
            padding: '12px',
            backgroundColor: 'white',
            border: '1px solid #ddd',
            borderRadius: '4px',
            cursor: 'pointer',
            fontSize: '14px',
            textAlign: 'left'
          }}
        >
          📚 Open Library
        </button>
      </div>
    </div>
  );
}
