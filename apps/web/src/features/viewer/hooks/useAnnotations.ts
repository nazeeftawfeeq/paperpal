import { useState, useCallback, useEffect } from 'react';
import type { Annotation, ToolType } from '../types/annotations';
import { 
  getAnnotations, 
  createAnnotation, 
  updateAnnotation, 
  deleteAnnotation 
} from '../../../lib/api';

export function useAnnotations(documentId: number) {
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectedTool, setSelectedTool] = useState<ToolType>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load annotations from backend on mount
  useEffect(() => {
    loadAnnotations();
  }, [documentId]);

  const loadAnnotations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getAnnotations(documentId);
      setAnnotations(data);
    } catch (err: any) {
      console.error('Failed to load annotations:', err);
      setError(err.response?.data?.detail || 'Failed to load annotations');
      
      // Fallback to localStorage if API fails (for development)
      try {
        const stored = localStorage.getItem(`annotations_${documentId}`);
        if (stored) {
          setAnnotations(JSON.parse(stored));
        }
      } catch (storageErr) {
        console.error('LocalStorage fallback failed:', storageErr);
      }
    } finally {
      setIsLoading(false);
    }
  }, [documentId]);

  const addAnnotation = useCallback(async (
    annotation: Omit<Annotation, 'id' | 'document_title' | 'user' | 'created_at' | 'updated_at'>
  ): Promise<Annotation | null> => {
    try {
      // Optimistic update - add to UI immediately
      const tempId = `temp_${Date.now()}`;
      const tempAnnotation: Annotation = {
        ...annotation,
        id: tempId,
        document_title: '',
        user: '',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      
      setAnnotations(prev => [...prev, tempAnnotation]);

      // Save to backend
      const savedAnnotation = await createAnnotation(annotation);

      // Replace temp annotation with real one
      setAnnotations(prev =>
        prev.map(ann => ann.id === tempId ? savedAnnotation : ann)
      );

      // Also save to localStorage as backup
      const allAnnotations = annotations.filter(a => a.id !== tempId).concat(savedAnnotation);
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(allAnnotations));

      return savedAnnotation;
    } catch (err: any) {
      console.error('Failed to create annotation:', err);
      setError(err.response?.data?.detail || 'Failed to create annotation');
      
      // Remove optimistic update on error
      setAnnotations(prev => prev.filter(ann => !ann.id.startsWith('temp_')));
      
      return null;
    }
  }, [documentId, annotations]);

  const updateAnnotationFn = useCallback(async (id: string, updates: Partial<Annotation>) => {
    try {
      // Optimistic update
      setAnnotations(prev =>
        prev.map(ann =>
          ann.id === id
            ? { ...ann, ...updates, updated_at: new Date().toISOString() }
            : ann
        )
      );

      // Update backend
      await updateAnnotation(id, updates);

      // Update localStorage backup
      const updated = annotations.map(ann =>
        ann.id === id ? { ...ann, ...updates } : ann
      );
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(updated));
    } catch (err: any) {
      console.error('Failed to update annotation:', err);
      setError(err.response?.data?.detail || 'Failed to update annotation');
      
      // Revert optimistic update
      loadAnnotations();
    }
  }, [documentId, annotations, loadAnnotations]);

  const deleteAnnotationFn = useCallback(async (id: string) => {
    try {
      // Optimistic delete
      setAnnotations(prev => prev.filter(ann => ann.id !== id));

      // Delete from backend
      await deleteAnnotation(id);

      // Update localStorage backup
      const updated = annotations.filter(ann => ann.id !== id);
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(updated));
    } catch (err: any) {
      console.error('Failed to delete annotation:', err);
      setError(err.response?.data?.detail || 'Failed to delete annotation');
      
      // Revert optimistic delete
      loadAnnotations();
    }
  }, [documentId, annotations, loadAnnotations]);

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