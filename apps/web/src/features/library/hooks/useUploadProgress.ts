import { useState, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import { getDocumentProcessingStatus } from "../../../lib/api";
import type { UploadItem } from "../types/upload";

const UPLOAD_STORAGE_KEY = "upload_progress_state";

// Load uploads from localStorage
const loadUploadsFromStorage = (): UploadItem[] => {
  try {
    const stored = localStorage.getItem(UPLOAD_STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch (error) {
    console.error("Failed to load uploads from storage:", error);
  }
  return [];
};

// Save uploads to localStorage
const saveUploadsToStorage = (uploads: UploadItem[]) => {
  try {
    localStorage.setItem(UPLOAD_STORAGE_KEY, JSON.stringify(uploads));
  } catch (error) {
    console.error("Failed to save uploads to storage:", error);
  }
};

export function useUploadProgress() {
  const [uploads, setUploads] = useState<UploadItem[]>(loadUploadsFromStorage);
  const pollingInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const completedTimeouts = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const isPolling = useRef(false); // Prevent overlapping polls

  // Save uploads to localStorage whenever they change
  useEffect(() => {
    saveUploadsToStorage(uploads);
  }, [uploads]);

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
    const abortController = new AbortController();

    const poll = async () => {
      // Prevent overlapping polls
      if (isPolling.current) {
        return;
      }

      isPolling.current = true;

      // Get current uploads snapshot
      setUploads((currentUploads) => {
        const activeUploads = currentUploads.filter(
          (u) => u.status !== "completed" && u.status !== "failed"
        );

        // Poll all active uploads in parallel with abort signal
        Promise.all(
          activeUploads.map(async (upload) => {
            try {
              const status = await getDocumentProcessingStatus(upload.id, abortController.signal);
              updateUploadStatus(
                upload.id,
                status.status as UploadItem["status"],
                status.progress,
                status.error
              );
            } catch (error: unknown) {
              // Don't log errors if request was aborted
              const isAborted =
                axios.isCancel(error) ||
                (error instanceof Error &&
                  (error.name === "CanceledError" || error.name === "AbortError"));
              if (!isAborted) {
                console.error(`Failed to fetch status for document ${upload.id}:`, error);
              }
            }
          })
        ).finally(() => {
          isPolling.current = false;
        });

        return currentUploads; // Don't modify state here
      });
    };

    // Start polling if there are active uploads
    const hasActiveUploads = uploads.some(
      (u) => u.status !== "completed" && u.status !== "failed"
    );

    if (hasActiveUploads && !pollingInterval.current) {
      // Start polling every 2 seconds (don't poll immediately to avoid race condition)
      pollingInterval.current = setInterval(poll, 2000);
    } else if (!hasActiveUploads && pollingInterval.current) {
      // Stop polling if no active uploads
      clearInterval(pollingInterval.current);
      pollingInterval.current = null;
    }

    return () => {
      // Cancel any in-flight requests
      abortController.abort();

      if (pollingInterval.current) {
        clearInterval(pollingInterval.current);
        pollingInterval.current = null;
      }
    };
  }, [uploads, updateUploadStatus]);

  // Cleanup on unmount
  useEffect(() => {
    const timeouts = completedTimeouts.current;
    return () => {
      // Clear all timeouts
      timeouts.forEach((timeout) => clearTimeout(timeout));
      timeouts.clear();
    };
  }, []);

  return {
    uploads,
    addUpload,
    removeUpload,
    updateUploadStatus,
  };
}
