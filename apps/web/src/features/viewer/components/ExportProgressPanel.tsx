import { useEffect, useState, useRef } from 'react';
import { CheckCircle, XCircle, Download, X, Loader2, FileDown, ChevronDown, ChevronUp } from 'lucide-react';
import type { ExportStatus } from '../hooks/useExportDocument';

interface ExportProgressPanelProps {
  taskId: string;
  documentTitle: string;
  onCheckStatus: (taskId: string) => Promise<ExportStatus>;
  onDownload: (url: string, filename: string) => void;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLButtonElement | null>;
}

export function ExportProgressPanel({
  taskId,
  documentTitle,
  onCheckStatus,
  onDownload,
  onClose,
  anchorRef,
}: ExportProgressPanelProps) {
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [position, setPosition] = useState({ top: 110, right: 16 });
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updatePosition = () => {
      if (anchorRef?.current && panelRef.current) {
        const anchorRect = anchorRef.current.getBoundingClientRect();

        // Position panel below the anchor button, aligned to the right edge
        const top = anchorRect.bottom + 8;
        const right = window.innerWidth - anchorRect.right;

        setPosition({ top, right });
      }
    };

    // Update position on mount and when window resizes
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition);
    };
  }, [anchorRef]);

  useEffect(() => {
    let intervalId: NodeJS.Timeout;
    let isMounted = true;

    const pollStatus = async () => {
      try {
        const result = await onCheckStatus(taskId);

        if (!isMounted) return;

        setStatus(result);

        // Stop polling if completed or failed
        if (result.status === 'completed' || result.status === 'failed') {
          clearInterval(intervalId);

          // Auto-expand when completed
          if (result.status === 'completed') {
            setIsMinimized(false);
          }
        }
      } catch (err: any) {
        if (!isMounted) return;
        setError(err.message);
        clearInterval(intervalId);
      }
    };

    // Initial poll
    pollStatus();

    // Poll every 2 seconds
    intervalId = setInterval(pollStatus, 2000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  }, [taskId, onCheckStatus]);

  const handleDownload = () => {
    if (status?.download_url && status?.filename) {
      onDownload(status.download_url, status.filename);
    }
  };

  const getStatusColor = () => {
    if (status?.status === 'completed') return '#28a745';
    if (status?.status === 'failed' || error) return '#dc3545';
    return '#007bff';
  };

  const getStatusIcon = () => {
    if (status?.status === 'completed') {
      return (
        <div style={{
          width: 20,
          height: 20,
          borderRadius: '50%',
          background: 'rgba(255,255,255,0.25)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          <CheckCircle size={14} style={{ color: 'white' }} strokeWidth={2.5} />
        </div>
      );
    }
    if (status?.status === 'failed' || error) {
      return (
        <div style={{
          width: 20,
          height: 20,
          borderRadius: '50%',
          background: 'rgba(255,255,255,0.25)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          <XCircle size={14} style={{ color: 'white' }} strokeWidth={2.5} />
        </div>
      );
    }
    return (
      <div style={{
        width: 20,
        height: 20,
        borderRadius: '50%',
        background: 'rgba(255,255,255,0.25)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
        <Loader2 size={14} style={{ animation: 'spin 1s linear infinite', color: 'white' }} strokeWidth={2.5} />
      </div>
    );
  };

  const getStatusText = () => {
    if (error) return 'Export failed';
    if (!status) return 'Starting export...';

    switch (status.status) {
      case 'pending':
        return 'Waiting to start...';
      case 'processing':
        return status.current_step || 'Exporting PDF...';
      case 'completed':
        return 'Export complete!';
      case 'failed':
        return 'Export failed';
      default:
        return 'Processing...';
    }
  };

  const getProgressPercentage = () => {
    return status?.progress || 0;
  };

  return (
    <div
      ref={panelRef}
      className="position-fixed bg-white rounded-3 shadow-lg"
      onClick={(e) => e.stopPropagation()}
      style={{
        top: position.top,
        right: position.right,
        width: 340,
        maxWidth: '90vw',
        zIndex: 1050,
        overflow: 'hidden',
        border: '1px solid rgba(0,0,0,0.08)',
      }}
    >
      {/* Header */}
      <div
        className="px-3 py-2 d-flex justify-content-between align-items-center"
        style={{
          cursor: 'pointer',
          background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        }}
        onClick={() => setIsMinimized(!isMinimized)}
      >
        <div className="d-flex align-items-center gap-2">
          {getStatusIcon()}
          <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'white' }}>
            {getStatusText()}
          </span>
        </div>
        <div className="d-flex align-items-center gap-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setIsMinimized(!isMinimized);
            }}
            className="btn btn-sm border-0 p-1"
            title={isMinimized ? 'Expand' : 'Collapse'}
            style={{
              width: 24,
              height: 24,
              background: 'rgba(255,255,255,0.2)',
              color: 'white',
              borderRadius: '6px',
              transition: 'background 0.2s',
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.3)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.2)'}
          >
            {isMinimized ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="btn btn-sm border-0 p-1"
            title="Close"
            style={{
              width: 24,
              height: 24,
              background: 'rgba(255,255,255,0.2)',
              color: 'white',
              borderRadius: '6px',
              transition: 'background 0.2s',
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.3)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.2)'}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Content */}
      {!isMinimized && (
        <div className="p-3">
          {/* Document name */}
          <div className="mb-3 d-flex align-items-center gap-2 p-2 rounded" style={{ background: '#f8f9fa' }}>
            <div style={{
              width: 32,
              height: 32,
              borderRadius: '8px',
              background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}>
              <FileDown size={16} style={{ color: 'white' }} strokeWidth={2.5} />
            </div>
            <span style={{
              fontSize: '0.8125rem',
              color: '#212529',
              fontWeight: 500,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}>
              {documentTitle}
            </span>
          </div>

          {/* Progress bar */}
          {status?.status !== 'completed' && status?.status !== 'failed' && !error && (
            <div className="mb-3">
              <div className="progress" style={{ height: '8px', borderRadius: '8px', background: '#e9ecef' }}>
                <div
                  className="progress-bar progress-bar-striped progress-bar-animated"
                  role="progressbar"
                  style={{
                    width: `${getProgressPercentage()}%`,
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    borderRadius: '8px',
                  }}
                  aria-valuenow={getProgressPercentage()}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              </div>
              <div className="d-flex justify-content-between align-items-center mt-2">
                <span style={{ fontSize: '0.75rem', color: '#6c757d', fontWeight: 500 }}>
                  {getProgressPercentage()}%
                </span>
              </div>
            </div>
          )}

          {/* Completed state */}
          {status?.status === 'completed' && (
            <div>
              <div className="mb-3 d-flex gap-3" style={{ fontSize: '0.8125rem' }}>
                <div className="d-flex align-items-center gap-1">
                  <div style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: '#667eea'
                  }} />
                  <span style={{ color: '#6c757d' }}>
                    {((status.file_size || 0) / 1024 / 1024).toFixed(2)} MB
                  </span>
                </div>
                {status.annotation_count !== undefined && (
                  <div className="d-flex align-items-center gap-1">
                    <div style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: '#764ba2'
                    }} />
                    <span style={{ color: '#6c757d' }}>
                      {status.annotation_count} annotations
                    </span>
                  </div>
                )}
              </div>
              <button
                className="btn btn-sm w-100 d-flex align-items-center justify-content-center gap-2 border-0"
                onClick={handleDownload}
                style={{
                  background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                  color: 'white',
                  fontWeight: 600,
                  fontSize: '0.8125rem',
                  padding: '10px',
                  borderRadius: '8px',
                  transition: 'transform 0.2s, box-shadow 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-1px)';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.4)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <Download size={16} strokeWidth={2.5} />
                Download PDF
              </button>
            </div>
          )}

          {/* Error state */}
          {(status?.status === 'failed' || error) && (
            <div className="alert alert-danger mb-0 py-2 px-2" style={{ fontSize: '0.85rem' }}>
              {status?.error || error || 'An error occurred during export'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Add keyframe animation for spinner
const style = document.createElement('style');
style.textContent = `
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
`;
document.head.appendChild(style);
