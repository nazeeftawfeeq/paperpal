export interface Annotation {
  id: string;
  documentId: number;
  pageIndex: number;
  type: 'highlight' | 'note' | 'append';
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
  createdAt: string;
  updatedAt: string;
}

export interface SelectionData {
  text: string;
  pageIndex: number;
  rects: DOMRect[];
  boundingRect: DOMRect;
}