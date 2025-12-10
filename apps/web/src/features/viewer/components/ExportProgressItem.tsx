import { X, FileDown, CheckCircle, XCircle, Loader2, Download } from 'lucide-react';
import type { ExportItem } from '../types/export';
import { formatDistanceToNow } from 'date-fns';

interface ExportProgressItemProps {
  export: ExportItem;
  onRemove: (id: string) => void;
  onCancel: (id: string) => void;
  onDownload: (url: string, filename: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStatusText(status: ExportItem['status'], currentStep?: string) {
  switch (status) {
    case 'pending':
      return 'Waiting to start';
    case 'processing':
      return currentStep || 'Exporting PDF';
    case 'completed':
      return 'Done';
    case 'failed':
      return 'Failed';
  }
}

function getProgressColor(status: ExportItem['status']) {
  switch (status) {
    case 'completed':
      return '#28a745';
    case 'failed':
      return '#dc3545';
    default:
      return '#007bff';
  }
}

export function ExportProgressItem({
  export: exportItem,
  onRemove,
  onCancel,
  onDownload,
}: ExportProgressItemProps) {
  const isActive = exportItem.status !== 'completed' && exportItem.status !== 'failed';
  const statusText = getStatusText(exportItem.status, exportItem.current_step);
  const progressColor = getProgressColor(exportItem.status);

  const getStatusIcon = () => {
    if (exportItem.status === 'completed') {
      return <CheckCircle size={16} style={{ color: '#28a745' }} strokeWidth={2} />;
    }
    if (exportItem.status === 'failed') {
      return <XCircle size={16} style={{ color: '#dc3545' }} strokeWidth={2} />;
    }
    return <Loader2 size={16} style={{ animation: 'spin 1s linear infinite', color: '#007bff' }} strokeWidth={2} />;
  };

  return (
    <>
      <style>{`
        @keyframes spin {
          from {
            transform: rotate(0deg);
          }
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
      <div
        className="d-flex align-items-start gap-3 py-3 px-3"
        style={{ borderBottom: '1px solid #e9ecef' }}
      >
      {/* File Icon */}
      <div
        className="d-flex align-items-center justify-content-center flex-shrink-0"
        style={{
          width: 32,
          height: 32,
          backgroundColor: '#f8f9fa',
          borderRadius: 4,
        }}
      >
        <FileDown size={18} color="#6c757d" />
      </div>

      {/* Content */}
      <div className="flex-grow-1" style={{ minWidth: 0 }}>
        {/* Filename and Cancel/Remove */}
        <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
          <span
            className="text-truncate"
            style={{ fontSize: '0.875rem', fontWeight: 500, color: '#212529' }}
            title={exportItem.filename || exportItem.documentTitle}
          >
            {exportItem.filename || exportItem.documentTitle}
          </span>
          <button
            onClick={() => (isActive ? onCancel(exportItem.id) : onRemove(exportItem.id))}
            className="btn btn-sm p-0 border-0 bg-transparent flex-shrink-0"
            title={isActive ? 'Cancel' : 'Remove'}
            style={{ width: 20, height: 20 }}
          >
            <X size={16} color="#6c757d" />
          </button>
        </div>

        {/* Status and Progress */}
        <div className="d-flex align-items-center gap-2 mb-2">
          {getStatusIcon()}
          <span style={{ fontSize: '0.75rem', color: '#6c757d' }}>
            {statusText}
            {isActive && ` • ${exportItem.progress}%`}
          </span>
        </div>

        {/* Progress Bar (only for active exports) */}
        {isActive && (
          <div
            className="position-relative mb-2"
            style={{
              width: '100%',
              height: 4,
              backgroundColor: '#e9ecef',
              borderRadius: 2,
              overflow: 'hidden',
            }}
          >
            <div
              className="progress-bar-striped progress-bar-animated"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                height: '100%',
                width: `${exportItem.progress}%`,
                backgroundColor: progressColor,
                transition: 'width 0.3s ease-out',
              }}
            />
          </div>
        )}

        {/* Completed state */}
        {exportItem.status === 'completed' && exportItem.download_url && (
          <div>
            <div className="d-flex align-items-center gap-2 mb-2" style={{ fontSize: '0.75rem', color: '#6c757d' }}>
              {exportItem.file_size && <span>{formatFileSize(exportItem.file_size)}</span>}
              {exportItem.annotation_count !== undefined && (
                <>
                  <span>•</span>
                  <span>{exportItem.annotation_count} annotations</span>
                </>
              )}
            </div>
            <button
              className="btn btn-primary btn-sm d-flex align-items-center gap-2"
              onClick={() => onDownload(exportItem.download_url!, exportItem.filename || 'export.pdf')}
              style={{
                fontWeight: 500,
                fontSize: '0.8125rem',
                padding: '6px 12px',
              }}
            >
              <Download size={14} strokeWidth={2} />
              Download PDF
            </button>
            {/* Warning about file deletion */}
            <div
              className="mt-2 px-2 py-1 rounded"
              style={{
                fontSize: '0.7rem',
                color: '#856404',
                background: '#fff3cd',
                border: '1px solid #ffeaa7',
                lineHeight: '1.4',
              }}
            >
              ⚠️ Closing will delete this export
            </div>
          </div>
        )}

        {/* Failed state */}
        {exportItem.status === 'failed' && (
          <div
            className="alert alert-danger mb-0 py-1 px-2"
            style={{ fontSize: '0.75rem' }}
          >
            {exportItem.error || 'Export failed'}
          </div>
        )}

        {/* Time info */}
        <div className="mt-2" style={{ fontSize: '0.7rem', color: '#6c757d' }}>
          Started {formatDistanceToNow(exportItem.startedAt, { addSuffix: true })}
        </div>
      </div>
    </div>
    </>
  );
}
