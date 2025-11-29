export interface ExportItem {
  id: string; // task_id
  documentTitle: string;
  filename?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number;
  current_step?: string;
  download_url?: string;
  file_path?: string;
  file_size?: number;
  annotation_count?: number;
  expires_at?: string;
  error?: string;
  startedAt: Date;
}
