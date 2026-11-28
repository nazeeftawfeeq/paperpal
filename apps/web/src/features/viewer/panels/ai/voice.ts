/** Pure helpers and limits for voice recording in the AI panel. */

export const MAX_VOICE_DURATION_SECONDS = 30;
export const MAX_VOICE_BYTES = 1024 * 1024; // matches backend MAX_VOICE_MB=1
// Minimum peak frame RMS to treat a recording as containing speech (~-46 dBFS).
export const SILENCE_RMS_THRESHOLD = 0.005;

export function formatVoiceDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function computeRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * True only when microphone levels were actually sampled during recording and
 * every sampled frame stayed below the speech threshold. When no samples were
 * captured (e.g. AudioContext unavailable), returns false so the server decides.
 */
export function isSilentRecording(peakRms: number, sampleCount: number): boolean {
  return sampleCount > 0 && peakRms < SILENCE_RMS_THRESHOLD;
}
