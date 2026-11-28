import { createContext, useContext } from "react";
import type { UploadItem } from "../features/library/types/upload";

export interface UploadProgressContextType {
  uploads: UploadItem[];
  addUpload: (upload: UploadItem) => void;
  removeUpload: (id: number) => void;
}

export const UploadProgressContext = createContext<
  UploadProgressContextType | undefined
>(undefined);

export function useUploadProgressContext() {
  const context = useContext(UploadProgressContext);
  if (!context) {
    throw new Error(
      "useUploadProgressContext must be used within UploadProgressProvider"
    );
  }
  return context;
}
