import { describe, expect, it } from "vitest";

import {
  MAX_VOICE_BYTES,
  MAX_VOICE_DURATION_SECONDS,
  SILENCE_RMS_THRESHOLD,
  computeRms,
  formatVoiceDuration,
  isSilentRecording,
} from "./voice";

describe("voice helpers", () => {
  it("caps recording duration at 30 seconds and uploads at 1 MB", () => {
    expect(MAX_VOICE_DURATION_SECONDS).toBe(30);
    expect(MAX_VOICE_BYTES).toBe(1024 * 1024);
  });

  it("formats elapsed recording seconds as m:ss", () => {
    expect(formatVoiceDuration(0)).toBe("0:00");
    expect(formatVoiceDuration(7)).toBe("0:07");
    expect(formatVoiceDuration(30)).toBe("0:30");
    expect(formatVoiceDuration(65)).toBe("1:05");
  });

  it("computes RMS accurately for empty, silent, and speech-like buffers", () => {
    expect(computeRms(new Float32Array(0))).toBe(0);
    expect(computeRms(new Float32Array([0, 0, 0, 0]))).toBe(0);
    expect(computeRms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5, 6);
  });

  it("detects silent recordings only when samples were actually captured", () => {
    expect(isSilentRecording(0, 0)).toBe(false);
    expect(isSilentRecording(0, 5)).toBe(true);
    expect(isSilentRecording(SILENCE_RMS_THRESHOLD * 0.5, 10)).toBe(true);
    expect(isSilentRecording(SILENCE_RMS_THRESHOLD, 10)).toBe(false);
    expect(isSilentRecording(0.08, 10)).toBe(false);
  });
});
