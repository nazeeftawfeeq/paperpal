/**
 * Annotated-PDF exports: start one, poll it, download, cancel, remove. One list shared by
 * the library and the viewer (kept in localStorage), so an export started in the viewer
 * still shows in the library.
 */
import { useCallback, useEffect, useState } from "react";
import { api, cancelExport, deleteExport } from "../../lib/api";
import type { AnnotationKind } from "../viewer/annotations/sync";

/** Body of POST /library/documents/<id>/export/ (the backend's ExportOptionsSerializer). */
export interface ExportOptions {
  include_annotations: boolean;
  annotation_filters: { kinds: AnnotationKind[]; include_own: boolean; include_others: boolean };
  page_range: { mode: "all" | "custom"; pages?: string };
  show_author_names: boolean;
  watermark: {
    enabled: boolean;
    text: string;
    position: "diagonal" | "header" | "footer" | "corner";
    opacity: number;
    color: string;
    font_size: number;
  };
}

export interface ExportItem {
  id: string; // the Celery task id
  documentTitle: string;
  status: "pending" | "processing" | "completed" | "failed";
  progress: number;
  current_step?: string;
  download_url?: string;
  file_path?: string;
  file_size?: number;
  filename?: string;
  expires_at?: string;
  annotation_count?: number;
  error?: string;
  startedAt: string;
}

const STORAGE_KEY = "pp-exports";
const POLL_MS = 2500;

function load(): ExportItem[] {
  try {
    const items = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as ExportItem[];
    // Finished exports expire on the server after an hour; don't keep stale links around.
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    return items.filter((e) => new Date(e.startedAt).getTime() > dayAgo);
  } catch {
    return [];
  }
}

export const isActive = (e: ExportItem) => e.status !== "completed" && e.status !== "failed";

function errorText(e: unknown, fallback: string) {
  const data = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
  return data?.detail || data?.error || fallback;
}

export function useExports() {
  const [exports, setExports] = useState<ExportItem[]>(load);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(exports));
  }, [exports]);

  // Another tab (or the other page) started or removed an export.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && setExports(load());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const activeIds = exports.filter(isActive).map((e) => e.id).join(",");
  useEffect(() => {
    if (!activeIds) return;
    const ids = activeIds.split(",");
    const t = window.setInterval(async () => {
      const results = await Promise.all(
        ids.map((id) =>
          api
            .get<Partial<ExportItem>>(`/library/exports/${id}/`)
            .then((r) => [id, r.data] as const)
            .catch(() => null),
        ),
      );
      setExports((prev) =>
        prev.map((e) => {
          const hit = results.find((r) => r?.[0] === e.id);
          if (!hit) return e;
          const s = hit[1];
          return {
            ...e,
            status: (s.status as ExportItem["status"]) ?? e.status,
            progress: s.progress ?? e.progress,
            current_step: s.current_step,
            download_url: s.download_url,
            file_path: s.file_path,
            file_size: s.file_size,
            filename: s.filename,
            expires_at: s.expires_at,
            annotation_count: s.annotation_count,
            error: s.error,
          };
        }),
      );
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [activeIds]);

  const start = useCallback(async (documentId: number, documentTitle: string, options: ExportOptions) => {
    try {
      const r = await api.post<{ task_id: string }>(`/library/documents/${documentId}/export/`, options);
      const item: ExportItem = {
        id: r.data.task_id,
        documentTitle,
        status: "pending",
        progress: 0,
        startedAt: new Date().toISOString(),
      };
      setExports((prev) => [item, ...prev]);
      return item;
    } catch (e) {
      throw new Error(errorText(e, "Couldn't start the export."));
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    setExports((prev) => prev.filter((e) => e.id !== id));
    await deleteExport(id).catch(() => undefined);
  }, []);

  const cancel = useCallback(async (id: string) => {
    await cancelExport(id).catch(() => undefined);
    setExports((prev) => prev.map((e) => (e.id === id ? { ...e, status: "failed", error: "Cancelled" } : e)));
  }, []);

  const download = useCallback((item: ExportItem) => {
    if (!item.download_url) return;
    const a = document.createElement("a");
    a.href = item.download_url;
    a.download = item.filename || "export.pdf";
    a.target = "_blank";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  return { exports, start, remove, cancel, download };
}
