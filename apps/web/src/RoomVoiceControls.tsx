import { LoaderCircle, Mic, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ROOM_VOICE_MAX_DURATION_MS } from '@gamehall/protocol';
import type { useRoomVoicePlayback, useRoomVoiceRecorder } from './room-voice';

type Player = ReturnType<typeof useRoomVoicePlayback>;
type Recorder = ReturnType<typeof useRoomVoiceRecorder>;

function voiceTime(ms: number) {
  const seconds = Math.min(60, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function RecordingTime({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - startedAt) / 1000) * 1000), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return <span aria-hidden="true" className="voice-time">{voiceTime(elapsed)} / {voiceTime(ROOM_VOICE_MAX_DURATION_MS)}</span>;
}

function playbackIcon(status: Player['playback']) {
  if (status?.status === 'playing') return <Square size={16} aria-hidden="true" />;
  if (status?.status === 'loading') return <LoaderCircle className="spin" size={16} aria-hidden="true" />;
  if (status?.status === 'error') return <RotateCcw size={16} aria-hidden="true" />;
  return <Play size={16} aria-hidden="true" />;
}

function playbackLabel(status: Player['playback'], draft: boolean) {
  if (status?.status === 'playing') return '停止播放';
  if (status?.status === 'loading') return '取消加载语音';
  if (status?.status === 'error') return '重试播放语音';
  return draft ? '试听录音' : '播放语音';
}

export function VoiceMessageButton({ messageId, durationMs, player, disabled }: {
  messageId: string;
  durationMs: number;
  player: Player;
  disabled: boolean;
}) {
  const status = player.playback?.key === messageId ? player.playback : null;
  const label = playbackLabel(status, false);
  return <div className="room-voice-message-row">
    <button type="button" className="ui-button room-voice-message" aria-label={`${label}，${voiceTime(durationMs)}`}
      title={label} disabled={disabled} data-playback={status?.status} onClick={() => void player.toggle(messageId)}>
      {playbackIcon(status)} <span className="voice-time">{voiceTime(durationMs)}</span>
    </button>
    {status?.status === 'error' && <span role="status">播放失败，可重试</span>}
  </div>;
}

export function RoomVoiceComposer({ recorder, player, disabled }: { recorder: Recorder; player: Player; disabled: boolean }) {
  const { capture } = recorder;
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const opened = capture.phase !== 'idle';
  const draft = capture.phase === 'draft' ? capture.draft : null;
  const sending = capture.phase === 'draft' && capture.sending;
  const draftPlayback = draft && player.playback?.key === draft.id ? player.playback : null;
  useLayoutEffect(() => {
    if (opened && document.activeElement === trigger.current) primary.current?.focus({ preventScroll: true });
  }, [opened]);

  function cancel() {
    if (sending) return;
    if (draft) player.stop(draft.id);
    recorder.cancel();
    trigger.current?.focus({ preventScroll: true });
  }

  function primaryAction() {
    if (sending) return;
    if (draft) { void player.toggle(draft.id, draft.blob); return; }
    if (capture.phase === 'recording') recorder.stop();
    if (capture.phase === 'error') void recorder.start();
  }

  function recordAgain() {
    player.stop();
    void recorder.start();
    primary.current?.focus({ preventScroll: true });
  }

  function sendDraft() {
    if (draft) player.stop(draft.id);
    void recorder.send();
    // The draft popover closes only after the server responds. Focus the
    // recorder entry now so it remains the focus target after success.
    trigger.current?.focus({ preventScroll: true });
  }

  const label = opened ? '关闭语音录制' : '录制语音';
  const primaryLabel = draft ? playbackLabel(draftPlayback, true)
    : capture.phase === 'recording' ? '停止录音'
      : capture.phase === 'error' ? '重新录音'
        : capture.phase === 'requesting' ? '等待授权' : '正在处理';
  const message = capture.phase === 'requesting' ? '正在等待麦克风权限…'
    : capture.phase === 'error' ? capture.message
      : capture.phase === 'recording' ? '正在录音'
        : capture.phase === 'stopping' ? '正在生成录音…'
          : capture.phase === 'draft' ? sending ? '正在发送语音…' : capture.message ??
            (draftPlayback?.status === 'error' ? '试听失败，请重试。' : '录音已就绪，可先试听。') : '';

  return <div className="room-voice-composer" onKeyDown={event => {
    if (opened && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  }}>
    <button type="button" ref={trigger} className="ui-button is-quiet voice-trigger" aria-label={label} title={label}
      aria-controls={opened ? panelId : undefined} aria-expanded={opened} aria-disabled={sending || undefined}
      disabled={disabled} onClick={() => opened ? cancel() : recordAgain()}><Mic size={18} aria-hidden="true" /></button>
    {opened && <div className="room-voice-popover" id={panelId} role="group" aria-label="语音录制">
      <div className="voice-panel-status">
        <span role="status">{message}</span>
        {capture.phase === 'recording' && <RecordingTime startedAt={capture.startedAt} />}
        {draft && <span className="voice-time">{voiceTime(draft.durationMs)}</span>}
      </div>
      <div className="voice-panel-actions">
        <button type="button" className="ui-button" ref={primary} aria-label={primaryLabel} title={primaryLabel}
          aria-disabled={sending || capture.phase === 'requesting' || capture.phase === 'stopping' || undefined}
          onClick={primaryAction}>
          {draft ? <>{playbackIcon(draftPlayback)}<span>{draftPlayback?.status === 'playing' ? '停止' : draftPlayback?.status === 'error' ? '重试' : '试听'}</span></> : primaryLabel}
        </button>
        <button type="button" className="ui-button" disabled={!draft || sending || disabled} onClick={recordAgain}>重录</button>
        <button type="button" className="ui-button" disabled={sending} onClick={cancel}>取消</button>
        <button type="button" className="ui-button is-primary" disabled={!draft || sending || disabled} onClick={sendDraft}>
          {sending ? '发送中…' : capture.phase === 'draft' && capture.message ? '重试发送' : '发送语音'}
        </button>
      </div>
    </div>}
  </div>;
}
