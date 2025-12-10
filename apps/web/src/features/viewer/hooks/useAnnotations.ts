import { useState, useCallback, useEffect } from 'react';
import type { Annotation, ToolType } from '../types/annotations';
import type { User } from '../../../contexts/UserContext';
import {
  getAnnotations,
  createAnnotation,
  updateAnnotation,
  deleteAnnotation,
} from '../../../lib/api';

export function useAnnotations(documentId: number, currentUser: User | null) {
  // Initialize with cached annotations for instant display
  const [annotations, setAnnotations] = useState<Annotation[]>(() => {
    try {
      const cached = localStorage.getItem(`annotations_${documentId}`);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (err) {
      console.error('Failed to load cached annotations:', err);
    }
    return [];
  });
  const [selectedTool, setSelectedTool] = useState<ToolType>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ------- load -------
  const loadAnnotations = useCallback(async () => {
    // Guard: invalid/undefined id
    if (documentId === undefined || documentId === null || Number.isNaN(documentId)) {
      setAnnotations([]);
      return;
    }

    let aborted = false;
    setIsLoading(true);
    setError(null);

    try {
      const data = await getAnnotations(documentId);
      if (!aborted) {
        setAnnotations(data);
        // Cache the fresh data
        try {
          localStorage.setItem(`annotations_${documentId}`, JSON.stringify(data));
        } catch (storageErr) {
          console.error('Failed to cache annotations:', storageErr);
        }
      }
    } catch (err: any) {
      if (!aborted) {
        console.error('Failed to load annotations:', err);
        setError(err?.response?.data?.detail || 'Failed to load annotations');

        // Dev fallback: last-known cache
        try {
          const stored = localStorage.getItem(`annotations_${documentId}`);
          if (stored) setAnnotations(JSON.parse(stored));
        } catch (storageErr) {
          console.error('LocalStorage fallback failed:', storageErr);
        }
      }
    } finally {
      if (!aborted) setIsLoading(false);
    }

    // return a cancel function for callers that want it (we also handle via effect below)
    return () => { aborted = true; };
  }, [documentId]);

  useEffect(() => {
    let cancel: (() => void) | void;
    (async () => {
      cancel = await loadAnnotations();
    })();
    return () => {
      if (typeof cancel === 'function') cancel();
    };
  }, [loadAnnotations]);

  // ------- create (optimistic) -------
  const addAnnotation = useCallback(async (
    annotation: Omit<Annotation, 'id' | 'document_title' | 'user' | 'created_at' | 'updated_at'>
  ): Promise<Annotation | null> => {
    const tempId = `temp_${Date.now()}`;

    // optimistic add - use current user info for smooth badge display
    setAnnotations(prev => [
      ...prev,
      {
        ...annotation,
        id: tempId,
        document_title: '',
        user: currentUser ? {
          id: currentUser.id,
          username: currentUser.username,
          email: currentUser.email,
          first_name: currentUser.first_name,
          last_name: currentUser.last_name,
        } : {
          id: 0,
          username: '',
          email: '',
          first_name: '',
          last_name: '',
        },
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as Annotation,
    ]);

    try {
      const saved = await createAnnotation(annotation);

      // swap temp -> real
      setAnnotations(prev =>
        prev.map(a => (a.id === tempId ? saved : a))
      );

      // cache
      setTimeout(() => {
        // use latest state
        setAnnotations(prev => {
          localStorage.setItem(`annotations_${documentId}`, JSON.stringify(prev));
          return prev;
        });
      }, 0);

      return saved;
    } catch (err: any) {
      console.error('Failed to create annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to create annotation');

      // remove temp on error
      setAnnotations(prev => prev.filter(a => a.id !== tempId));
      return null;
    }
  }, [documentId, currentUser]);

  // ------- update (optimistic) -------
  const updateAnnotationFn = useCallback(async (id: string, updates: Partial<Annotation>) => {
    const ts = new Date().toISOString();

    // optimistic update
    setAnnotations(prev =>
      prev.map(a => (a.id === id ? { ...a, ...updates, updated_at: ts } : a))
    );

    try {
      await updateAnnotation(id, updates);
      // refresh cache
      setAnnotations(prev => {
        localStorage.setItem(`annotations_${documentId}`, JSON.stringify(prev));
        return prev;
      });
    } catch (err: any) {
      console.error('Failed to update annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to update annotation');
      // revert by reloading
      loadAnnotations();
    }
  }, [documentId, loadAnnotations]);

  // ------- delete (optimistic) -------
  const deleteAnnotationFn = useCallback(async (id: string) => {
    // optimistic remove
    setAnnotations(prev => prev.filter(a => a.id !== id));

    try {
      await deleteAnnotation(id);
      // refresh cache
      setAnnotations(prev => {
        localStorage.setItem(`annotations_${documentId}`, JSON.stringify(prev));
        return prev;
      });
    } catch (err: any) {
      console.error('Failed to delete annotation:', err);
      setError(err?.response?.data?.detail || 'Failed to delete annotation');
      // revert by reloading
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


