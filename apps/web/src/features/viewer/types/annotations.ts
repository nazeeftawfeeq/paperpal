export type AnnotationType = 'highlight' | 'note' | 'append' | 'draw';
export type ToolType = 'highlight' | 'note' | 'append' | 'draw' | 'eraser' | null;

export interface Annotation {
  id: string;
  documentId: number;
  pageIndex: number;
  type: AnnotationType;
  text: string;
  note?: string;
  position: {
    x: number;
    y: number;
    width: number;
    height: number;
    pageWidth: number;
    pageHeight: number;
  };
  color?: string;
  drawingPath?: { x: number; y: number }[]; // For draw annotations
  createdAt: string;
  updatedAt: string;
}

export interface SelectionData {
  text: string;
  pageIndex: number;
  rects: DOMRect[];
  boundingRect: DOMRect;
}