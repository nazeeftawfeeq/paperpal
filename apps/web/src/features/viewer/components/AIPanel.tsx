import { useState, useEffect, useRef, useCallback } from 'react';
import { X, AlertCircle, Trash2, Send, BotMessageSquare, ArrowLeft } from 'lucide-react';
import { Button, Spinner, Alert, Form } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { type AIConversationData } from './ChatMessage';
import { formatDistanceToNow } from 'date-fns';
import { useMobile } from '../../../hooks/useMobile';
import { VoiceButton } from './VoiceButton';

interface AIPanelProps {
  documentId: number;
  currentPage: number;  // 1-indexed page number for voice context
  isOpen: boolean;
  onClose: () => void;
  onPageClick?: (pageNumber: number) => void;
  initialQuery?: string;
  onQuerySet?: () => void;
}

export function AIPanel({
  documentId,
  currentPage,
  isOpen,
  onClose,
  onPageClick,
  initialQuery,
  onQuerySet,
}: AIPanelProps) {
  const { isMobile } = useMobile();

  // Load cached conversations from localStorage on mount
  const [conversations, setConversations] = useState<AIConversationData[]>(() => {
    try {
      const cacheKey = `ai_conversations_${documentId}`;
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        // Sort by created_at timestamp (oldest to newest)
        return [...parsed].sort((a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
      }
      return [];
    } catch (error) {
      console.error('Failed to load cached AI conversations:', error);
      return [];
    }
  });

  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Save conversations to localStorage whenever they change
  useEffect(() => {
    try {
      const cacheKey = `ai_conversations_${documentId}`;
      localStorage.setItem(cacheKey, JSON.stringify(conversations));
    } catch (error) {
      console.error('Failed to cache AI conversations:', error);
    }
  }, [conversations, documentId]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [query]);

  // Scroll to bottom when new messages arrive
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [conversations]);

  // Set initial query when provided
  useEffect(() => {
    if (initialQuery && isOpen) {
      setQuery(initialQuery);
      // Focus the textarea
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
      // Notify parent that query was set
      onQuerySet?.();
    }
  }, [initialQuery, isOpen, onQuerySet]);

  // Load AI conversation history
  const loadAIHistory = useCallback(async () => {
    try {
      setLoading(true);

      // Get AI conversations for this document (automatically filtered by user on backend)
      const response = await api.get('/library/ai-conversations/', {
        params: { document: documentId }
      });

      // Sort by created_at timestamp (oldest to newest)
      const sortedConversations = [...response.data].sort((a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );

      // Preserve any pending "Thinking..." message
      setConversations((prev) => {
        const pendingConversation = prev.find(c => c.id === -1);
        if (pendingConversation) {
          // Keep the pending message if it exists
          return [...sortedConversations, pendingConversation];
        }
        return sortedConversations;
      });

      setError(null);
    } catch (err) {
      console.error('Failed to load AI history:', err);
      const error = err as { response?: { data?: { detail?: string } } };
      setError(error.response?.data?.detail || 'Failed to load AI conversation history');
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  // Initial load
  useEffect(() => {
    if (isOpen && documentId) {
      loadAIHistory();
    }
  }, [isOpen, documentId, loadAIHistory]);

  // Ask AI
  const handleAskAI = async () => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;

    try {
      setAsking(true);
      setError(null);

      // Optimistically add the question with thinking message
      const tempConversation: AIConversationData = {
        id: -1,
        user: { id: 0, username: '', first_name: '', last_name: '' },
        document: documentId,
        user_question: trimmedQuery,
        ai_response: 'Thinking...',
        page_reference: null,
        cited_text: '',
        ai_model: 'gpt-4o-mini',
        token_count: null,
        created_at: new Date().toISOString(),
      };
      setConversations((prev) => [...prev, tempConversation]);
      setQuery('');

      const response = await api.post('/library/ai-conversations/ask_ai/', {
        document_id: documentId,
        query: trimmedQuery,
        include_history: true,
      });

      // Replace thinking message with real response
      setConversations((prev) => [
        ...prev.filter((c) => c.id !== -1),
        response.data,
      ]);
    } catch (err) {
      console.error('Failed to ask AI:', err);
      // Remove thinking message
      setConversations((prev) => prev.filter((c) => c.id !== -1));
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to get AI response');
    } finally {
      setAsking(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleAskAI();
    }
  };

  // Clear AI conversation (deletes current user's AI conversations only)
  const handleClearConversation = async () => {
    if (!confirm('Clear all AI conversation history? This cannot be undone.')) {
      return;
    }

    try {
      setLoading(true);

      // Delete all AI conversations for this user and document
      await Promise.all(
        conversations.map(conv => api.delete(`/library/ai-conversations/${conv.id}/`))
      );

      setConversations([]);

      // Clear localStorage cache
      try {
        const cacheKey = `ai_conversations_${documentId}`;
        localStorage.removeItem(cacheKey);
      } catch (error) {
        console.error('Failed to clear AI conversation cache:', error);
      }

      setError(null);
    } catch (err) {
      console.error('Failed to clear conversation:', err);
      setError('Failed to clear conversation');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="h-100 d-flex flex-column"
      style={{
        ...(isMobile ? {
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: '100vw',
          height: '100vh',
          zIndex: 1060,
          transform: isOpen ? 'translateX(0)' : 'translateX(100%)',
          transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        } : {
          width: '100%',
        }),
        background: 'linear-gradient(to bottom, #ffffff 0%, #f8f9fa 100%)',
        boxShadow: '-4px 0 24px rgba(0, 0, 0, 0.12)',
      }}
    >
      {/* Header */}
      <div
        className="p-3 d-flex align-items-center justify-content-between border-bottom"
        style={{
          backgroundColor: '#f8f9fa',
          paddingTop: isMobile ? 'calc(0.75rem + env(safe-area-inset-top))' : '0.75rem',
        }}
      >
        <div>
          <h6 className="mb-0 d-flex align-items-center gap-2 fw-semibold" style={{ color: '#495057' }}>
            <BotMessageSquare size={20} strokeWidth={2} />
            PaperPal
          </h6>
          <small className="text-muted" style={{ fontSize: '0.75rem' }}>
            AI research assistant (private)
          </small>
        </div>
        <div className="d-flex gap-2">
          {conversations.length > 0 && (
            <Button
              variant="light"
              size="sm"
              onClick={handleClearConversation}
              title="Clear conversation"
              style={{
                borderRadius: '6px',
                border: '1px solid #dee2e6',
                minWidth: isMobile ? '44px' : 'auto',
                minHeight: isMobile ? '44px' : 'auto',
              }}
              className="d-flex align-items-center justify-content-center"
            >
              <Trash2 size={14} />
            </Button>
          )}
          <Button
            variant="light"
            size="sm"
            onClick={onClose}
            style={{
              borderRadius: '6px',
              border: '1px solid #dee2e6',
              minWidth: isMobile ? '44px' : 'auto',
              minHeight: isMobile ? '44px' : 'auto',
            }}
            className="d-flex align-items-center justify-content-center"
            title={isMobile ? "Back" : "Close"}
          >
            {isMobile ? <ArrowLeft size={16} /> : <X size={16} />}
          </Button>
        </div>
      </div>

      {/* Messages */}
      <div
        className="flex-grow-1 overflow-auto p-4"
        style={{
          backgroundColor: '#f8f9fa',
        }}
      >
        {loading && (
          <div className="d-flex justify-content-center align-items-center h-100">
            <div className="text-center">
              <Spinner
                animation="border"
                style={{ color: '#667eea', width: '3rem', height: '3rem' }}
              />
              <p className="mt-3 text-muted">Loading conversations...</p>
            </div>
          </div>
        )}

        {error && (
          <Alert
            variant="danger"
            className="mb-3"
            style={{
              borderRadius: '12px',
              border: 'none',
              backgroundColor: '#fee',
            }}
          >
            <AlertCircle size={16} className="me-2" />
            {error}
          </Alert>
        )}

        {!loading && conversations.length === 0 && (
          <div className="text-center py-5 px-3">
            <div
              className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3"
              style={{
                width: '64px',
                height: '64px',
                backgroundColor: '#e9ecef',
              }}
            >
              <BotMessageSquare size={32} color="#6c757d" strokeWidth={2} />
            </div>
            <h6 className="mb-2 text-muted">
              Ask PaperPal anything
            </h6>
            <small className="text-muted">
              Get instant answers from your document<br/>
              <em style={{ fontSize: '0.7rem' }}>Your conversations are private</em>
            </small>
          </div>
        )}

        {!loading && conversations.map((conv) => (
          <div key={conv.id} className="mb-4">
            {/* User question */}
            <div className="d-flex justify-content-end mb-3">
              <div
                style={{
                  maxWidth: '80%',
                  padding: '10px 14px',
                  borderRadius: '12px 12px 4px 12px',
                  backgroundColor: '#0d6efd',
                  color: 'white',
                  wordWrap: 'break-word',
                  whiteSpace: 'pre-wrap',
                  boxShadow: '0 1px 2px rgba(0, 0, 0, 0.1)',
                  fontSize: '0.9375rem',
                  lineHeight: '1.4',
                }}
              >
                {conv.user_question}
              </div>
            </div>

            {/* AI response */}
            <div className="d-flex justify-content-start">
              <div style={{ maxWidth: '80%' }}>
                {/* AI Avatar and Name */}
                <div className="d-flex align-items-center gap-2 mb-2">
                  <div
                    className="rounded-circle d-flex align-items-center justify-content-center"
                    style={{
                      width: '28px',
                      height: '28px',
                      backgroundColor: '#6c757d',
                      color: 'white',
                    }}
                  >
                    <BotMessageSquare size={16} strokeWidth={2.5} />
                  </div>
                  <small className="text-muted" style={{ fontSize: '0.8rem' }}>
                    PaperPal · {formatDistanceToNow(new Date(conv.created_at), { addSuffix: true })}
                  </small>
                </div>

                {/* Message bubble */}
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: '12px 12px 12px 4px',
                    backgroundColor: '#ffffff',
                    color: '#333',
                    wordWrap: 'break-word',
                    whiteSpace: 'pre-wrap',
                    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.1)',
                    border: '1px solid #e9ecef',
                    fontSize: '0.9375rem',
                    lineHeight: '1.4',
                  }}
                >
                  {conv.ai_response}

                  {/* Page references from response text */}
                  {(() => {
                    const pageRegex = /\b[Pp]age (\d+)\b/g;
                    const pageMatches = [...conv.ai_response.matchAll(pageRegex)];
                    const referencedPages = Array.from(
                      new Set(pageMatches.map((m) => parseInt(m[1])))
                    );

                    if (conv.page_reference && !referencedPages.includes(conv.page_reference)) {
                      referencedPages.push(conv.page_reference);
                    }

                    if (referencedPages.length > 0 && onPageClick) {
                      return (
                        <div className="mt-2 pt-2 border-top border-secondary">
                          <div className="d-flex flex-wrap gap-1">
                            {referencedPages.map((page) => (
                              <button
                                key={page}
                                onClick={() => onPageClick(page)}
                                className="btn btn-sm btn-outline-secondary border-0"
                                style={{
                                  fontSize: '0.75rem',
                                  padding: '0.125rem 0.5rem',
                                  backgroundColor: '#e9ecef',
                                  color: '#495057',
                                }}
                              >
                                Page {page} →
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
              </div>
            </div>
          </div>
        ))}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div
        className="bg-white p-4"
        style={{
          borderTop: '1px solid #e9ecef',
          boxShadow: '0 -2px 10px rgba(0, 0, 0, 0.05)',
          paddingBottom: isMobile ? 'calc(1rem + env(safe-area-inset-bottom))' : '1rem',
        }}
      >
        <div className="d-flex gap-3 align-items-end">
          <div className="flex-grow-1">
            <Form.Control
              ref={textareaRef}
              as="textarea"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask PaperPal anything..."
              disabled={asking}
              rows={1}
              style={{
                resize: 'none',
                maxHeight: '150px',
                overflow: 'auto',
                borderRadius: '12px',
                border: '2px solid #e9ecef',
                padding: '12px 16px',
                fontSize: '0.95rem',
                transition: 'all 0.2s',
              }}
              onFocus={(e) => {
                e.target.style.borderColor = '#0d6efd';
                e.target.style.boxShadow = '0 0 0 0.25rem rgba(13, 110, 253, 0.25)';
              }}
              onBlur={(e) => {
                e.target.style.borderColor = '#ced4da';
                e.target.style.boxShadow = 'none';
              }}
            />
          </div>

          {/* Voice Input Button */}
          <VoiceButton
            documentId={documentId}
            currentPage={currentPage}
            onTranscript={(text) => setQuery((prev) => prev ? `${prev} ${text}` : text)}
            disabled={asking}
          />

          <Button
            variant="primary"
            onClick={handleAskAI}
            disabled={asking || !query.trim()}
            className="d-flex align-items-center justify-content-center"
            style={{
              width: isMobile ? '44px' : '40px',
              height: isMobile ? '44px' : '40px',
              borderRadius: '8px',
              padding: 0,
            }}
          >
            {asking ? (
              <Spinner animation="border" size="sm" />
            ) : (
              <Send size={18} />
            )}
          </Button>
        </div>
        <small className="text-muted d-block mt-2" style={{ fontSize: '0.75rem' }}>
          Press <kbd style={{ fontSize: '0.7rem', padding: '2px 6px' }}>Enter</kbd> to send · <kbd style={{ fontSize: '0.7rem', padding: '2px 6px' }}>Shift+Enter</kbd> for new line
        </small>
      </div>
    </div>
  );
}
