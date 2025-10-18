export type AnnotationType = 'highlight' | 'note' | 'append' | 'draw';
export type ToolType = 'highlight' | 'note' | 'append' | 'draw' | 'eraser' | null;
export type { Annotation } from '../../../lib/api';

export interface SelectionData {
  text: string;
  pageIndex: number;
  rects: DOMRect[];
  boundingRect: DOMRect;
}