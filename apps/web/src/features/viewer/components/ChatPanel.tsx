import { useState, useEffect, useRef, useCallback } from 'react';
import { X, AlertCircle, Users, Trash2, MessageCircle, ArrowLeft } from 'lucide-react';
import { Button, Spinner, Alert } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { ChatMessage, type ChatMessageData } from './ChatMessage';
import { ChatInput } from './ChatInput';
import { useUser } from '../../../contexts/UserContext';
import { useMobile } from '../../../hooks/useMobile';

interface ChatPanelProps {
  documentId: number;
  isOpen: boolean;
  onClose: () => void;
  onPageClick?: (pageNumber: number) => void;
  collaborators?: Array<{
    id: number;
    username: string;
    email?: string;
    first_name?: string;
    last_name?: string;
  }>;
  isOwner?: boolean;
}

export function ChatPanel({
  documentId,
  isOpen,
  onClose,
  onPageClick,
  collaborators = [],
  isOwner = false,
}: ChatPanelProps) {
  const { isMobile } = useMobile();

  // Load cached messages from localStorage on mount
  const [messages, setMessages] = useState<ChatMessageData[]>(() => {
    try {
      const cacheKey = `chat_messages_${documentId}`;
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
      console.error('Failed to load cached chat messages:', error);
      return [];
    }
  });

  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const { currentUser } = useUser();
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const lastFetchTimeRef = useRef<string | null>(null);

  // Save messages to localStorage whenever they change
  useEffect(() => {
    try {
      const cacheKey = `chat_messages_${documentId}`;
      localStorage.setItem(cacheKey, JSON.stringify(messages));
    } catch (error) {
      console.error('Failed to cache chat messages:', error);
    }
  }, [messages, documentId]);

  // Scroll to bottom when new messages arrive
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Fetch messages
  const fetchMessages = useCallback(async (isPolling = false) => {
    try {
      if (!isPolling) setLoading(true);

      const params: Record<string, string | number> = { document: documentId };
      if (isPolling && lastFetchTimeRef.current) {
        params.since = lastFetchTimeRef.current;
      }

      const response = await api.get('/library/chat-messages/', { params });

      if (isPolling && lastFetchTimeRef.current) {
        // Append new messages (already sorted by API, but ensure consistency)
        if (response.data.length > 0) {
          setMessages((prev) => {
            const combined = [...prev, ...response.data];
            // Sort by created_at timestamp (oldest to newest)
            return combined.sort((a, b) =>
              new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
          });
          lastFetchTimeRef.current = new Date().toISOString();
        }
      } else {
        // Initial load - sort by created_at timestamp (oldest to newest)
        const sortedMessages = [...response.data].sort((a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
        setMessages(sortedMessages);
        lastFetchTimeRef.current = new Date().toISOString();
      }

      setError(null);
    } catch (err) {
      console.error('Failed to fetch messages:', err);
      if (!isPolling) {
        const error = err as { response?: { data?: { detail?: string } } };
        setError(error.response?.data?.detail || 'Failed to load chat messages');
      }
    } finally {
      if (!isPolling) setLoading(false);
    }
  }, [documentId]);

  // Initial load
  useEffect(() => {
    if (isOpen && documentId) {
      fetchMessages(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, documentId]);

  // Polling for new messages
  useEffect(() => {
    if (isOpen && documentId) {
      // Poll every 5 seconds
      pollIntervalRef.current = window.setInterval(() => {
        fetchMessages(true);
      }, 5000);
    }

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, documentId]);

  // Send regular message
  const handleSendMessage = async (message: string) => {
    try {
      setSending(true);

      const response = await api.post('/library/chat-messages/', {
        document: documentId,
        message,
      });

      // Add message optimistically
      setMessages((prev) => [...prev, response.data]);
      lastFetchTimeRef.current = new Date().toISOString();
      setError(null);
    } catch (err) {
      console.error('Failed to send message:', err);
      const error = err as { response?: { data?: { detail?: string } } };
      setError(error.response?.data?.detail || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  // Clear all chat messages (owner only)
  const handleClearConversation = async () => {
    if (!confirm('Clear all chat messages for everyone? This cannot be undone.')) {
      return;
    }

    try {
      setLoading(true);

      // Delete all chat messages for this document
      await Promise.all(
        messages.map(msg => api.delete(`/library/chat-messages/${msg.id}/`))
      );

      setMessages([]);

      // Clear localStorage cache
      try {
        const cacheKey = `chat_messages_${documentId}`;
        localStorage.removeItem(cacheKey);
      } catch (error) {
        console.error('Failed to clear chat message cache:', error);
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
            <MessageCircle size={20} strokeWidth={2} />
            Chat
          </h6>
          {collaborators.length > 0 && (
            <small className="d-flex align-items-center gap-1 text-muted" style={{ fontSize: '0.75rem' }}>
              <Users size={12} />
              {collaborators.length} collaborator{collaborators.length > 1 ? 's' : ''}
            </small>
          )}
        </div>
        <div className="d-flex gap-2">
          {isOwner && messages.length > 0 && (
            <Button
              variant="light"
              size="sm"
              onClick={handleClearConversation}
              title="Clear all chat messages"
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
                style={{ color: '#4facfe', width: '3rem', height: '3rem' }}
              />
              <p className="mt-3 text-muted">Loading messages...</p>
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

        {!loading && messages.length === 0 && (
          <div className="text-center py-5 px-3">
            <div
              className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3"
              style={{
                width: '64px',
                height: '64px',
                backgroundColor: '#e9ecef',
              }}
            >
              <MessageCircle size={32} color="#6c757d" strokeWidth={2} />
            </div>
            <h6 className="mb-2 text-muted">
              No messages yet
            </h6>
            <small className="text-muted">
              Start a conversation with your collaborators
            </small>
          </div>
        )}

        {!loading && messages.map((message) => (
          <ChatMessage
            key={message.id}
            message={message}
            onPageClick={onPageClick}
            currentUserId={currentUser?.id}
          />
        ))}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <ChatInput
        onSendMessage={handleSendMessage}
        disabled={sending}
      />
    </div>
  );
}
