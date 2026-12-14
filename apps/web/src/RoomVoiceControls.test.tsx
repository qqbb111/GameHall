import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOM_VOICE_DURATION_HEADER, roomVoicePath } from '@gamehall/protocol';
import { RoomVoiceComposer, VoiceMessageButton } from './RoomVoiceControls';
import { RoomPage } from './RoomPage';
import { useRoomVoicePlayback, useRoomVoiceRecorder } from './room-voice';
import type { GameHallClient } from './gamehall-client';

const firstMessage = '9f415cb3-0eaf-4a17-9bf5-09fd24755355';
const secondMessage = '25998d51-35c8-4b8e-99b7-c3fe9ff329e4';
const proof = 'A'.repeat(43);
const tone = new Blob(['synthetic recorder data'], { type: 'audio/webm;codecs=opus' });
const stopTrack = vi.fn();
const fakeStream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
const getUserMedia = vi.fn<() => Promise<MediaStream>>();

class FakeRecorder {
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus';
  state: RecordingState = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    void Promise.resolve().then(() => {
      this.ondataavailable?.({ data: tone });
      this.onstop?.();
    });
  }
}

const play = vi.fn<() => Promise<void>>();
const pause = vi.fn();
const removeAttribute = vi.fn();
const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
const fetchMock = vi.fn<typeof fetch>();
const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');

class FakeAudio {
  play = play;
  pause = pause;
  removeAttribute = removeAttribute;
}

