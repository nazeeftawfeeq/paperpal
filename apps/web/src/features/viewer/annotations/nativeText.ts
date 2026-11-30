/**
 * Pure formatting and truncation helpers for NativeTextSheet (specs/touch-selection.md §3.3).
 */
export const NATIVE_TEXT_PREVIEW_CAP = 50_000;

export interface NativeTextPreview {
  /** Text rendered inside the DOM reading box (truncated at `maxChars` for huge selections). */
  displayText: string;
  /** Complete untruncated text used by Copy and Share actions. */
  fullText: string;
  /** True when `fullText` exceeded `maxChars`. */
  truncated: boolean;
  /** Number of characters omitted from `displayText`. */
  omittedChars: number;
}

/**
 * Cap huge multi-page selections before rendering into the DOM so the sheet stays snappy on
 * mobile devices while keeping the full text available for Copy and Share.
 */
export function buildNativeTextPreview(text: string, maxChars = NATIVE_TEXT_PREVIEW_CAP): NativeTextPreview {
  if (maxChars <= 0 || text.length <= maxChars) {
    return { displayText: text, fullText: text, truncated: false, omittedChars: 0 };
  }
  let end = maxChars;
  // Avoid splitting a UTF-16 surrogate pair at the slice boundary.
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  const displayText = text.slice(0, end);
  return {
    displayText,
    fullText: text,
    truncated: true,
    omittedChars: text.length - displayText.length,
  };
}

export function formatNativeTextTruncationNotice(cap = NATIVE_TEXT_PREVIEW_CAP): string {
  return `Showing the first ${cap.toLocaleString("en-US")} characters — use Copy for the full selection`;
}
