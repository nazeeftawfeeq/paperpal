import React, { useState, useEffect, useRef } from 'react';
import { PageMetadata, MessageResponse } from '../../shared/types/messages';
import { RelatedDocument, ChatWithContentResponse, AIConversation, WebClip } from '../../shared/types/api';
import { libraryApi } from '../../shared/api/client';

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
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const currentSessionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    initializeChatTab();
  }, []);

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

      // Step 2: Try to fetch existing WebClip by URL
      try {
        const response = await libraryApi.getWebClipByUrl(data.url);

        // Handle both paginated and array responses
        const clips = response.results || (Array.isArray(response) ? response : []);

        if (clips.length > 0) {
          const existingClip = clips[0];
          setWebClip(existingClip);

          // Step 3: Load chat history
          if (existingClip.id) {
            const history = await libraryApi.getWebClipChatHistory(existingClip.id);
            setChatHistory(history);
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
    chrome.tabs.create({ url: `http://localhost:5173/doc/${docId}` });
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Page info header */}
      {pageData && (
        <div style={{ padding: '15px', backgroundColor: '#f8f9fa', borderBottom: '1px solid #ddd' }}>
          <div style={{ fontSize: '12px', color: '#666', marginBottom: '5px' }}>
            Chatting about:
          </div>
          <div style={{ fontSize: '14px', fontWeight: 'bold', marginBottom: '5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {pageData.title}
          </div>
          <div style={{ fontSize: '12px', color: '#0d6efd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {pageData.url}
          </div>
        </div>
      )}

      {/* Messages area */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '15px' }}>
        {loadingData && (
          <div style={{ textAlign: 'center', color: '#666', padding: '40px 20px' }}>
            <div style={{ fontSize: '48px', marginBottom: '10px' }}>💬</div>
            <div style={{ fontSize: '14px' }}>Loading page data...</div>
          </div>
        )}


        {error && (
          <div style={{ padding: '15px', backgroundColor: '#f8d7da', color: '#721c24', borderRadius: '4px', fontSize: '13px' }}>
            {error}
          </div>
        )}

        {!loadingData && webClip && (
          <>
            {/* Summary info box */}
            <div style={{
              padding: '15px',
              backgroundColor: '#e7f3ff',
              border: '1px solid #b3d9ff',
              borderRadius: '8px',
              marginBottom: '20px'
            }}>
              <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#0d6efd', marginBottom: '8px' }}>
                Page Summary
              </div>
              <div style={{ fontSize: '13px', color: '#333', lineHeight: '1.6' }}>
                {webClip.summary || 'No summary available yet.'}
              </div>
            </div>

            {/* Previous conversations */}
            {chatHistory.length > 0 && (
              <>
                <div style={{
                  fontSize: '12px',
                  fontWeight: 'bold',
                  color: '#6c757d',
                  marginBottom: '15px',
                  textAlign: 'center',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px'
                }}>
                  <div style={{ flex: 1, height: '1px', backgroundColor: '#dee2e6' }}></div>
                  <span>Previous Conversations</span>
                  <div style={{ flex: 1, height: '1px', backgroundColor: '#dee2e6' }}></div>
                </div>

                {chatHistory.map((conversation) => (
                  <div key={conversation.id} style={{ marginBottom: '20px' }}>
                    {/* Timestamp */}
                    <div style={{
                      fontSize: '11px',
                      color: '#6c757d',
                      marginBottom: '8px',
                      textAlign: 'center'
                    }}>
                      {formatTimestamp(conversation.created_at)}
                    </div>

                    {/* User Question */}
                    <div style={{
                      padding: '12px',
                      backgroundColor: '#e3f2fd',
                      borderRadius: '8px',
                      fontSize: '14px',
                      marginBottom: '8px'
                    }}>
                      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#0d6efd', marginBottom: '4px' }}>
                        You asked:
                      </div>
                      {conversation.user_question}
                    </div>

                    {/* AI Response */}
                    <div style={{
                      padding: '12px',
                      backgroundColor: '#f8f9fa',
                      borderRadius: '8px',
                      fontSize: '14px',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word'
                    }}>
                      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#198754', marginBottom: '4px' }}>
                        AI answered:
                      </div>
                      {conversation.ai_response}
                    </div>

                    {/* Related documents for history */}
                    {conversation.related_documents && conversation.related_documents.length > 0 && (
                      <div style={{ marginTop: '10px', paddingLeft: '10px' }}>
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
                            fontWeight: 'bold',
                            color: '#0d6efd',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            padding: 0,
                            marginBottom: expandedHistoryDocs.has(conversation.id) ? '8px' : 0
                          }}
                        >
                          📚 {expandedHistoryDocs.has(conversation.id) ? 'Hide' : 'Show'} related from your library ({conversation.related_documents.length})
                        </button>

                        {expandedHistoryDocs.has(conversation.id) && conversation.related_documents.map((doc) => (
                          <div
                            key={doc.id}
                            style={{
                              padding: '10px',
                              backgroundColor: 'white',
                              border: '1px solid #ddd',
                              borderRadius: '4px',
                              marginBottom: '8px',
                              cursor: 'pointer'
                            }}
                            onClick={() => openDocumentInLibrary(doc.id)}
                          >
                            <div style={{ fontSize: '13px', fontWeight: 'bold', marginBottom: '4px' }}>
                              📄 {doc.extracted_title || doc.title}
                            </div>
                            <div style={{ fontSize: '12px', color: '#666', marginBottom: '4px' }}>
                              Match: {Math.round(doc.similarity_score * 100)}%
                            </div>
                            <div style={{ fontSize: '12px', color: '#666' }}>
                              {doc.excerpt}
                            </div>
                            <div style={{ fontSize: '11px', color: '#0d6efd', marginTop: '6px' }}>
                              Click to open in PaperPal →
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                <div
                  ref={currentSessionRef}
                  style={{
                    fontSize: '12px',
                    fontWeight: 'bold',
                    color: '#6c757d',
                    marginBottom: '15px',
                    marginTop: '20px',
                    textAlign: 'center',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px'
                  }}
                >
                  <div style={{ flex: 1, height: '1px', backgroundColor: '#dee2e6' }}></div>
                  <span>Current Session</span>
                  <div style={{ flex: 1, height: '1px', backgroundColor: '#dee2e6' }}></div>
                </div>
              </>
            )}

            {/* Current session messages */}
            {messages.map((msg, idx) => (
              <div key={idx} style={{ marginBottom: '20px' }}>
                <div style={{
                  padding: '12px',
                  backgroundColor: msg.role === 'user' ? '#e3f2fd' : '#f8f9fa',
                  borderRadius: '8px',
                  fontSize: '14px',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word'
                }}>
                  {msg.role === 'user' ? '👤 ' : '🤖 '}
                  {msg.content}
                </div>

                {/* Related documents */}
                {msg.relatedDocuments && msg.relatedDocuments.length > 0 && (
                  <div style={{ marginTop: '10px', paddingLeft: '10px' }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setMessages(prev => prev.map((m, i) =>
                          i === idx ? { ...m, showAllRelated: !m.showAllRelated } : m
                        ));
                      }}
                      style={{
                        fontSize: '12px',
                        fontWeight: 'bold',
                        color: '#0d6efd',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        textDecoration: 'underline',
                        padding: 0,
                        marginBottom: msg.showAllRelated ? '8px' : 0
                      }}
                    >
                      📚 {msg.showAllRelated ? 'Hide' : 'Show'} related from your library ({msg.relatedDocuments.length})
                    </button>

                    {msg.showAllRelated && msg.relatedDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        style={{
                          padding: '10px',
                          backgroundColor: 'white',
                          border: '1px solid #ddd',
                          borderRadius: '4px',
                          marginBottom: '8px',
                          cursor: 'pointer'
                        }}
                        onClick={() => openDocumentInLibrary(doc.id)}
                      >
                        <div style={{ fontSize: '13px', fontWeight: 'bold', marginBottom: '4px' }}>
                          📄 {doc.extracted_title || doc.title}
                        </div>
                        <div style={{ fontSize: '12px', color: '#666', marginBottom: '4px' }}>
                          Match: {Math.round(doc.similarity_score * 100)}%
                        </div>
                        <div style={{ fontSize: '12px', color: '#666' }}>
                          {doc.excerpt}
                        </div>
                        <div style={{ fontSize: '11px', color: '#0d6efd', marginTop: '6px' }}>
                          Click to open in PaperPal →
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div style={{ padding: '12px', backgroundColor: '#f8f9fa', borderRadius: '8px', fontSize: '14px', color: '#666' }}>
                🤖 Thinking...
              </div>
            )}
          </>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input area */}
      <form onSubmit={handleSendMessage} style={{ borderTop: '1px solid #ddd', padding: '15px' }}>
        <div style={{ display: 'flex', gap: '10px' }}>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about this page..."
            disabled={loading || !pageData || !webClip}
            style={{
              flex: 1,
              padding: '10px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              backgroundColor: 'white'
            }}
          />
          <button
            type="submit"
            disabled={loading || !input.trim() || !pageData || !webClip}
            style={{
              padding: '10px 20px',
              backgroundColor: (loading || !input.trim() || !webClip) ? '#ccc' : '#0d6efd',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: (loading || !input.trim() || !webClip) ? 'not-allowed' : 'pointer',
              fontSize: '14px',
              fontWeight: 'bold'
            }}
          >
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
