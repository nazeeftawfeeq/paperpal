import { useState, useEffect, useRef, useCallback } from 'react';
import { X, AlertCircle, Sparkles, Trash2, Send, BotMessageSquare } from 'lucide-react';
import { Button, Spinner, Alert, Form } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { ChatMessage, type ChatMessageData } from './ChatMessage';
import { useUser } from '../../../contexts/UserContext';

interface AIPanelProps {
  documentId: number;
  isOpen: boolean;
  onClose: () => void;
  onPageClick?: (pageNumber: number) => void;
  initialQuery?: string;
  onQuerySet?: () => void;
}

interface ConversationPair {
  userQuery: string;
  aiResponse: ChatMessageData;
  timestamp: string;
}

export function AIPanel({
  documentId,
  isOpen,
  onClose,
  onPageClick,
  initialQuery,
  onQuerySet,
}: AIPanelProps) {
  const [conversations, setConversations] = useState<ConversationPair[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { currentUser } = useUser();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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
    if (!currentUser) return;

    try {
      setLoading(true);

      // Get all messages for this document
      const response = await api.get('/library/chat-messages/', {
        params: { document: documentId }
      });

      // Reconstruct Q&A pairs from the message history (only current user's)
      const messages: ChatMessageData[] = response.data;
      const pairs: ConversationPair[] = [];

      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];

        // If this is an AI response, look for the preceding user message
        if (msg.is_ai_response) {
          // Find the most recent non-AI message before this one
          let userQuery = '';
          let userMessageBelongsToCurrentUser = false;

          for (let j = i - 1; j >= 0; j--) {
            if (!messages[j].is_ai_response) {
              userQuery = messages[j].message;
              // Check if this user message belongs to the current user
              userMessageBelongsToCurrentUser = messages[j].user?.id === currentUser.id;
              break;
            }
          }

          // Only include AI responses to the current user's questions
          if (userMessageBelongsToCurrentUser) {
            pairs.push({
              userQuery,
              aiResponse: msg,
              timestamp: msg.created_at,
            });
          }
        }
      }

      setConversations(pairs);
      setError(null);
    } catch (err) {
      console.error('Failed to load AI history:', err);
      const error = err as { response?: { data?: { detail?: string } } };
      setError(error.response?.data?.detail || 'Failed to load AI conversation history');
    } finally {
      setLoading(false);
    }
  }, [documentId, currentUser]);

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

      // Optimistically add the question
      const tempPair: ConversationPair = {
        userQuery: trimmedQuery,
        aiResponse: {
          id: -1,
          user: null,
          message: 'Thinking...',
          page_reference: null,
          cited_text: '',
          is_ai_response: true,
          created_at: new Date().toISOString(),
        },
        timestamp: new Date().toISOString(),
      };
      setConversations((prev) => [...prev, tempPair]);
      setQuery('');

      const response = await api.post('/library/chat-messages/ask_ai/', {
        document_id: documentId,
        query: trimmedQuery,
        include_history: true,
      });

      // Backend now returns both user_message and ai_response
      const { user_message, ai_response } = response.data;

      // Replace thinking message with real response
      setConversations((prev) => [
        ...prev.filter((p) => p.aiResponse.id !== -1),
        {
          userQuery: user_message.message,
          aiResponse: ai_response,
          timestamp: ai_response.created_at,
        },
      ]);
    } catch (err) {
      console.error('Failed to ask AI:', err);
      // Remove thinking message
      setConversations((prev) => prev.filter((p) => p.aiResponse.id !== -1));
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

  // Clear AI conversation (deletes current user's AI questions and responses only)
  const handleClearConversation = async () => {
    if (!currentUser) return;

    if (!confirm('Clear all AI conversation history? This cannot be undone.')) {
      return;
    }

    try {
      setLoading(true);

      // Get all AI-related messages (both questions and responses)
      const response = await api.get('/library/chat-messages/', {
        params: { document: documentId }
      });

      const messages: ChatMessageData[] = response.data;
      const aiRelatedIds: number[] = [];

      // Find all AI responses to current user's questions and delete both
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (msg.is_ai_response) {
          // Find the preceding user question
          for (let j = i - 1; j >= 0; j--) {
            if (!messages[j].is_ai_response) {
              // Only delete if the question belongs to the current user
              if (messages[j].user?.id === currentUser.id) {
                aiRelatedIds.push(msg.id); // AI response
                aiRelatedIds.push(messages[j].id); // User question
              }
              break;
            }
          }
        }
      }

      // Delete only current user's AI-related messages
      await Promise.all(
        aiRelatedIds.map(id => api.delete(`/library/chat-messages/${id}/`))
      );

      setConversations([]);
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
        width: '100%',
        background: 'linear-gradient(to bottom, #ffffff 0%, #f8f9fa 100%)',
        boxShadow: '-4px 0 24px rgba(0, 0, 0, 0.12)',
      }}
    >
      {/* Header */}
      <div
        className="p-3 d-flex align-items-center justify-content-between border-bottom"
        style={{
          backgroundColor: '#f8f9fa',
        }}
      >
        <div>
          <h6 className="mb-0 d-flex align-items-center gap-2 fw-semibold" style={{ color: '#495057' }}>
            <BotMessageSquare size={20} strokeWidth={2} />
            PaperPal
          </h6>
          <small className="text-muted" style={{ fontSize: '0.75rem' }}>
            AI research assistant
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
            }}
            className="d-flex align-items-center justify-content-center"
          >
            <X size={16} />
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
              Get instant answers from your document
            </small>
          </div>
        )}

        {!loading && conversations.map((pair, idx) => (
          <div key={idx} className="mb-4">
            {/* User question */}
            {pair.userQuery && (
              <div className="d-flex justify-content-end mb-3">
                <div
                  style={{
                    maxWidth: '80%',
                    padding: '8px 14px',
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
                  {pair.userQuery}
                </div>
              </div>
            )}

            {/* AI response */}
            <ChatMessage
              message={pair.aiResponse}
              onPageClick={onPageClick}
            />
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

          <Button
            variant="primary"
            onClick={handleAskAI}
            disabled={asking || !query.trim()}
            className="d-flex align-items-center justify-content-center"
            style={{
              width: '40px',
              height: '40px',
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
