export interface UploadItem {
  id: number;
  filename: string;
  status: "pending" | "extracting" | "ocr" | "summarizing" | "completed" | "failed";
  progress: number; // 0-100
  error?: string;
  startedAt: Date;
  fileSize: number;
  folderId: number | null;
}
