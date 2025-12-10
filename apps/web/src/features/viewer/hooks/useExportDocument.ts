import { useState, useCallback } from 'react';
import { api } from '../../../lib/api';

export interface ExportOptions {
  include_annotations?: boolean;
  annotation_filters?: {
    types?: ('highlight' | 'note' | 'draw')[];
    include_own?: boolean;
    include_others?: boolean;
  };
  page_range?: {
    mode: 'all' | 'custom';
    pages?: string; // e.g., "1-5, 8, 11-15"
  };
  note_render_mode?: 'popup' | 'textbox' | 'none';
  note_textbox_style?: 'margin' | 'inline' | 'footnote'; // How to render textbox notes
  include_selected_text_in_popup?: boolean;
  show_author_names?: boolean;
  watermark?: {
    enabled?: boolean;
    type?: 'text' | 'image';
    text?: string;
    position?: 'diagonal' | 'header' | 'footer' | 'corner';
    opacity?: number;
    color?: string;
    font_size?: number;
  };
}

export interface ExportStatus {
  task_id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number;
  current_step?: string;
  download_url?: string;
  file_path?: string;
  file_size?: number;
  filename?: string;
  expires_at?: string;
  annotation_count?: number;
  error?: string;
}

export interface UseExportDocumentReturn {
  exportDocument: (documentId: number, options: ExportOptions) => Promise<string>;
  checkExportStatus: (taskId: string) => Promise<ExportStatus>;
  downloadExport: (url: string, filename: string) => void;
  isExporting: boolean;
  error: string | null;
}

export function useExportDocument(): UseExportDocumentReturn {
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exportDocument = useCallback(async (documentId: number, options: ExportOptions): Promise<string> => {
    setIsExporting(true);
    setError(null);

    try {
      const response = await api.post(`/library/documents/${documentId}/export/`, options);
      return response.data.task_id;
    } catch (err: any) {
      const errorMessage = err.response?.data?.detail || err.message || 'Failed to start export';
      setError(errorMessage);
      throw new Error(errorMessage);
    } finally {
      setIsExporting(false);
    }
  }, []);

  const checkExportStatus = useCallback(async (taskId: string): Promise<ExportStatus> => {
    try {
      const response = await api.get(`/library/exports/${taskId}/`);
      return response.data;
    } catch (err: any) {
      const errorMessage = err.response?.data?.detail || err.message || 'Failed to check export status';
      setError(errorMessage);
      throw new Error(errorMessage);
    }
  }, []);

  const downloadExport = useCallback((url: string, filename: string) => {
    // Create a temporary link and trigger download
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);

  return {
    exportDocument,
    checkExportStatus,
    downloadExport,
    isExporting,
    error,
  };
}
