import type { ReactNode } from "react";
import { useUploadProgress } from "../features/library/hooks/useUploadProgress";
import { UploadProgressContext } from "./useUploadProgressContext";

export function UploadProgressProvider({ children }: { children: ReactNode }) {
  const { uploads, addUpload, removeUpload } = useUploadProgress();

  return (
    <UploadProgressContext.Provider value={{ uploads, addUpload, removeUpload }}>
      {children}
    </UploadProgressContext.Provider>
  );
}
