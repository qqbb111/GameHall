import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ROOM_VOICE_DURATION_HEADER, ROOM_VOICE_MAX_BYTES, ROOM_VOICE_MAX_DURATION_MS, roomVoicePath } from '@gamehall/protocol';
import { secureUuid } from './secure-id';

type VoiceDraft = { id: string; blob: Blob; durationMs: number };
type CaptureState =
  | { phase: 'idle' | 'requesting' | 'stopping' }
  | { phase: 'recording'; startedAt: number }
  | { phase: 'error'; message: string }
  | { phase: 'draft'; draft: VoiceDraft; sending: boolean; message?: string };
type CaptureRequest = {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: number;
  durationMs?: number;
};

const voiceFormats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
const voiceContainers = new Set(voiceFormats.map(type => type.split(';')[0]!));
const idle: CaptureState = { phase: 'idle' };

function releaseCapture(request: CaptureRequest) {
  window.clearTimeout(request.timer);
  if (request.recorder) {
    request.recorder.ondataavailable = null;
    request.recorder.onerror = null;
    request.recorder.onstop = null;
    if (request.recorder.state !== 'inactive') request.recorder.stop();
  }
  request.stream?.getTracks().forEach(track => track.stop());
}

function captureError(cause: unknown) {
  const name = cause instanceof DOMException ? cause.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '麦克风权限未开启，请在浏览器中允许后重试。';
  if (name === 'NotFoundError') return '找不到麦克风，请连接麦克风后重试。';
  if (name === 'NotReadableError') return '无法打开麦克风，请检查是否被其他应用占用。';
  return '录音失败，请重试。';
}

function uploadError(status: number) {
  if (status === 401 || status === 403 || status === 404) return '房间会话已失效，请重新连接后重试。';
  if (status === 413) return '录音超过 1 MiB，请重录。';
  if (status === 429) return '发送太频繁，请稍后重试。';
  if (status === 400 || status === 409 || status === 415) return '这段录音无法发送，请重录。';
  return '语音发送失败，请重试。';
}

function proofHeader(proof: string) {
  return { 'x-gamehall-socket-proof': proof };
}

export function useRoomVoiceRecorder(scope: string, roomId: string | undefined, proof: string | undefined, available: boolean) {
  const [capture, setCapture] = useState<CaptureState>(idle);
  const [lastScope, setLastScope] = useState(scope);
  const [wasAvailable, setWasAvailable] = useState(available);
  const request = useRef<CaptureRequest | null>(null);
  const upload = useRef<AbortController | null>(null);
  if (lastScope !== scope) {
    setLastScope(scope);
    setCapture(idle);
  }
  if (wasAvailable !== available) {
    setWasAvailable(available);
    if (!available && lastScope === scope) {
      setCapture(capture.phase === 'draft' ? { ...capture, sending: false } : idle);
    }
  }

  const discard = useCallback(() => {
    const active = request.current;
    request.current = null;
    if (active) releaseCapture(active);
    upload.current?.abort();
    upload.current = null;
  }, []);
  useLayoutEffect(() => discard, [scope, available, discard]);
  useEffect(() => {
    function releaseMicrophone() {
      if (!request.current) return;
      discard();
      setCapture({ phase: 'error', message: '离开页面后录音已停止，可重新录制。' });
    }
    function onVisibility() { if (document.hidden) releaseMicrophone(); }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', releaseMicrophone);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', releaseMicrophone);
    };
  }, [discard]);

  function cancel() {
    discard();
    setCapture(idle);
  }

  function finish(active: CaptureRequest, startedAt: number) {
    const recorder = active.recorder;
    if (request.current !== active || !recorder || recorder.state === 'inactive') return;
    active.durationMs = Math.min(ROOM_VOICE_MAX_DURATION_MS, Math.max(1, Math.round(performance.now() - startedAt)));
    window.clearTimeout(active.timer);
    setCapture({ phase: 'stopping' });
    recorder.stop();
    active.stream?.getTracks().forEach(track => track.stop());
    delete active.stream;
  }

  async function start() {
    if (!available || request.current || upload.current) return;
    if (!window.isSecureContext) {
      setCapture({ phase: 'error', message: '录音需要 HTTPS 或 localhost，请使用安全链接打开房间。' });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      setCapture({ phase: 'error', message: '当前浏览器不支持录音。' });
      return;
    }

    const format = voiceFormats.find(type => MediaRecorder.isTypeSupported(type));
    if (!format) { setCapture({ phase: 'error', message: '当前浏览器不支持可发送的录音格式。' }); return; }
    const active: CaptureRequest = {};
    request.current = active;
    setCapture({ phase: 'requesting' });
    try {
      active.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request.current !== active) { releaseCapture(active); return; }
      const recorder = active.recorder = new MediaRecorder(active.stream, { mimeType: format, audioBitsPerSecond: 64_000 });
      const startedAt = performance.now();
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        if (request.current !== active) return;
        discard();
        setCapture({ phase: 'error', message: '录音中断，请重试。' });
      };
      recorder.onstop = () => {
        if (request.current !== active) return;
        const type = (chunks[0]?.type || recorder.mimeType || format).split(';')[0]!.toLowerCase();
        const blob = new Blob(chunks, { type });
        const durationMs = active.durationMs ?? Math.min(ROOM_VOICE_MAX_DURATION_MS, Math.max(1, Math.round(performance.now() - startedAt)));
        discard();
        if (!blob.size || !voiceContainers.has(type)) {
          setCapture({ phase: 'error', message: '没有录到可播放的声音，请重试。' });
          return;
        }
        if (blob.size > ROOM_VOICE_MAX_BYTES) { setCapture({ phase: 'error', message: '录音超过 1 MiB，请重录。' }); return; }
        try { setCapture({ phase: 'draft', sending: false, draft: { id: secureUuid(), blob, durationMs } }); }
        catch { setCapture({ phase: 'error', message: '无法生成语音消息编号，请重试。' }); }
      };
      recorder.start();
      active.timer = window.setTimeout(() => finish(active, startedAt), ROOM_VOICE_MAX_DURATION_MS);
      setCapture({ phase: 'recording', startedAt });
    } catch (cause) {
      if (request.current !== active) return;
      discard();
      setCapture({ phase: 'error', message: captureError(cause) });
    }
  }

  function stop() {
    if (capture.phase === 'recording' && request.current) finish(request.current, capture.startedAt);
  }

  async function send() {
    if (!available || !roomId || !proof || capture.phase !== 'draft' || upload.current) return;
    const draft = capture.draft;
    const controller = new AbortController();
    upload.current = controller;
    setCapture({ phase: 'draft', draft, sending: true });
    let message: string | undefined;
    try {
      const response = await fetch(roomVoicePath(roomId, draft.id), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { ...proofHeader(proof), 'Content-Type': draft.blob.type, [ROOM_VOICE_DURATION_HEADER]: String(draft.durationMs) },
        body: draft.blob,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) message = uploadError(response.status);
    } catch {
      message = '语音发送失败，请重试。';
    }
    if (upload.current !== controller) return;
    upload.current = null;
    setCapture(message ? { phase: 'draft', draft, sending: false, message } : idle);
  }

  return { capture, start, stop, cancel, send };
}

