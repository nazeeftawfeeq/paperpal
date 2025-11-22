import { useState, useEffect, useRef, useCallback } from 'react';
import { X, AlertCircle, Sparkles, Trash2 } from 'lucide-react';
import { Button, Spinner, Alert, Form } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { ChatMessage, type ChatMessageData } from './ChatMessage';
import { useUser } from '../../../contexts/UserContext';

interface AIPanelProps {
  documentId: number;
  isOpen: boolean;
  onClose: () => void;
  onPageClick?: (pageNumber: number) => void;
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
      className="position-fixed top-0 end-0 h-100 bg-white shadow-lg d-flex flex-column"
      style={{
        width: '400px',
        zIndex: 1050,
        transform: isOpen ? 'translateX(0)' : 'translateX(100%)',
        transition: 'transform 0.3s ease-in-out',
      }}
    >
      {/* Header */}
      <div className="border-bottom p-3 d-flex align-items-center justify-content-between">
        <div>
          <h5 className="mb-0 d-flex align-items-center gap-2">
            <Sparkles size={20} className="text-primary" />
            AI Assistant
          </h5>
          <small className="text-muted">
            Private Q&A about this document
          </small>
        </div>
        <div className="d-flex gap-2">
          {conversations.length > 0 && (
            <Button
              variant="outline-danger"
              size="sm"
              onClick={handleClearConversation}
              title="Clear conversation"
            >
              <Trash2 size={16} />
            </Button>
          )}
          <Button variant="light" size="sm" onClick={onClose}>
            <X size={18} />
          </Button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-grow-1 overflow-auto p-3">
        {loading && (
          <div className="d-flex justify-content-center align-items-center h-100">
            <Spinner animation="border" variant="primary" />
          </div>
        )}

        {error && (
          <Alert variant="danger" className="mb-3">
            <AlertCircle size={16} className="me-2" />
            {error}
          </Alert>
        )}

        {!loading && conversations.length === 0 && (
          <div className="text-center text-muted py-5">
            <Sparkles size={48} className="mb-3 text-secondary" />
            <p className="mb-2">Ask AI anything about this document</p>
            <small>AI will search the document and provide answers based on its content</small>
          </div>
        )}

        {!loading && conversations.map((pair, idx) => (
          <div key={idx} className="mb-4">
            {/* User question */}
            {pair.userQuery && (
              <div className="d-flex justify-content-end mb-2">
                <div
                  className="p-3 rounded-3 bg-primary text-white"
                  style={{
                    maxWidth: '75%',
                    wordWrap: 'break-word',
                    whiteSpace: 'pre-wrap',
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
      <div className="border-top bg-white p-3">
        <div className="d-flex gap-2 align-items-end">
          <div className="flex-grow-1">
            <Form.Control
              ref={textareaRef}
              as="textarea"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask AI about this document..."
              disabled={asking}
              rows={1}
              style={{
                resize: 'none',
                maxHeight: '150px',
                overflow: 'auto',
              }}
            />
          </div>

          <Button
            variant="primary"
            onClick={handleAskAI}
            disabled={asking || !query.trim()}
            className="d-flex align-items-center"
          >
            <Sparkles size={18} />
          </Button>
        </div>
        <small className="text-muted d-block mt-2">
          Press Enter to send, Shift+Enter for new line
        </small>
      </div>
    </div>
  );
}
