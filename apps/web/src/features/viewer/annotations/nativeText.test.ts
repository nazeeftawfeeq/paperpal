import { describe, expect, it } from "vitest";
import {
  buildNativeTextPreview,
  formatNativeTextTruncationNotice,
  NATIVE_TEXT_PREVIEW_CAP,
} from "./nativeText";

describe("NativeTextSheet text preview helpers", () => {
  it("returns short selections unchanged without truncation", () => {
    const sample = "AlphaFold predicts 3D protein structures with atomic accuracy.";
    const preview = buildNativeTextPreview(sample);
    expect(preview).toEqual({
      displayText: sample,
      fullText: sample,
      truncated: false,
      omittedChars: 0,
    });
  });

  it("does not truncate text exactly at the character cap", () => {
    const exact = "a".repeat(NATIVE_TEXT_PREVIEW_CAP);
    const preview = buildNativeTextPreview(exact);
    expect(preview.truncated).toBe(false);
    expect(preview.omittedChars).toBe(0);
    expect(preview.displayText.length).toBe(NATIVE_TEXT_PREVIEW_CAP);
    expect(preview.fullText.length).toBe(NATIVE_TEXT_PREVIEW_CAP);
  });

  it("truncates massive multi-page selections for DOM preview while keeping fullText intact", () => {
    const huge = "x".repeat(NATIVE_TEXT_PREVIEW_CAP + 1234);
    const preview = buildNativeTextPreview(huge);
    expect(preview.truncated).toBe(true);
    expect(preview.displayText.length).toBe(NATIVE_TEXT_PREVIEW_CAP);
    expect(preview.fullText.length).toBe(NATIVE_TEXT_PREVIEW_CAP + 1234);
    expect(preview.omittedChars).toBe(1234);
  });

  it("avoids splitting a UTF-16 surrogate pair at the truncation boundary", () => {
    const text = "abcd😀efgh";
    // Indices: a(0) b(1) c(2) d(3) high(4) low(5) e(6) ...
    const preview = buildNativeTextPreview(text, 5);
    expect(preview.truncated).toBe(true);
    expect(preview.displayText).toBe("abcd");
    expect(preview.fullText).toBe(text);
    expect(preview.omittedChars).toBe(text.length - 4);
  });

  it("formats the truncation notice cleanly with thousands separators", () => {
    expect(formatNativeTextTruncationNotice()).toBe(
      "Showing the first 50,000 characters — use Copy for the full selection",
    );
  });
});
