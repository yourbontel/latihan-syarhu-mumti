import React, { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, Mic, RotateCcw, Square, Volume2 } from 'lucide-react';
import { getAudioAnswerUrl, isAudioAnswerRef } from './quiz';
import { uploadAudioAnswer } from './storage';

const MAX_RECORD_SECONDS = 90;

function pickSupportedAudioMime() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (typeof window.MediaRecorder.isTypeSupported === 'function' && window.MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore unsupported check
    }
  }
  return '';
}

function formatTimer(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export default function AudioResponseRecorder({ questionId, value, submitted, onChange }) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');
  const [localUrl, setLocalUrl] = useState('');

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const startedAtRef = useRef(0);
  const localUrlRef = useRef('');
  const mountedRef = useRef(true);
  const questionIdRef = useRef(questionId);
  const sessionIdRef = useRef(0);

  const stopTracks = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.ondataavailable = null;
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      stopTracks();
      if (localUrlRef.current) {
        URL.revokeObjectURL(localUrlRef.current);
        localUrlRef.current = '';
      }
    };
  }, []);

  useEffect(() => {
    // Reset local recording state when switching questions
    questionIdRef.current = questionId;
    sessionIdRef.current += 1;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    stopTracks();
    if (localUrlRef.current) {
      URL.revokeObjectURL(localUrlRef.current);
      localUrlRef.current = '';
    }
    setLocalUrl('');
    setRecording(false);
    setUploading(false);
    setElapsedSec(0);
    setError('');
  }, [questionId]);

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopTracks();
        setRecording(false);
      }
    }
  };

  const startRecording = async () => {
    if (submitted || recording || uploading) return;
    setError('');
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof window === 'undefined' ||
      typeof window.MediaRecorder === 'undefined'
    ) {
      setError('Browser ini belum mendukung perekaman suara langsung. Gunakan Chrome, Edge, atau Safari versi terbaru.');
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setError('Izin mikrofon ditolak. Aktifkan izin mikrofon pada browser lalu coba rekam lagi.');
      } else if (err?.name === 'NotFoundError') {
        setError('Mikrofon tidak ditemukan pada perangkat ini.');
      } else {
        setError('Gagal mengakses mikrofon. Pastikan mikrofon terhubung dan tidak dipakai aplikasi lain.');
      }
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    const preferredMime = pickSupportedAudioMime();
    const options = { audioBitsPerSecond: 24000 };
    if (preferredMime) options.mimeType = preferredMime;

    let recorder;
    try {
      recorder = new window.MediaRecorder(stream, options);
    } catch {
      try {
        recorder = new window.MediaRecorder(stream);
      } catch {
        stopTracks();
        setError('Perangkat tidak mendukung format perekaman audio.');
        return;
      }
    }

    mediaRecorderRef.current = recorder;
    startedAtRef.current = Date.now();
    const targetQuestionId = questionId;
    const activeSessionId = sessionIdRef.current;
    setElapsedSec(0);
    setRecording(true);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onstop = async () => {
      const durationMs = Math.max(0, Date.now() - startedAtRef.current);
      stopTracks();
      const isStale = () =>
        !mountedRef.current || questionIdRef.current !== targetQuestionId || sessionIdRef.current !== activeSessionId;
      if (isStale()) return;
      setRecording(false);

      const finalMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const blob = new Blob(chunksRef.current, { type: finalMime });
      chunksRef.current = [];

      if (!blob.size) {
        setError('Rekaman suara kosong. Silakan coba rekam ulang.');
        return;
      }

      if (localUrlRef.current) {
        URL.revokeObjectURL(localUrlRef.current);
      }
      const previewUrl = URL.createObjectURL(blob);
      localUrlRef.current = previewUrl;
      setLocalUrl(previewUrl);

      setUploading(true);
      try {
        const saved = await uploadAudioAnswer(blob, targetQuestionId, durationMs);
        if (isStale()) return;
        onChange(saved.ref);
      } catch (uploadErr) {
        if (isStale()) return;
        setError(uploadErr?.message || 'Gagal mengunggah rekaman suara.');
      } finally {
        if (!isStale()) setUploading(false);
      }
    };

    recorder.start(250);
    timerRef.current = setInterval(() => {
      const sec = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsedSec(sec);
      if (sec >= MAX_RECORD_SECONDS) {
        stopRecording();
      }
    }, 250);
  };

  const hasSavedAudio = isAudioAnswerRef(value);
  const playbackSrc = localUrl || (hasSavedAudio ? getAudioAnswerUrl(value) : '');

  return (
    <div className={`audio-response-box ${submitted ? 'submitted' : ''}`}>
      <div className="audio-response-head">
        <span className="essay-label">
          <Mic size={13} aria-hidden="true" /> Jawaban Suara (Audio)
        </span>
        {recording ? (
          <span className="audio-rec-status is-live">
            <span className="audio-rec-dot" aria-hidden="true" /> Merekam {formatTimer(elapsedSec)} / {formatTimer(MAX_RECORD_SECONDS)}
          </span>
        ) : uploading ? (
          <span className="audio-rec-status">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> Mengunggah rekaman…
          </span>
        ) : hasSavedAudio ? (
          <span className="audio-rec-status is-saved">
            <Check size={13} aria-hidden="true" /> Rekaman siap
          </span>
        ) : (
          <span className="muted">Maks. {MAX_RECORD_SECONDS} detik</span>
        )}
      </div>

      {!submitted && (
        <div className="audio-response-controls">
          {!recording ? (
            <button
              type="button"
              className={hasSavedAudio ? 'secondary-button' : 'primary-button'}
              disabled={uploading}
              onClick={startRecording}
            >
              {hasSavedAudio ? (
                <>
                  <RotateCcw size={15} aria-hidden="true" /> Rekam ulang jawaban
                </>
              ) : (
                <>
                  <Mic size={15} aria-hidden="true" /> Mulai rekam jawaban
                </>
              )}
            </button>
          ) : (
            <button type="button" className="danger-button" onClick={stopRecording}>
              <Square size={14} aria-hidden="true" /> Selesai rekam ({formatTimer(elapsedSec)})
            </button>
          )}
        </div>
      )}

      {playbackSrc && !recording && (
        <div className="audio-response-preview">
          <span className="murajaah-label">
            <Volume2 size={13} aria-hidden="true" /> Putar rekaman jawabanmu
          </span>
          <audio key={playbackSrc} className="audio-player" controls preload="metadata" src={playbackSrc}>
            Browser kamu tidak mendukung pemutar audio.
          </audio>
        </div>
      )}

      {error && (
        <p className="audio-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
