import { useEffect, useState } from 'react';
import { CheckCircle, XCircle, Download, X, Loader2, FileDown } from 'lucide-react';
import type { ExportStatus } from '../hooks/useExportDocument';

interface ExportProgressToastProps {
  taskId: string;
  documentTitle: string;
  onCheckStatus: (taskId: string) => Promise<ExportStatus>;
  onDownload: (url: string, filename: string) => void;
  onClose: () => void;
}

export function ExportProgressToast({
  taskId,
  documentTitle,
  onCheckStatus,
  onDownload,
  onClose,
}: ExportProgressToastProps) {
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | undefined;
    let isMounted = true;

    const pollStatus = async () => {
      try {
        const result = await onCheckStatus(taskId);

        if (!isMounted) return;

        setStatus(result);

        // Stop polling if completed or failed
        if (result.status === 'completed' || result.status === 'failed') {
          if (intervalId !== undefined) clearInterval(intervalId);
        }
      } catch (err: any) {
        if (!isMounted) return;
        setError(err.message);
        if (intervalId !== undefined) clearInterval(intervalId);
      }
    };

    // Initial poll
    pollStatus();

    // Poll every 2 seconds
    intervalId = setInterval(pollStatus, 2000);

    return () => {
      isMounted = false;
      if (intervalId !== undefined) clearInterval(intervalId);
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
      return <CheckCircle size={20} style={{ color: '#28a745' }} />;
    }
    if (status?.status === 'failed' || error) {
      return <XCircle size={20} style={{ color: '#dc3545' }} />;
    }
    return <Loader2 size={20} className="spinner-border-sm" style={{ animation: 'spin 1s linear infinite', color: '#007bff' }} />;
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
      className="position-fixed shadow-lg rounded-3"
      style={{
        bottom: '20px',
        right: '20px',
        width: '380px',
        maxWidth: '90vw',
        backgroundColor: 'white',
        border: '1px solid #e9ecef',
        zIndex: 10000,
      }}
    >
      {/* Header */}
      <div
        className="d-flex justify-content-between align-items-center px-3 py-2"
        style={{ borderBottom: '1px solid #e9ecef' }}
      >
        <div className="d-flex align-items-center gap-2">
          {getStatusIcon()}
          <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>
            {getStatusText()}
          </span>
        </div>
        <button
          className="btn btn-sm p-0"
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: '#6c757d' }}
        >
          <X size={18} />
        </button>
      </div>

      {/* Content */}
      <div className="px-3 py-3">
        {/* Document name */}
        <div className="mb-2 d-flex align-items-center gap-2">
          <FileDown size={16} style={{ color: '#6c757d', flexShrink: 0 }} />
          <span style={{ fontSize: '0.85rem', color: '#495057', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {documentTitle}
          </span>
        </div>

        {/* Progress bar */}
        {status?.status !== 'completed' && status?.status !== 'failed' && !error && (
          <div className="mb-2">
            <div className="progress" style={{ height: '6px' }}>
              <div
                className="progress-bar progress-bar-striped progress-bar-animated"
                role="progressbar"
                style={{ width: `${getProgressPercentage()}%`, backgroundColor: getStatusColor() }}
                aria-valuenow={getProgressPercentage()}
                aria-valuemin={0}
                aria-valuemax={100}
              />
            </div>
            <div className="text-muted mt-1" style={{ fontSize: '0.75rem' }}>
              {getProgressPercentage()}%
            </div>
          </div>
        )}

        {/* Completed state */}
        {status?.status === 'completed' && (
          <div>
            <div className="mb-2" style={{ fontSize: '0.85rem', color: '#6c757d' }}>
              <div>Size: {((status.file_size || 0) / 1024 / 1024).toFixed(2)} MB</div>
              {status.annotation_count !== undefined && (
                <div>Annotations: {status.annotation_count}</div>
              )}
            </div>
            <button
              className="btn btn-primary btn-sm w-100 d-flex align-items-center justify-content-center gap-2"
              onClick={handleDownload}
            >
              <Download size={16} />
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
    </div>
  );
}

// Add this to your global CSS or component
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