function Harness({ roomId = 'room', online = true }: { roomId?: string; online?: boolean }) {
  const recorder = useRoomVoiceRecorder(roomId, roomId, proof, online);
  const player = useRoomVoicePlayback(roomId, roomId, proof, online);
  return <>
    <RoomVoiceComposer recorder={recorder} player={player} disabled={!online} />
    <VoiceMessageButton messageId={firstMessage} durationMs={1200} player={player} disabled={!online} />
    <VoiceMessageButton messageId={secondMessage} durationMs={3400} player={player} disabled={!online} />
  </>;
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  getUserMedia.mockResolvedValue(fakeStream);
  play.mockResolvedValue(undefined);
  createObjectURL.mockReturnValue('blob:synthetic');
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createObjectURL;
    static override revokeObjectURL = revokeObjectURL;
  });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
  else Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('房间语音录制', () => {
  it('录音时保持聊天可见，切至窄屏并停止后关闭重开仍可使用语音草稿', async () => {
    const narrow = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', (query: string) => query === '(max-width: 959px)' ? narrow : new EventTarget());
    const ack = async () => ({ ok: true } as const);
    const client: GameHallClient = {
      loading: false, connection: 'online', session: { sessionId: 'session', socketProof: proof, reconnectableRoomCode: null },
      room: { roomId: 'room', code: 'ABC234', gameId: 'gomoku', status: 'waiting', version: 1,
        hostSeat: 0, mySeat: 0, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 0, members: [] },
      game: null, error: null, messages: [], messageToasts: [], pokerSnapshots: [], pokerCommand: ack, setBoardBot: ack, clearError() {}, reconnect() {},
      createRoom: ack, joinRoom: ack, setReady: ack, leaveRoom: ack, submitGameAction: ack,
      requestRematch: ack, startRoom: ack, reopenRoom: ack, returnToWaiting: ack, setRoomPractice: ack, sendMessage: ack,
    };
    render(<RoomPage client={client} />);
    const open = screen.getByRole('button', { name: '展开房间消息' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(open);
    const toggle = screen.getByRole('button', { name: '收起房间消息' });
    expect(toggle).toBe(open);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    const stop = await screen.findByRole('button', { name: '停止录音' });
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).toHaveAccessibleDescription('请先完成或取消录音');
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole('textbox', { name: '发一条消息' }), { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(stopTrack).not.toHaveBeenCalled();
    stop.focus();
    act(() => { narrow.matches = true; narrow.dispatchEvent(new Event('change')); });
    expect(toggle).toHaveAccessibleName('返回房间');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '停止录音' })).toBe(stop);
    expect(stop).toHaveFocus();
    expect(stopTrack).not.toHaveBeenCalled();
    fireEvent.click(stop);
    await screen.findByRole('button', { name: '试听录音' });
    expect(toggle).not.toHaveAttribute('aria-disabled');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: '试听录音' })).toBeEnabled();
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('主动授权、停止、试听，发送失败后按相同编号和内容重试', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    render(<Harness />);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    const stop = await screen.findByRole('button', { name: '停止录音' });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    fireEvent.click(stop);
    const preview = await screen.findByRole('button', { name: '试听录音' });
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(preview);
    await screen.findByRole('button', { name: '停止播放' });
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '发送语音' }));
    expect(await screen.findByText('语音发送失败，请重试。')).toBeInTheDocument();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
    fireEvent.click(screen.getByRole('button', { name: '重试发送' }));
    await screen.findByRole('button', { name: '录制语音' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [[firstPath, firstRequest], [retryPath, retryRequest]] = fetchMock.mock.calls as [Parameters<typeof fetch>, Parameters<typeof fetch>];
    expect(retryPath).toBe(firstPath);
    expect(retryRequest?.body).toBe(firstRequest?.body);
    expect(retryRequest?.headers).toEqual(firstRequest?.headers);
    expect(firstPath).toMatch(/^\/api\/rooms\/room\/voice-messages\/[\da-f-]{36}$/);
    expect(firstRequest).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm', 'x-gamehall-socket-proof': proof, [ROOM_VOICE_DURATION_HEADER]: expect.stringMatching(/^\d+$/) },
      body: expect.objectContaining({ size: tone.size, type: 'audio/webm' }),
    });
  });

  it('切房、取消和断线会丢弃迟到授权或停止现有轨道', async () => {
    let grant!: (stream: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
    const ui = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    expect(screen.getByText('正在等待麦克风权限…')).toBeInTheDocument();
    ui.rerender(<Harness roomId="second-room" />);
    await act(async () => grant(fakeStream));
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: '语音录制' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    const stop = await screen.findByRole('button', { name: '停止录音' });
    await act(async () => fireEvent.keyDown(stop, { key: 'Escape' }));
    expect(screen.getByRole('button', { name: '录制语音' })).toHaveFocus();
    expect(stopTrack).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: '发送语音' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    await screen.findByRole('button', { name: '停止录音' });
    ui.rerender(<Harness roomId="second-room" online={false} />);
    expect(screen.getByRole('button', { name: '录制语音' })).toBeDisabled();
    expect(stopTrack).toHaveBeenCalledTimes(3);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('60 秒自动停止且等待用户确认发送', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    render(<Harness />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '录制语音' })); });
    expect(screen.getByRole('button', { name: '停止录音' })).toBeEnabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByRole('button', { name: '试听录音' })).toBeEnabled();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('语音发送中只提交一次，切房终止请求且迟到回执不会覆盖新房录音', async () => {
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    const ui = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    fireEvent.click(await screen.findByRole('button', { name: '停止录音' }));
    const send = await screen.findByRole('button', { name: '发送语音' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(send).toBeDisabled();
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    ui.rerender(<Harness roomId="new-room" />);
    expect(signal?.aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    const stop = await screen.findByRole('button', { name: '停止录音' });
    await act(async () => respond(new Response(null, { status: 200 })));
    expect(stop).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('麦克风拒绝后可见错误且不重复索取授权，非安全上下文不会索取授权', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('test denied', 'NotAllowedError'));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    expect(await screen.findByText('麦克风权限未开启，请在浏览器中允许后重试。')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    vi.stubGlobal('isSecureContext', false);
    fireEvent.click(screen.getByRole('button', { name: '录制语音' }));
    expect(screen.getByText('录音需要 HTTPS 或 localhost，请使用安全链接打开房间。')).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('按需请求消息，播放失败能重试，同一时刻只播一条并在切房时释放', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('audio one')).mockResolvedValueOnce(new Response('audio two'));
    const ui = render(<Harness />);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '播放语音，0:02' }));
    const retry = await screen.findByRole('button', { name: '重试播放语音，0:02' });
    expect(screen.getByText('播放失败，可重试')).toBeVisible();
    fireEvent.click(retry);
    await screen.findByRole('button', { name: '停止播放，0:02' });
    expect(fetchMock).toHaveBeenNthCalledWith(2, roomVoicePath('room', firstMessage), expect.objectContaining({
      credentials: 'same-origin', headers: { 'x-gamehall-socket-proof': proof },
    }));
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '播放语音，0:04' }));
    await screen.findByRole('button', { name: '停止播放，0:04' });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(2);
    ui.rerender(<Harness roomId="new-room" />);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('加载中的播放可切换，已取消的音频迟到后不会创建播放器', async () => {
    let respond!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(new Response('audio two'));
    const ui = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '播放语音，0:02' }));
    await screen.findByRole('button', { name: '取消加载语音，0:02' });
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '播放语音，0:04' }));
    await screen.findByRole('button', { name: '停止播放，0:04' });
    expect(signal?.aborted).toBe(true);
    await act(async () => respond(new Response('audio one')));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
    ui.unmount();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
