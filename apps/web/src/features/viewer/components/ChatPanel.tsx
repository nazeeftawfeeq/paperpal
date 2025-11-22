import { useState, useEffect, useRef } from 'react';
import { X, Loader, AlertCircle, Users } from 'lucide-react';
import { Button, Spinner, Alert } from 'react-bootstrap';
import { api } from '../../../lib/api';
import { ChatMessage, type ChatMessageData } from './ChatMessage';
import { ChatInput } from './ChatInput';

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
}

export function ChatPanel({
  documentId,
  isOpen,
  onClose,
  onPageClick,
  collaborators = [],
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchTime, setLastFetchTime] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollIntervalRef = useRef<number | null>(null);

  // Scroll to bottom when new messages arrive
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Fetch messages
  const fetchMessages = async (isPolling = false) => {
    try {
      if (!isPolling) setLoading(true);

      const params: Record<string, any> = { document: documentId };
      if (isPolling && lastFetchTime) {
        params.since = lastFetchTime;
      }

      const response = await api.get('/library/chat-messages/', { params });

      if (isPolling && lastFetchTime) {
        // Append new messages
        if (response.data.length > 0) {
          setMessages((prev) => [...prev, ...response.data]);
          setLastFetchTime(new Date().toISOString());
        }
      } else {
        // Initial load
        setMessages(response.data);
        setLastFetchTime(new Date().toISOString());
      }

      setError(null);
    } catch (err: any) {
      console.error('Failed to fetch messages:', err);
      if (!isPolling) {
        setError(err.response?.data?.detail || 'Failed to load chat messages');
      }
    } finally {
      if (!isPolling) setLoading(false);
    }
  };

  // Initial load
  useEffect(() => {
    if (isOpen && documentId) {
      fetchMessages(false);
    }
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
  }, [isOpen, documentId, lastFetchTime]);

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
      setLastFetchTime(new Date().toISOString());
      setError(null);
    } catch (err: any) {
      console.error('Failed to send message:', err);
      setError(err.response?.data?.detail || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  // Ask AI
  const handleAskAI = async (query: string) => {
    try {
      setSending(true);
      setError(null);

      // Add "AI is thinking..." placeholder
      const thinkingMessage: ChatMessageData = {
        id: -1,
        user: null,
        message: 'Thinking...',
        page_reference: null,
        cited_text: '',
        is_ai_response: true,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, thinkingMessage]);

      const response = await api.post('/library/chat-messages/ask_ai/', {
        document_id: documentId,
        query,
        include_history: true,
      });

      // Remove thinking message and add real response
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== -1),
        response.data,
      ]);
      setLastFetchTime(new Date().toISOString());
    } catch (err: any) {
      console.error('Failed to ask AI:', err);
      // Remove thinking message
      setMessages((prev) => prev.filter((m) => m.id !== -1));
      setError(err.response?.data?.error || 'Failed to get AI response');
    } finally {
      setSending(false);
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
        <Button variant="light" size="sm" onClick={onClose}>
          <X size={18} />
        </Button>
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
            <small>Start a conversation or ask AI about this document</small>
          </div>
        )}

        {!loading && messages.map((message) => (
          <ChatMessage
            key={message.id}
            message={message}
            onPageClick={onPageClick}
          />
        ))}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <ChatInput
        onSendMessage={handleSendMessage}
        onAskAI={handleAskAI}
        disabled={sending}
      />
    </div>
  );
}
