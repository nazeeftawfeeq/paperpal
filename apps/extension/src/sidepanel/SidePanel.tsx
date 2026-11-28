import { useState, useEffect, useCallback } from 'react';
import ChatTab from './components/ChatTab';
import SearchTab from './components/SearchTab';
import CitationsTab from './components/CitationsTab';
import { STORAGE_KEYS } from '../shared/api/client';
import { CONNECT_URL } from '../shared/config';
import { AuthStatusData, MessageResponse } from '../shared/types/messages';
import { BookOpen, ExternalLink, FileText, Loader2, MessageSquare, Search } from 'lucide-react';

type TabType = 'chat' | 'search' | 'citations';

export default function SidePanel() {
  const [activeTab, setActiveTab] = useState<TabType>('chat');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [libraryStats, setLibraryStats] = useState<{ totalDocs: number; totalWebClips: number } | null>(null);

  const fetchLibraryStats = useCallback(async () => {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'getLibraryStats' });
      if (response.success && response.data) {
        setLibraryStats({
          totalDocs: response.data.document_count,
          totalWebClips: response.data.web_clip_count,
        });
      }
    } catch (err) {
      console.error('Failed to fetch library stats:', err);
    }
  }, []);

  useEffect(() => {
    const checkAuthStatus = async () => {
      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'getAuthStatus',
          verify: true,
        })) as MessageResponse<AuthStatusData>;
        if (response.success) {
          setIsAuthenticated(response.data.isAuthenticated);
        }
      } catch (err) {
        console.error('Failed to check auth status:', err);
      } finally {
        setLoading(false);
      }
    };

    void checkAuthStatus();

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.TOKEN]) {
        const nextToken = changes[STORAGE_KEYS.TOKEN].newValue;
        const connected = typeof nextToken === 'string' && nextToken.trim().length > 0;
        setIsAuthenticated(connected);
        if (!connected) {
          setLibraryStats(null);
        }
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      void fetchLibraryStats();
    }
  }, [isAuthenticated, fetchLibraryStats]);

  const handleConnect = () => {
    chrome.tabs.create({ url: CONNECT_URL });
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
        <div className="auth-icon" aria-hidden="true">
          <BookOpen size={28} color="#2563eb" />
        </div>
        <h2 className="auth-title">Connect PaperPal</h2>
        <p className="auth-subtitle" style={{ maxWidth: '260px' }}>
          Connect your PaperPal account to chat about pages, search your library, and generate
          citations. This panel updates automatically once connected.
        </p>
        <button
          type="button"
          onClick={handleConnect}
          className="btn btn-primary"
          style={{ padding: '10px 18px', gap: '8px' }}
        >
          <ExternalLink size={16} />
          Connect to PaperPal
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