type PlaybackStatus = 'loading' | 'playing' | 'error';
type Playback = { key: string; status: PlaybackStatus };
type PlaybackJob = { key: string; controller: AbortController; audio?: HTMLAudioElement; url?: string };

export function useRoomVoicePlayback(scope: string, roomId: string | undefined, proof: string | undefined, available: boolean) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [lastScope, setLastScope] = useState(scope);
  const [wasAvailable, setWasAvailable] = useState(available);
  const current = useRef<PlaybackJob | null>(null);
  if (lastScope !== scope) { setLastScope(scope); setPlayback(null); }
  if (wasAvailable !== available) { setWasAvailable(available); if (!available) setPlayback(null); }

  const dispose = useCallback(() => {
    const job = current.current;
    current.current = null;
    if (!job) return;
    job.controller.abort();
    if (job.audio) {
      job.audio.onended = null;
      job.audio.onerror = null;
      job.audio.pause();
      job.audio.removeAttribute('src');
    }
    if (job.url) URL.revokeObjectURL(job.url);
  }, []);
  useLayoutEffect(() => dispose, [scope, available, dispose]);

  function stop(key?: string) {
    if (key && current.current?.key !== key && playback?.key !== key) return;
    dispose();
    setPlayback(null);
  }

  async function toggle(key: string, draft?: Blob) {
    if (!available || !roomId || !proof) return;
    if (playback?.key === key && playback.status !== 'error') { stop(key); return; }
    const cached = current.current?.key === key ? current.current.audio : undefined;
    let job: PlaybackJob;
    if (cached && current.current) job = current.current;
    else {
      dispose();
      job = { key, controller: new AbortController() };
      current.current = job;
    }
    setPlayback({ key, status: 'loading' });
    try {
      if (!job.audio) {
        let blob = draft;
        if (!blob) {
          const response = await fetch(roomVoicePath(roomId, key), {
            credentials: 'same-origin',
            headers: proofHeader(proof),
            signal: AbortSignal.any([job.controller.signal, AbortSignal.timeout(12_000)]),
          });
          if (!response.ok) throw new Error('VOICE_UNAVAILABLE');
          blob = await response.blob();
        }
        if (current.current !== job) return;
        const audio = job.audio = new Audio(job.url = URL.createObjectURL(blob));
        audio.onended = () => { if (current.current === job) stop(); };
        audio.onerror = () => {
          if (current.current !== job) return;
          dispose();
          setPlayback({ key, status: 'error' });
        };
      }
      await job.audio.play();
      if (current.current === job) setPlayback({ key, status: 'playing' });
    } catch (error) {
      if (current.current !== job) return;
      // A browser may require a fresh user gesture after the first network fetch.
      // Keep that fetched source available for the retry in the click handler.
      if (!(error instanceof DOMException && error.name === 'NotAllowedError')) dispose();
      setPlayback({ key, status: 'error' });
    }
  }

  return { playback, toggle, stop };
}
