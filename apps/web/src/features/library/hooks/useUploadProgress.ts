import { useState, useEffect, useCallback, useRef } from "react";
import { getDocumentProcessingStatus } from "../../../lib/api";
import type { UploadItem } from "../types/upload";

export function useUploadProgress() {
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const pollingInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const completedTimeouts = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  // Add a new upload to track
  const addUpload = useCallback((upload: UploadItem) => {
    setUploads((prev) => [...prev, upload]);
  }, []);

  // Remove an upload from the list
  const removeUpload = useCallback((id: number) => {
    setUploads((prev) => prev.filter((u) => u.id !== id));

    // Clear any pending timeout for this upload
    const timeout = completedTimeouts.current.get(id);
    if (timeout) {
      clearTimeout(timeout);
      completedTimeouts.current.delete(id);
    }
  }, []);

  // Update upload status
  const updateUploadStatus = useCallback((
    id: number,
    status: UploadItem["status"],
    progress: number,
    error?: string
  ) => {
    setUploads((prev) =>
      prev.map((u) =>
        u.id === id ? { ...u, status, progress, error } : u
      )
    );

    // Auto-remove completed uploads after 5 seconds
    if (status === "completed") {
      const timeout = setTimeout(() => {
        removeUpload(id);
      }, 5000);
      completedTimeouts.current.set(id, timeout);
    }
  }, [removeUpload]);

  // Poll for status updates
  useEffect(() => {
    const poll = async () => {
      const activeUploads = uploads.filter(
        (u) => u.status !== "completed" && u.status !== "failed"
      );

      for (const upload of activeUploads) {
        try {
          const status = await getDocumentProcessingStatus(upload.id);
          updateUploadStatus(
            upload.id,
            status.status as UploadItem["status"],
            status.progress,
            status.error
          );
        } catch (error) {
          console.error(`Failed to fetch status for document ${upload.id}:`, error);
        }
      }
    };

    // Start polling if there are active uploads
    const hasActiveUploads = uploads.some(
      (u) => u.status !== "completed" && u.status !== "failed"
    );

    if (hasActiveUploads) {
      // Poll immediately, then every 2 seconds
      poll();
      pollingInterval.current = setInterval(poll, 2000);
    } else {
      // Stop polling if no active uploads
      if (pollingInterval.current) {
        clearInterval(pollingInterval.current);
        pollingInterval.current = null;
      }
    }

    return () => {
      if (pollingInterval.current) {
        clearInterval(pollingInterval.current);
      }
    };
  }, [uploads, updateUploadStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      // Clear all timeouts
      completedTimeouts.current.forEach((timeout) => clearTimeout(timeout));
      completedTimeouts.current.clear();
    };
  }, []);

  return {
    uploads,
    addUpload,
    removeUpload,
    updateUploadStatus,
  };
}
