import { useState, useEffect } from 'react';
import ChatTab from './components/ChatTab';
import SearchTab from './components/SearchTab';
import CitationsTab from './components/CitationsTab';

type TabType = 'chat' | 'search' | 'citations';

export default function SidePanel() {
  const [activeTab, setActiveTab] = useState<TabType>('chat');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkAuthStatus();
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* Header with tabs */}
      <div style={{ borderBottom: '1px solid #ddd', backgroundColor: '#f8f9fa' }}>
        <div style={{ display: 'flex', padding: '10px' }}>
          <button
            onClick={() => setActiveTab('chat')}
            style={{
              flex: 1,
              padding: '10px',
              backgroundColor: activeTab === 'chat' ? '#0d6efd' : 'white',
              color: activeTab === 'chat' ? 'white' : '#333',
              border: '1px solid #ddd',
              borderRadius: '4px 0 0 4px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: activeTab === 'chat' ? 'bold' : 'normal'
            }}
          >
            💬 Chat
          </button>
          <button
            onClick={() => setActiveTab('search')}
            style={{
              flex: 1,
              padding: '10px',
              backgroundColor: activeTab === 'search' ? '#0d6efd' : 'white',
              color: activeTab === 'search' ? 'white' : '#333',
              border: '1px solid #ddd',
              borderLeft: 'none',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: activeTab === 'search' ? 'bold' : 'normal'
            }}
          >
            🔍 Search
          </button>
          <button
            onClick={() => setActiveTab('citations')}
            style={{
              flex: 1,
              padding: '10px',
              backgroundColor: activeTab === 'citations' ? '#0d6efd' : 'white',
              color: activeTab === 'citations' ? 'white' : '#333',
              border: '1px solid #ddd',
              borderLeft: 'none',
              borderRadius: '0 4px 4px 0',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: activeTab === 'citations' ? 'bold' : 'normal'
            }}
          >
            📋 Citations
          </button>
        </div>
      </div>

      {/* Tab content */}
      <div style={{ flex: 1, overflow: 'auto' }}>
        {activeTab === 'chat' && <ChatTab />}
        {activeTab === 'search' && <SearchTab />}
        {activeTab === 'citations' && <CitationsTab />}
      </div>
    </div>
  );
}
