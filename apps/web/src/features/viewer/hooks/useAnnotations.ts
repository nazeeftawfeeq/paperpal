import { useState, useCallback, useEffect } from 'react';
import type { Annotation, ToolType } from '../types/annotations';
import {
  getAnnotations,
  createAnnotation,
  updateAnnotation,
  deleteAnnotation,
} from '../../../lib/api';

export function useAnnotations(documentId: number) {
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectedTool, setSelectedTool] = useState<ToolType>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load annotations from backend on mount / doc change
  const loadAnnotations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getAnnotations(documentId);
      setAnnotations(() => {
        // single source of truth; mirror to localStorage
        localStorage.setItem(`annotations_${documentId}`, JSON.stringify(data));
        return data;
      });
    } catch (err: any) {
      console.error('Failed to load annotations:', err);
      setError(err?.response?.data?.detail || 'Failed to load annotations');

      // Fallback to localStorage if API fails (for development)
      try {
        const stored = localStorage.getItem(`annotations_${documentId}`);
        if (stored) {
          const parsed: Annotation[] = JSON.parse(stored);
          setAnnotations(parsed);
        }
      } catch (storageErr) {
        console.error('LocalStorage fallback failed:', storageErr);
      }
    } finally {
      setIsLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    loadAnnotations();
  }, [documentId, loadAnnotations]);

  const addAnnotation = useCallback(async (
    annotation: Omit<Annotation, 'id' | 'document_title' | 'user' | 'created_at' | 'updated_at'>
  ): Promise<Annotation | null> => {
    const tempId = `temp_${Date.now()}`;

    // Optimistic add
    setAnnotations(prev => {
      const temp: Annotation = {
        ...annotation,
        id: tempId,
        document_title: '',
        user: '',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const next = [...prev, temp];
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(next));
      return next;
    });

    try {
      const saved = await createAnnotation(annotation);

      // Replace temp with real one; keep localStorage in sync
      setAnnotations(prev => {
        const next = prev.map(a => (a.id === tempId ? saved : a));
        localStorage.setItem(`annotations_${documentId}`, JSON.stringify(next));
        return next;
      });

      return saved;
    } catch (err: any) {
      console.error('Failed to create annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to create annotation');

      // Drop temp on error
      setAnnotations(prev => {
        const next = prev.filter(a => a.id !== tempId);
        localStorage.setItem(`annotations_${documentId}`, JSON.stringify(next));
        return next;
      });

      return null;
    }
  }, [documentId]);

  const updateAnnotationFn = useCallback(async (id: string, updates: Partial<Annotation>) => {
    // Optimistic update
    setAnnotations(prev => {
      const next = prev.map(a =>
        a.id === id ? { ...a, ...updates, updated_at: new Date().toISOString() } : a
      );
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(next));
      return next;
    });

    try {
      await updateAnnotation(id, updates);
      // (No-op here; state already updated optimistically)
    } catch (err: any) {
      console.error('Failed to update annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to update annotation');

      // Re-sync from server to revert optimistic change
      loadAnnotations();
    }
  }, [documentId, loadAnnotations]);

  const deleteAnnotationFn = useCallback(async (id: string) => {
    // Optimistic delete
    setAnnotations(prev => {
      const next = prev.filter(a => a.id !== id);
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(next));
      return next;
    });

    try {
      await deleteAnnotation(id);
      // (No-op; state already reflects deletion)
    } catch (err: any) {
      console.error('Failed to delete annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to delete annotation');
      // Revert by reloading truth
      loadAnnotations();
    }
  }, [documentId, loadAnnotations]);

  return {
    annotations,
    selectedTool,
    setSelectedTool,
    isLoading,
    error,
    loadAnnotations,
    addAnnotation,
    updateAnnotation: updateAnnotationFn,
    deleteAnnotation: deleteAnnotationFn,
  };
}
