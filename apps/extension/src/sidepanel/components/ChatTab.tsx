import React, { useState, useEffect, useRef } from 'react';
import { PageMetadata, MessageResponse } from '../../shared/types/messages';
import { RelatedDocument, ChatWithContentResponse, AIConversation, WebClip, isWebClipProcessing } from '../../shared/types/api';
import { libraryApi } from '../../shared/api/client';
import { WEB_URL } from '../../shared/config';
import { Send, Loader2, AlertCircle, FileText, ChevronDown, ChevronUp, X } from 'lucide-react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  relatedDocuments?: RelatedDocument[];
  showAllRelated?: boolean;
}

export default function ChatTab() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [pageData, setPageData] = useState<PageMetadata | null>(null);
  const [error, setError] = useState('');
  const [webClip, setWebClip] = useState<WebClip | null>(null);
  const [chatHistory, setChatHistory] = useState<AIConversation[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [expandedHistoryDocs, setExpandedHistoryDocs] = useState<Set<number>>(new Set());
  const [currentTabUrl, setCurrentTabUrl] = useState<string>('');
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [showTabWarning, setShowTabWarning] = useState(true);
  const [hasInitialized, setHasInitialized] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const currentSessionRef = useRef<HTMLDivElement>(null);

  // The summary is generated in the background after a clip is saved: poll until it's done.
  const pollingClipId = webClip && isWebClipProcessing(webClip) ? webClip.id : null;
  useEffect(() => {
    if (pollingClipId === null) return;
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      try {
        const latest: WebClip = await libraryApi.getWebClip(pollingClipId);
        if (!isWebClipProcessing(latest) || attempts >= 40) {
          setWebClip(latest);
          clearInterval(timer);
        }
      } catch (err) {
        console.error('Failed to refresh web clip:', err);
        if (attempts >= 40) clearInterval(timer);
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [pollingClipId]);

  useEffect(() => {
    // Only initialize once
    if (!hasInitialized) {
      initializeChatTab();
      setHasInitialized(true);
    }

    // Always fetch current tab URL for mismatch detection
    fetchCurrentTabUrl();

    // Listen for tab switches
    const handleTabActivated = (_activeInfo: chrome.tabs.TabActiveInfo) => {
      fetchCurrentTabUrl();
      setShowTabWarning(true); // Show warning again on tab switch
    };

    // Listen for URL changes within the same tab
    const handleTabUpdated = (_tabId: number, changeInfo: chrome.tabs.TabChangeInfo, _tab: chrome.tabs.Tab) => {
      if (changeInfo.url) {
        fetchCurrentTabUrl();
        setShowTabWarning(true); // Show warning again on URL change
      }
    };

    chrome.tabs.onActivated.addListener(handleTabActivated);
    chrome.tabs.onUpdated.addListener(handleTabUpdated);

    // Cleanup listeners on unmount
    return () => {
      chrome.tabs.onActivated.removeListener(handleTabActivated);
      chrome.tabs.onUpdated.removeListener(handleTabUpdated);
    };
  }, [hasInitialized]);

  const fetchCurrentTabUrl = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url) {
        setCurrentTabUrl(tab.url);
      }
    } catch (err) {
      console.error('Failed to fetch current tab URL:', err);
    }
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    // Scroll to current session when data finishes loading
    if (!loadingData && chatHistory.length > 0 && currentSessionRef.current) {
      setTimeout(() => {
        currentSessionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }, [loadingData, chatHistory.length]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const initializeChatTab = async () => {
    setLoadingData(true);
    setError('');

    try {
      // Step 1: Extract current page data
      const data = await extractCurrentPageData();
      if (!data) {
        setError('Failed to load page data. Try reloading the page and opening the side panel again.');
        setLoadingData(false);
        return;
      }

      setPageData(data);
      setCurrentTabUrl(data.url); // Update current tab URL when initializing

      // Step 2: Try to fetch existing WebClip by URL
      try {
        const response = await libraryApi.getWebClipByUrl(data.url);

        // Handle both paginated and array responses
        const clips = response.results || (Array.isArray(response) ? response : []);

        if (clips.length > 0) {
          const existingClip = clips[0];
          setWebClip(existingClip);

          // Step 3: Load chat history (oldest first)
          if (existingClip.id) {
            const history = await libraryApi.getWebClipChatHistory(existingClip.id);
            // Reverse to show oldest conversations first
            setChatHistory(history.reverse());
          }
        } else {
          // No WebClip exists - create one automatically
          console.log('No existing web clip found, creating one automatically...');
          const clipResult = await chrome.runtime.sendMessage({
            action: 'clipPage',
            data: data
          }) as MessageResponse<any>;

          if (clipResult.success && clipResult.data) {
            // Fetch the newly created WebClip
            const newClip = await libraryApi.getWebClip(clipResult.data.id);
            setWebClip(newClip);
          }
        }
      } catch (err) {
        console.error('Error handling WebClip:', err);
      }

      setLoadingData(false);
    } catch (err: any) {
      console.error('Failed to initialize chat tab:', err);
      setError('Failed to load page data. Try reloading the page and opening the side panel again.');
      setLoadingData(false);
    }
  };

  const extractCurrentPageData = async (): Promise<PageMetadata | null> => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab.id) return null;

      let response;
      try {
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' }) as MessageResponse<PageMetadata>;
      } catch (err) {
        // Content script not loaded - inject it
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['src/content/index.ts']
        });
        // Wait a bit for script to load
        await new Promise(resolve => setTimeout(resolve, 100));
        // Try again
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' }) as MessageResponse<PageMetadata>;
      }

      if (response.success) {
        return response.data;
      }
      return null;
    } catch (err: any) {
      console.error('Failed to extract page data:', err);
      return null;
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !pageData || loading) return;

    const userMessage = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMessage }]);
    setLoading(true);
    setError('');

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'chatWithPage',
        query: userMessage,
        pageData: pageData
      }) as MessageResponse<ChatWithContentResponse>;

      if (response.success) {
        // Update webClip state if we got a new ID
        if (response.data.web_clip_id && !webClip) {
          try {
            const clipResponse = await libraryApi.getWebClip(response.data.web_clip_id);
            setWebClip(clipResponse);
          } catch (err) {
            console.error('Failed to fetch web clip:', err);
          }
        }

        setMessages(prev => [...prev, {
          role: 'assistant',
          content: response.data.ai_response,
          relatedDocuments: response.data.related_documents
        }]);
      } else {
        setError(response.error || 'Failed to get response');
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  const openDocumentInLibrary = (docId: number) => {
    chrome.tabs.create({ url: `${WEB_URL}/doc/${docId}` });
  };

  const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} min ago`;
    if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
    if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <div className="flex flex-col h-full relative overflow-hidden w-full bg-gray-50">
      {/* Page info header */}
      {pageData && (
        <div className="page-info-bar">
          <div className="flex-1 overflow-hidden">
            <div style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', marginBottom: '4px' }}>
              Chatting About
            </div>
            <div style={{ fontSize: '14px', fontWeight: '600', color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: '2px' }}>
              {pageData.title}
            </div>
            <div style={{ fontSize: '12px', color: '#2563eb', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {pageData.url}
            </div>
          </div>
          {webClip && (
            <>
              {webClip.summary ? (
                <button
                  onClick={() => setShowSummaryModal(true)}
                  className="btn btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '12px' }}
                >
                  <FileText size={14} style={{ marginRight: '6px' }} /> Summary
                </button>
              ) : !isWebClipProcessing(webClip) ? (
                <div style={{ padding: '6px 10px', fontSize: '12px', color: '#6b7280' }}>
                  No summary
                </div>
              ) : (
                <div style={{ padding: '6px 10px', backgroundColor: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', color: '#6b7280', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Loader2 size={12} className="animate-spin" />
                  Summarizing...
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Summary Modal */}
      {showSummaryModal && webClip && (
        <div 
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
            backdropFilter: 'blur(4px)',
            padding: '16px'
          }}
          onClick={() => setShowSummaryModal(false)}
        >
          <div 
            style={{
              backgroundColor: 'white',
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '450px',
              maxHeight: '80vh',
              overflowY: 'auto',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#111827', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText size={20} color="#2563eb" /> Page Summary
              </h3>
              <button
                onClick={() => setShowSummaryModal(false)}
                className="btn-ghost btn-icon"
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ fontSize: '14px', color: '#374151', lineHeight: '1.6', whiteSpace: 'pre-wrap' }}>
              {webClip.summary}
            </div>
          </div>
        </div>
      )}

      {/* Tab mismatch warning */}
      {pageData && currentTabUrl && currentTabUrl !== pageData.url && showTabWarning && (
        <div style={{
          padding: '10px 16px',
          backgroundColor: '#fffbeb',
          borderBottom: '1px solid #fcd34d',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px'
        }}>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertCircle size={16} color="#b45309" />
            <span style={{ fontSize: '12px', fontWeight: '500', color: '#92400e' }}>
              Viewing different page
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              onClick={() => {
                setMessages([]);
                setChatHistory([]);
                setWebClip(null);
                setHasInitialized(false);
                setShowTabWarning(false);
              }}
              style={{
                padding: '4px 8px',
                backgroundColor: '#fbbf24',
                color: '#78350f',
                border: 'none',
                borderRadius: '4px',
                fontSize: '11px',
                fontWeight: '600',
                cursor: 'pointer'
              }}
            >
              Switch
            </button>
            <button
              onClick={() => setShowTabWarning(false)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#92400e' }}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Messages area */}
      <div className="chat-container">
        {loadingData && (
          <div className="flex flex-col items-center justify-center h-full text-center" style={{ color: '#9ca3af', marginTop: '40px' }}>
            <Loader2 size={32} className="animate-spin" style={{ marginBottom: '12px', opacity: 0.5 }} />
            <div style={{ fontSize: '14px', fontWeight: '500' }}>Loading page data...</div>
          </div>
        )}

        {error && (
          <div className="error-message">
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        {!loadingData && webClip && (
          <>
            {/* Previous conversations */}
            {chatHistory.length > 0 && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '24px 0', fontSize: '12px', fontWeight: '500', color: '#9ca3af' }}>
                  <div style={{ height: '1px', backgroundColor: '#e5e7eb', flex: 1 }}></div>
                  <span>Previous Conversations</span>
                  <div style={{ height: '1px', backgroundColor: '#e5e7eb', flex: 1 }}></div>
                </div>

                {chatHistory.map((conversation) => (
                  <div key={conversation.id} style={{ marginBottom: '24px', opacity: 0.8 }}>
                    {/* Timestamp */}
                    <div style={{ fontSize: '12px', color: '#9ca3af', marginBottom: '8px', textAlign: 'center' }}>
                      {formatTimestamp(conversation.created_at)}
                    </div>

                    {/* User Question */}
                    <div className="message-group user">
                      <div className="message-bubble user" style={{ backgroundColor: '#eff6ff', color: '#1f2937', border: '1px solid #bfdbfe' }}>
                        {conversation.user_question}
                      </div>
                    </div>

                    {/* AI Response */}
                    <div className="message-group assistant">
                      <div className="message-bubble assistant">
                        <div style={{ fontSize: '11px', fontWeight: '700', color: '#059669', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          🤖 AI Assistant
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap' }}>
                          {conversation.ai_response}
                        </div>
                      </div>
                    </div>

                    {/* Related documents for history */}
                    {conversation.related_documents && conversation.related_documents.length > 0 && (
                      <div style={{ marginLeft: '8px', marginBottom: '16px' }}>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedHistoryDocs(prev => {
                              const newSet = new Set(prev);
                              if (newSet.has(conversation.id)) {
                                newSet.delete(conversation.id);
                              } else {
                                newSet.add(conversation.id);
                              }
                              return newSet;
                            });
                          }}
                          style={{
                            fontSize: '12px',
                            fontWeight: '500',
                            color: '#2563eb',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 0'
                          }}
                        >
                          {expandedHistoryDocs.has(conversation.id) ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                          {expandedHistoryDocs.has(conversation.id) ? 'Hide' : 'Show'} related sources ({conversation.related_documents.length})
                        </button>

                        {expandedHistoryDocs.has(conversation.id) && (
                          <div style={{ marginTop: '8px', paddingLeft: '8px', borderLeft: '2px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {conversation.related_documents.map((doc) => (
                              <div
                                key={doc.id}
                                onClick={() => openDocumentInLibrary(doc.id)}
                                className="card card-hover"
                                style={{ padding: '10px', cursor: 'pointer' }}
                              >
                                <div style={{ fontSize: '12px', fontWeight: '600', color: '#111827', marginBottom: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  📄 {doc.extracted_title || doc.title}
                                </div>
                                <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <span style={{ backgroundColor: '#ecfdf5', color: '#059669', padding: '2px 6px', borderRadius: '4px' }}>
                                    {Math.round(doc.similarity_score * 100)}% Match
                                  </span>
                                </div>
                                <div style={{ fontSize: '12px', color: '#4b5563', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                  {doc.excerpt}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                <div ref={currentSessionRef} style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '24px 0', fontSize: '12px', fontWeight: '500', color: '#2563eb' }}>
                  <div style={{ height: '1px', backgroundColor: '#bfdbfe', flex: 1 }}></div>
                  <span>Current Session</span>
                  <div style={{ height: '1px', backgroundColor: '#bfdbfe', flex: 1 }}></div>
                </div>
              </>
            )}

            {/* Current session messages */}
            {messages.map((msg, idx) => (
              <div key={idx} style={{ marginBottom: '16px' }}>
                <div className={`message-group ${msg.role}`}>
                  <div className={`message-bubble ${msg.role}`}>
                    {msg.role === 'assistant' && (
                      <div style={{ fontSize: '11px', fontWeight: '700', color: '#059669', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        🤖 AI Assistant
                      </div>
                    )}
                    <div style={{ whiteSpace: 'pre-wrap' }}>
                      {msg.content}
                    </div>
                  </div>
                </div>

                {/* Related documents */}
                {msg.relatedDocuments && msg.relatedDocuments.length > 0 && (
                  <div style={{ marginLeft: '8px', marginTop: '4px' }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setMessages(prev => prev.map((m, i) =>
                          i === idx ? { ...m, showAllRelated: !m.showAllRelated } : m
                        ));
                      }}
                      style={{
                        fontSize: '12px',
                        fontWeight: '500',
                        color: '#2563eb',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 0'
                      }}
                    >
                      {msg.showAllRelated ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      {msg.showAllRelated ? 'Hide' : 'Show'} related sources ({msg.relatedDocuments.length})
                    </button>

                    {msg.showAllRelated && (
                      <div style={{ marginTop: '8px', paddingLeft: '8px', borderLeft: '2px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {msg.relatedDocuments.map((doc) => (
                          <div
                            key={doc.id}
                            onClick={() => openDocumentInLibrary(doc.id)}
                            className="card card-hover"
                            style={{ padding: '10px', cursor: 'pointer' }}
                          >
                            <div style={{ fontSize: '12px', fontWeight: '600', color: '#111827', marginBottom: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              📄 {doc.extracted_title || doc.title}
                            </div>
                            <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{ backgroundColor: '#ecfdf5', color: '#059669', padding: '2px 6px', borderRadius: '4px' }}>
                                {Math.round(doc.similarity_score * 100)}% Match
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: '#4b5563', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                              {doc.excerpt}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="message-group assistant">
                <div className="message-bubble assistant" style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#6b7280' }}>
                  <Loader2 size={16} className="animate-spin" color="#2563eb" />
                  Thinking...
                </div>
              </div>
            )}
          </>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input area */}
      <form onSubmit={handleSendMessage} className="chat-input-area">
        <div className="chat-input-wrapper">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about this page..."
            disabled={loading || !pageData || !webClip}
            className="chat-input"
          />
          <button
            type="submit"
            disabled={loading || !input.trim() || !pageData || !webClip}
            className="send-btn"
          >
            <Send size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}
