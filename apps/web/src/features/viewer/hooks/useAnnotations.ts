import { useState, useCallback, useEffect } from 'react';
import type { Annotation } from '../types/annotations';

export function useAnnotations(documentId: number) {
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectedTool, setSelectedTool] = useState<'highlight' | 'note' | 'append' | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Load annotations from localStorage on mount
  useEffect(() => {
    loadAnnotations();
  }, [documentId]);

  const loadAnnotations = useCallback(() => {
    setIsLoading(true);
    try {
      const stored = localStorage.getItem(`annotations_${documentId}`);
      if (stored) {
        setAnnotations(JSON.parse(stored));
      }
    } catch (error) {
      console.error('Failed to load annotations:', error);
    } finally {
      setIsLoading(false);
    }
  }, [documentId]);

  const addAnnotation = useCallback((annotation: Omit<Annotation, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newAnnotation: Annotation = {
      ...annotation,
      id: `ann_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setAnnotations(prev => {
      const updated = [...prev, newAnnotation];
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(updated));
      return updated;
    });

    return newAnnotation;
  }, [documentId]);

  const updateAnnotation = useCallback((id: string, updates: Partial<Annotation>) => {
    setAnnotations(prev => {
      const updated = prev.map(ann =>
        ann.id === id
          ? { ...ann, ...updates, updatedAt: new Date().toISOString() }
          : ann
      );
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(updated));
      return updated;
    });
  }, [documentId]);

  const deleteAnnotation = useCallback((id: string) => {
    setAnnotations(prev => {
      const updated = prev.filter(ann => ann.id !== id);
      localStorage.setItem(`annotations_${documentId}`, JSON.stringify(updated));
      return updated;
    });
  }, [documentId]);

  return {
    annotations,
    selectedTool,
    setSelectedTool,
    isLoading,
    loadAnnotations,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
  };
}
