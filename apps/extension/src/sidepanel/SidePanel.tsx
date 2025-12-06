import { useState, useEffect } from 'react';
import ChatTab from './components/ChatTab';
import SearchTab from './components/SearchTab';
import CitationsTab from './components/CitationsTab';

type TabType = 'chat' | 'search' | 'citations';

export default function SidePanel() {
  const [activeTab, setActiveTab] = useState<TabType>('chat');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [libraryStats, setLibraryStats] = useState<{ totalDocs: number; totalWebClips: number } | null>(null);

  useEffect(() => {
    checkAuthStatus();
    // Fetch library stats immediately when side panel opens
    fetchLibraryStats();
  }, []);

  const checkAuthStatus = async () => {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getAuthStatus' });
      if (response.success) {
        setIsAuthenticated(response.data.isAuthenticated);
      }
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchLibraryStats = async () => {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getLibraryStats' });
      if (response.success && response.data) {
        setLibraryStats({
          totalDocs: response.data.document_count,
          totalWebClips: response.data.web_clip_count
        });
      }
    } catch (err) {
      console.error('Failed to fetch library stats:', err);
    }
  };

  if (loading) {
    return (
      <div style={{ padding: '20px', textAlign: 'center' }}>
        Loading...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div style={{ padding: '20px' }}>
        <h2 style={{ margin: '0 0 20px 0' }}>🎓 PaperPal</h2>
        <p style={{ color: '#666' }}>Please login through the extension popup to use the side panel.</p>
        <button
          onClick={() => {
            chrome.runtime.openOptionsPage();
          }}
          style={{
            padding: '10px 20px',
            backgroundColor: '#0d6efd',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
            marginTop: '15px'
          }}
        >
          Open Extension Popup
        </button>
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      backgroundColor: 'white'
    }}>
      {/* Header with pill-style tabs */}
      <div style={{
        borderBottom: '1px solid #f3f4f6',
        backgroundColor: 'white',
        padding: '16px 16px 12px 16px'
      }}>
        <div style={{
          display: 'flex',
          gap: '6px',
          padding: '4px',
          backgroundColor: '#f9fafb',
          borderRadius: '12px',
          border: '1px solid #e5e7eb'
        }}>
          <button
            onClick={() => setActiveTab('chat')}
            style={{
              flex: 1,
              padding: '10px 16px',
              backgroundColor: activeTab === 'chat' ? 'white' : 'transparent',
              color: activeTab === 'chat' ? '#1f2937' : '#6b7280',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: activeTab === 'chat' ? '600' : '500',
              transition: 'all 0.2s ease',
              boxShadow: activeTab === 'chat' ? '0 1px 3px rgba(0, 0, 0, 0.1)' : 'none'
            }}
          >
            💬 Chat
          </button>
          <button
            onClick={() => setActiveTab('search')}
            style={{
              flex: 1,
              padding: '10px 16px',
              backgroundColor: activeTab === 'search' ? 'white' : 'transparent',
              color: activeTab === 'search' ? '#1f2937' : '#6b7280',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: activeTab === 'search' ? '600' : '500',
              transition: 'all 0.2s ease',
              boxShadow: activeTab === 'search' ? '0 1px 3px rgba(0, 0, 0, 0.1)' : 'none'
            }}
          >
            🔍 Search
          </button>
          <button
            onClick={() => setActiveTab('citations')}
            style={{
              flex: 1,
              padding: '10px 16px',
              backgroundColor: activeTab === 'citations' ? 'white' : 'transparent',
              color: activeTab === 'citations' ? '#1f2937' : '#6b7280',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: activeTab === 'citations' ? '600' : '500',
              transition: 'all 0.2s ease',
              boxShadow: activeTab === 'citations' ? '0 1px 3px rgba(0, 0, 0, 0.1)' : 'none'
            }}
          >
            📋 Cite
          </button>
        </div>
      </div>

      {/* Tab content - Keep all tabs mounted to preserve state */}
      <div style={{ flex: 1, overflow: 'auto', backgroundColor: 'white' }}>
        <div style={{ display: activeTab === 'chat' ? 'flex' : 'none', height: '100%' }}>
          <ChatTab />
        </div>
        <div style={{ display: activeTab === 'search' ? 'block' : 'none', height: '100%' }}>
          <SearchTab
            totalDocs={libraryStats?.totalDocs ?? 0}
            totalWebClips={libraryStats?.totalWebClips ?? 0}
            statsLoaded={libraryStats !== null}
          />
        </div>
        <div style={{ display: activeTab === 'citations' ? 'block' : 'none', height: '100%' }}>
          <CitationsTab />
        </div>
      </div>
    </div>
  );
}
