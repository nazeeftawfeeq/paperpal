/** Record a spoken question (MediaRecorder → /voice-query/ → Whisper) and hand back the text. */
import { useState, useRef, useCallback } from 'react';
import { Mic, MicOff, Loader2 } from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { Tip } from '../../../../components/ui/tooltip';
import { cn } from '../../../../lib/utils';
import { voiceQuery } from '../../../../lib/api';

interface VoiceButtonProps {
  documentId: number;
  currentPage: number;
  onTranscript: (text: string) => void;
  disabled?: boolean;
}

type RecordingState = 'idle' | 'recording' | 'processing';

export function VoiceButton({
  documentId,
  currentPage,
  onTranscript,
  disabled = false,
}: VoiceButtonProps) {
  const [state, setState] = useState<RecordingState>('idle');
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Max recording duration (60 seconds)
  const MAX_DURATION = 60;

  const startTimer = useCallback(() => {
    setDuration(0);
    timerRef.current = window.setInterval(() => {
      setDuration((prev) => {
        if (prev >= MAX_DURATION - 1) {
          // Auto-stop at max duration
          stopRecording();
          return prev;
        }
        return prev + 1;
      });
    }, 1000);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async () => {
    try {
      setError(null);
      chunksRef.current = [];

      // Request microphone permission
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000,
        }
      });
      streamRef.current = stream;

      // Create MediaRecorder with webm format (widely supported)
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        stopTimer();
        
        // Stop all tracks
        streamRef.current?.getTracks().forEach(track => track.stop());
        
        if (chunksRef.current.length === 0) {
          setState('idle');
          return;
        }

        // Combine chunks and send to backend
        const audioBlob = new Blob(chunksRef.current, { type: mimeType });
        
        try {
          setState('processing');
          const result = await voiceQuery(audioBlob, documentId, currentPage);
          
          if (result.transcript) {
            onTranscript(result.transcript);
          }
        } catch (err) {
          console.error('Voice transcription failed:', err);
          const error = err as { response?: { data?: { error?: string } } };
          setError(error.response?.data?.error || 'Transcription failed. Please try again.');
        } finally {
          setState('idle');
        }
      };

      recorder.onerror = (e) => {
        console.error('MediaRecorder error:', e);
        setError('Recording failed. Please check microphone permissions.');
        stopTimer();
        setState('idle');
      };

      // Start recording
      recorder.start(100); // Collect data every 100ms
      setState('recording');
      startTimer();

    } catch (err) {
      console.error('Failed to start recording:', err);
      if ((err as Error).name === 'NotAllowedError') {
        setError('Microphone access denied. Please allow microphone permissions.');
      } else if ((err as Error).name === 'NotFoundError') {
        setError('No microphone found. Please connect a microphone.');
      } else {
        setError('Failed to start recording. Please try again.');
      }
      setState('idle');
    }
  }, [documentId, currentPage, onTranscript, startTimer, stopTimer]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    stopTimer();
  }, [stopTimer]);

  const toggleRecording = useCallback(() => {
    if (state === 'idle') {
      startRecording();
    } else if (state === 'recording') {
      stopRecording();
    }
    // Do nothing if processing
  }, [state, startRecording, stopRecording]);

  // Format duration as MM:SS
  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const isRecording = state === 'recording';
  const isProcessing = state === 'processing';

  const label = isRecording ? 'Stop recording' : isProcessing ? 'Transcribing…' : 'Ask by voice';
  return (
    <div className="tw:flex tw:items-center tw:gap-1.5">
      {isRecording && (
        <span className="tw:min-w-9 tw:text-xs tw:font-medium tw:tabular-nums tw:text-destructive">{formatDuration(duration)}</span>
      )}
      {error && (
        <span className="tw:max-w-36 tw:truncate tw:text-xs tw:text-destructive" title={error}>
          {error}
        </span>
      )}
      <Tip label={label}>
        <Button
          type="button"
          variant={isRecording ? 'destructive' : 'ghost'}
          size="icon-sm"
          aria-label={label}
          className={cn('tw:rounded-full tw:text-muted-foreground', isRecording && 'tw:animate-pulse tw:text-white')}
          onClick={toggleRecording}
          disabled={disabled || isProcessing}
        >
          {isProcessing ? <Loader2 className="tw:animate-spin" /> : isRecording ? <MicOff /> : <Mic />}
        </Button>
      </Tip>
    </div>
  );
}
