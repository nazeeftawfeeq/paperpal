/**
 * Voice input inside the AI tab's composer (MediaRecorder → /voice-query/ → Whisper).
 * Shows a compact live recording indicator (pulsing dot + elapsed timer + cancel + stop)
 * while recording, discards cleanly on cancel or unmount, and reports errors via toast.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../../../components/ui/button";
import { Tip } from "../../../../components/ui/tooltip";
import { voiceQuery } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import {
  MAX_VOICE_BYTES,
  MAX_VOICE_DURATION_SECONDS,
  computeRms,
  formatVoiceDuration,
  isSilentRecording,
} from "./voice";

interface VoiceButtonProps {
  documentId: number;
  currentPage: number;
  onTranscript: (text: string) => void;
  disabled?: boolean;
  /** Why voice is off right now (AI paused, today's voice questions used up): shown on click. */
  disabledReason?: string | null;
  /** Called after every transcription request (it counts against today's voice quota). */
  onUsed?: () => void;
}

type RecordingState = "idle" | "recording" | "processing";

const MAX_DURATION = MAX_VOICE_DURATION_SECONDS;

function pickAudioMime(): { mimeType?: string; filename: string } {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { filename: "recording.webm" };
  }
  const candidates: Array<{ mimeType: string; filename: string }> = [
    { mimeType: "audio/webm;codecs=opus", filename: "recording.webm" },
    { mimeType: "audio/webm", filename: "recording.webm" },
    { mimeType: "audio/mp4", filename: "recording.m4a" },
    { mimeType: "audio/ogg;codecs=opus", filename: "recording.ogg" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { filename: "recording.webm" };
}

export function VoiceButton({
  documentId,
  currentPage,
  onTranscript,
  disabled = false,
  disabledReason = null,
  onUsed,
}: VoiceButtonProps) {
  const [state, setState] = useState<RecordingState>("idle");
  const [duration, setDuration] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const meterBufRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const peakRmsRef = useRef(0);
  const sampleCountRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);

  const sampleLevel = useCallback(() => {
    const analyser = analyserRef.current;
    const buf = meterBufRef.current;
    if (!analyser || !buf) return;
    analyser.getFloatTimeDomainData(buf);
    const rms = computeRms(buf);
    if (rms > peakRmsRef.current) peakRmsRef.current = rms;
    sampleCountRef.current += 1;
  }, []);

  const stopMeter = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    analyserRef.current = null;
    meterBufRef.current = null;
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopTracks = useCallback(() => {
    stopMeter();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, [stopMeter]);

  const stopRecording = useCallback(
    (discard = false) => {
      cancelledRef.current = discard;
      if (!discard) sampleLevel();
      stopTimer();
      stopMeter();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      } else {
        stopTracks();
        if (mountedRef.current) setState("idle");
      }
    },
    [sampleLevel, stopMeter, stopTimer, stopTracks],
  );

  // Release microphone and timer if the panel unmounts mid-recording.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      stopTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
      stopTracks();
    };
  }, [stopTimer, stopTracks]);

  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error("Voice recording isn't supported in this browser.");
      return;
    }

    try {
      cancelledRef.current = false;
      chunksRef.current = [];
      peakRmsRef.current = 0;
      sampleCountRef.current = 0;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000,
        },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      // Optional RMS silence meter (skips uploading dead air to Groq Whisper).
      if (typeof AudioContext !== "undefined") {
        try {
          const ctx = new AudioContext();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          meterBufRef.current = new Float32Array(analyser.fftSize);
          meterTimerRef.current = window.setInterval(sampleLevel, 100);
        } catch {
          stopMeter();
        }
      }

      const { mimeType, filename } = pickAudioMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stopTimer();
        stopTracks();
        recorderRef.current = null;

        if (cancelledRef.current || !mountedRef.current || chunksRef.current.length === 0) {
          chunksRef.current = [];
          if (mountedRef.current) setState("idle");
          return;
        }

        const audioBlob = new Blob(chunksRef.current, { type: mimeType || recorder.mimeType || "audio/webm" });
        chunksRef.current = [];

        if (isSilentRecording(peakRmsRef.current, sampleCountRef.current)) {
          toast.info("No speech detected. Try speaking closer to the microphone.");
          if (mountedRef.current) setState("idle");
          return;
        }

        if (audioBlob.size > MAX_VOICE_BYTES) {
          toast.error("Audio clip is too large. Keep voice questions under 30 seconds.");
          if (mountedRef.current) setState("idle");
          return;
        }

        try {
          setState("processing");
          const result = await voiceQuery(audioBlob, documentId, currentPage, filename);
          if (!mountedRef.current) return;
          const text = result.transcript?.trim();
          if (text) {
            onTranscript(text);
          } else {
            toast.info("No speech detected. Try speaking closer to the microphone.");
          }
        } catch (err) {
          if (!mountedRef.current) return;
          const apiErr = err as { response?: { data?: { error?: string; detail?: string } } };
          toast.error(apiErr.response?.data?.error || apiErr.response?.data?.detail || "Transcription failed. Please try again.");
        } finally {
          if (mountedRef.current) setState("idle");
          onUsed?.();
        }
      };

      recorder.onerror = () => {
        stopTimer();
        stopTracks();
        recorderRef.current = null;
        if (mountedRef.current) {
          toast.error("Recording failed. Please check microphone permissions.");
          setState("idle");
        }
      };

      recorder.start(100);
      setDuration(0);
      setState("recording");

      let elapsed = 0;
      timerRef.current = window.setInterval(() => {
        elapsed += 1;
        if (mountedRef.current) setDuration(elapsed);
        if (elapsed >= MAX_DURATION) {
          stopRecording(false);
        }
      }, 1000);
    } catch (err) {
      stopTracks();
      const name = (err as Error)?.name;
      if (name === "NotAllowedError") {
        toast.error("Microphone access denied. Please allow microphone permissions.");
      } else if (name === "NotFoundError") {
        toast.error("No microphone found. Please connect a microphone.");
      } else {
        toast.error("Couldn't start recording. Please try again.");
      }
      if (mountedRef.current) setState("idle");
    }
  }, [documentId, currentPage, onTranscript, onUsed, sampleLevel, stopMeter, stopRecording, stopTimer, stopTracks]);

  if (state === "recording") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="voice-recording"
        className="tw:flex tw:items-center tw:gap-1 tw:rounded-full tw:bg-destructive/10 tw:py-0.5 tw:pr-1 tw:pl-2.5"
      >
        <span className="tw:size-2 tw:animate-pulse tw:rounded-full tw:bg-destructive" aria-hidden />
        <span className="tw:min-w-8 tw:text-xs tw:font-medium tw:tabular-nums tw:text-destructive">
          {formatVoiceDuration(duration)}
        </span>
        <Tip label="Cancel recording">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cancel recording"
            className="pp-compact-icon tw:size-6 tw:rounded-full tw:text-muted-foreground tw:hover:text-foreground"
            onClick={() => stopRecording(true)}
          >
            <X className="tw:size-3.5" />
          </Button>
        </Tip>
        <Tip label="Stop and transcribe">
          <Button
            type="button"
            variant="destructive"
            size="icon-sm"
            aria-label="Stop recording"
            className="pp-compact-icon tw:size-6 tw:rounded-full"
            onClick={() => stopRecording(false)}
          >
            <Square className="tw:size-2.5 tw:fill-current" />
          </Button>
        </Tip>
      </div>
    );
  }

  const isProcessing = state === "processing";
  const label = isProcessing ? "Transcribing…" : "Ask by voice";
  // Not `disabled`, so a click (and the tooltip) can still say why voice is off.
  const unavailable = Boolean(disabledReason);

  return (
    <Tip label={disabledReason || label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-disabled={unavailable || undefined}
        className={cn("tw:rounded-full tw:text-muted-foreground", unavailable && "tw:opacity-50")}
        onClick={() => {
          if (disabledReason) toast.info(disabledReason);
          else void startRecording();
        }}
        disabled={disabled || isProcessing}
      >
        {isProcessing ? <Loader2 className="tw:animate-spin" /> : <Mic />}
      </Button>
    </Tip>
  );
}
