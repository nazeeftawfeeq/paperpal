import { useState, useEffect, useRef, useCallback } from 'react';
import { X, AlertCircle, Users, Trash2 } from 'lucide-react';
import { Button, Spinner, Alert } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { ChatMessage, type ChatMessageData } from './ChatMessage';
import { ChatInput } from './ChatInput';
import { useUser } from '../../../contexts/UserContext';

interface ChatPanelProps {
  documentId: number;
  isOpen: boolean;
  onClose: () => void;
  onPageClick?: (pageNumber: number) => void;
  collaborators?: Array<{
    id: number;
    username: string;
    first_name: string;
    last_name: string;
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
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const { currentUser } = useUser();
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const lastFetchTimeRef = useRef<string | null>(null);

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
        // Append new messages
        if (response.data.length > 0) {
          setMessages((prev) => [...prev, ...response.data]);
          lastFetchTimeRef.current = new Date().toISOString();
        }
      } else {
        // Initial load
        setMessages(response.data);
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

  // Clear all collaborative chat messages (owner only)
  const handleClearConversation = async () => {
    if (!confirm('Clear all chat messages for everyone? This cannot be undone.')) {
      return;
    }

    try {
      setLoading(true);

      // Get all messages for this document
      const response = await api.get('/library/chat-messages/', {
        params: { document: documentId }
      });

      const allMessages: ChatMessageData[] = response.data;

      // Filter out AI-related messages, only delete collaborative chat
      const chatMessageIds: number[] = [];

      for (let i = 0; i < allMessages.length; i++) {
        const msg = allMessages[i];

        // Skip AI responses
        if (msg.is_ai_response) continue;

        // Skip user messages that are AI questions (next message is AI response)
        if (i < allMessages.length - 1 && allMessages[i + 1].is_ai_response) {
          continue;
        }

        // This is a collaborative chat message
        chatMessageIds.push(msg.id);
      }

      // Delete all collaborative chat messages
      await Promise.all(
        chatMessageIds.map(id => api.delete(`/library/chat-messages/${id}/`))
      );

      setMessages([]);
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
          <h5 className="mb-0">Chat</h5>
          {collaborators.length > 0 && (
            <small className="text-muted d-flex align-items-center gap-1">
              <Users size={14} />
              {collaborators.length} collaborator{collaborators.length > 1 ? 's' : ''}
            </small>
          )}
        </div>
        <div className="d-flex gap-2">
          {isOwner && messages.length > 0 && (
            <Button
              variant="outline-danger"
              size="sm"
              onClick={handleClearConversation}
              title="Clear all chat messages"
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

        {!loading && messages.length === 0 && (
          <div className="text-center text-muted py-5">
            <p className="mb-2">No messages yet</p>
            <small>Start a conversation with your collaborators</small>
          </div>
        )}

        {!loading && messages.filter((m, idx) => {
          // Filter out AI responses
          if (m.is_ai_response) return false;

          // Filter out user messages that were AI questions
          // (check if next message is an AI response)
          if (idx < messages.length - 1 && messages[idx + 1].is_ai_response) {
            return false;
          }

          return true;
        }).map((message) => (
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
