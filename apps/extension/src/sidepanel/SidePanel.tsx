import { useState, useEffect } from 'react';
import ChatTab from './components/ChatTab';
import SearchTab from './components/SearchTab';
import CitationsTab from './components/CitationsTab';
import { MessageSquare, Search, FileText, Loader2 } from 'lucide-react';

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
      <div className="auth-container">
        <Loader2 className="animate-spin" size={24} color="#2563eb" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="auth-container">
        <div className="auth-icon">
          🎓
        </div>
        <h2 className="auth-title">PaperPal Side Panel</h2>
        <p className="auth-subtitle" style={{ maxWidth: '240px' }}>
          Please login through the extension popup to access the AI assistant and your library.
        </p>
        <button
          onClick={() => {
            // This might not work in all contexts, but it's a fallback
            alert('Please click the extension icon in your toolbar to login.');
          }}
          className="btn btn-primary"
        >
          Open Extension Popup
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen">
      {/* Header with pill-style tabs */}
      <div className="sidepanel-header">
        <div className="tab-nav">
          <button
            onClick={() => setActiveTab('chat')}
            className={`tab-btn ${activeTab === 'chat' ? 'active' : ''}`}
          >
            <MessageSquare size={16} />
            Chat
          </button>
          <button
            onClick={() => setActiveTab('search')}
            className={`tab-btn ${activeTab === 'search' ? 'active' : ''}`}
          >
            <Search size={16} />
            Search
          </button>
          <button
            onClick={() => setActiveTab('citations')}
            className={`tab-btn ${activeTab === 'citations' ? 'active' : ''}`}
          >
            <FileText size={16} />
            Cite
          </button>
        </div>
      </div>

      {/* Tab content - Keep all tabs mounted to preserve state */}
      <div className="flex-1 overflow-hidden relative" style={{ backgroundColor: 'white' }}>
        <div className={`absolute inset-0 ${activeTab === 'chat' ? '' : 'hidden'}`}>
          <ChatTab />
        </div>
        <div className={`absolute inset-0 ${activeTab === 'search' ? '' : 'hidden'}`}>
          <SearchTab
            totalDocs={libraryStats?.totalDocs ?? 0}
            totalWebClips={libraryStats?.totalWebClips ?? 0}
            statsLoaded={libraryStats !== null}
          />
        </div>
        <div className={`absolute inset-0 ${activeTab === 'citations' ? '' : 'hidden'}`}>
          <CitationsTab />
        </div>
      </div>
    </div>
  );
}
