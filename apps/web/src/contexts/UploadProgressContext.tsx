import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { useUploadProgress } from "../features/library/hooks/useUploadProgress";
import type { UploadItem } from "../features/library/types/upload";

interface UploadProgressContextType {
  uploads: UploadItem[];
  addUpload: (upload: UploadItem) => void;
  removeUpload: (id: number) => void;
}

const UploadProgressContext = createContext<UploadProgressContextType | undefined>(
  undefined
);

export function UploadProgressProvider({ children }: { children: ReactNode }) {
  const { uploads, addUpload, removeUpload } = useUploadProgress();

  return (
    <UploadProgressContext.Provider value={{ uploads, addUpload, removeUpload }}>
      {children}
    </UploadProgressContext.Provider>
  );
}

export function useUploadProgressContext() {
  const context = useContext(UploadProgressContext);
  if (!context) {
    throw new Error(
      "useUploadProgressContext must be used within UploadProgressProvider"
    );
  }
  return context;
}
