import { useEffect } from "react";

export const APP_TITLE = "PaperPal — A quieter place to read research";
const APP_NAME = "PaperPal";

/** Build a clean tab title like `"AlphaFold · PaperPal"`, falling back to the app title. */
export function formatPageTitle(part?: string | null): string {
  const trimmed = (part ?? "").trim();
  if (!trimmed) return APP_TITLE;
  return `${trimmed} · ${APP_NAME}`;
}

/** Update `document.title` for the current route and restore the default title on unmount. */
export function usePageTitle(part?: string | null): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = formatPageTitle(part);
    return () => {
      document.title = APP_TITLE;
    };
  }, [part]);
}
