import { ArrowLeft, Check, Clipboard, DoorOpen, Flag, Link2, LoaderCircle, LogOut, MessageCircle, RotateCcw, Send, ShieldCheck, TriangleAlert, Wifi, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gomokuPositionAt, requireBinaryPlayer, type GomokuState, type ConnectFourState, type ReversiState, type DotsAndBoxesState, type QuoridorView, type TwentyFourView, type SplendorView, type TexasHoldemView } from '@gamehall/game-core';
import type { GameActionCommand, RoomMemberView } from '@gamehall/protocol';
import type { GameHallClient } from './gamehall-client';
import { GomokuGame, QuoridorGame, TexasHoldemGame, TwentyFourGame } from './game-components';
import { GomokuActions, GomokuLedger, GomokuMessagePreview, GomokuReactions, GomokuPlayer } from './GomokuRoomRail';
import { GomokuOddsBar } from './GomokuOddsBar';
import { useRoomGomokuRates } from './useRoomGomokuRates';
import { GomokuMobileOptions } from './GomokuMobileOptions';
import { resultMessage } from './room-result';
import { SplendorGame } from './SplendorGame';
import { ConnectFourGame } from './ConnectFourGame';
import { ReversiGame } from './ReversiGame';
import { DotsAndBoxesGame } from './DotsAndBoxesGame';
import { gameNames } from './games';
import { GameGuide } from './GameGuide';
import type { OnlineGameAvailability } from './online-game-heading';
import { ThemeToggle } from './Theme';
import { useMediaQuery } from './useMediaQuery';
import { WaitingRoomCard } from './WaitingRoomCard';
import { RoomVoiceComposer, VoiceMessageButton } from './RoomVoiceControls';
import { useRoomVoicePlayback, useRoomVoiceRecorder } from './room-voice';

const quickMessages = ['👍', '👏', '😄', '🤔', '🔥', '🎉', '😮', '😭'] as const;

function countVisibleCharacters(value: string): number {
  return [...new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(value)].length;
}

function truncateVisibleCharacters(value: string, limit: number): string {
  return [...new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(value)]
    .slice(0, limit)
    .map((item) => item.segment)
    .join('');
}

function messageTime(sentAtMs: number) {
  const sent = new Date(sentAtMs);
  const now = new Date();
  const time = sent.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (sent.toDateString() === now.toDateString()) return time;
  now.setDate(now.getDate() - 1);
  return (sent.toDateString() === now.toDateString() ? '昨天' : sent.toLocaleDateString('zh-CN')) + ' ' + time;
}

function movePrefix(state: GomokuState, n: number) {
  const moves = state.moves ?? [];
  const offset = state.moveCount - moves.length;
  if (n <= offset || n > state.moveCount) return null;
  return offset + ':' + moves.slice(0, n - offset).map(move => move.row * 15 + move.col).join(',');
}

function connectionLabel(connection: GameHallClient['connection']): string {
  if (connection === 'online') return '连接正常';
  if (connection === 'connecting') return '正在重连';
  return '连接中断';
}

function RoomActionLabel({ active, idleText, activeText }: { active: boolean; idleText: string; activeText: string }) {
  return <span className="room-action-label" data-alternate={active ? idleText : activeText}>
    <span>{active ? activeText : idleText}</span>
  </span>;
}

function PlayerCard({ member, mine, host = false, playing = false }: { member: RoomMemberView | undefined; mine: boolean; host?: boolean; playing?: boolean }) {
  if (!member) {
    return (
      <div className="player-card is-empty">
        <span className="player-avatar" aria-hidden="true">·</span>
        <div><strong>等待好友加入</strong><small>分享上方邀请码</small></div>
      </div>
    );
  }
  return (
    <div className={`player-card ${mine ? 'is-mine' : ''} ${member.online ? '' : 'is-offline'}`}>
      <span className="player-avatar">{Array.from(member.nickname)[0]}</span>
      <div>
        <strong><span>{member.nickname}</span>{mine && <small className="player-self">你</small>}</strong>
        <small>{host && '房主 · '}{member.online ? playing ? '在线' : host ? '等待开局' : member.ready ? '在线 · 已准备' : '在线 · 未准备' : '暂时离线'}</small>
      </div>
      <i aria-label={member.online ? '在线' : '离线'} />
    </div>
  );
}

export function RoomPage({ client }: { client: GameHallClient }) {
  const { room, game } = client;
  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | null>(null);
  const copiedTimer = useRef<number | null>(null);
  const manualCopyDialog = useRef<HTMLDialogElement>(null);
  const manualCopyInput = useRef<HTMLInputElement>(null);
  const [manualCopyValue, setManualCopyValue] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [gameActionRequest, setGameActionRequest] = useState<{ roomId: string; id: number } | null>(null);
  const gameActionInFlight = useRef<{ roomId: string; id: number; promise: ReturnType<GameHallClient['submitGameAction']> } | null>(null);
  const gameActionSequence = useRef(0);
  const gameContext = useRef<{ roomId: string; version: number } | null>(null);
  const reconnectRequested = useRef(false);
  const mounted = useRef(true);
  const [starting, setStarting] = useState(false);
  const pendingRef = useRef(false);
  const [confirmAction, setConfirmAction] = useState<'leave' | 'resign' | null>(null);
  const confirmTriggerRef = useRef<HTMLElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmDialogRef = useRef<HTMLElement | null>(null);
  const roomHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const resultActionRef = useRef<HTMLButtonElement>(null);
  const resultStatusRef = useRef<HTMLDivElement>(null);
  const composingMessage = useRef(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [pokerPresentationLocked, setPokerPresentationLocked] = useState(false);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const followMessagesRef = useRef(true);
  const historyScrollTop = useRef(0);
  const bindMessageList = useCallback((list: HTMLDivElement | null) => {
    messageListRef.current = list;
    if (list) list.scrollTop = followMessagesRef.current ? list.scrollHeight : historyScrollTop.current;
  }, []);
  const newestMessageId = client.messages.at(-1)?.messageId;
  const [expandRoomNotes, setExpandRoomNotes] = useState(() => window.innerWidth >= 960);
  const narrowWindow = useMediaQuery('(max-width: 700px)');
  const shortWindow = useMediaQuery('(max-height: 300px)');
  const narrowRoom = narrowWindow || shortWindow;
  const shortPokerWindow = useMediaQuery('(max-height: 430px)');
  const [chatRoomId, setChatRoomId] = useState<string | null>(null);
  const [pokerDesktopChatHidden, setPokerDesktopChatHidden] = useState(false);
  const waiting = room?.status === 'waiting';
  const gomokuMatch = room?.gameId === 'gomoku' && room.status !== 'waiting' && game?.gameId === 'gomoku';
  const pokerMatch = room?.gameId === 'texas-holdem' && !waiting && game?.gameId === 'texas-holdem';
  const pokerCompact = pokerMatch && (narrowWindow || shortPokerWindow);
  const gomoku = gomokuMatch ? game.view as GomokuState : null;
  const desktopTable = !!gomoku && !narrowRoom;
  const [tab, setTab] = useState<'messages' | 'record'>('messages');
  const [selected, selectMove] = useState<{ n: number; prefix: string } | null>(null);
  const tableKey = gomoku ? room?.roomId + ':' + gomoku.blackPlayer : null;
  const [observedTable, setObservedTable] = useState(tableKey);
  if (observedTable !== tableKey) { setObservedTable(tableKey); selectMove(null); setTab('messages'); }
  const review = useMemo(() => selected && gomoku && movePrefix(gomoku, selected.n) === selected.prefix
    ? gomokuPositionAt(gomoku, selected.n) : null, [gomoku, selected]);
  if (selected && !review) selectMove(null);
  const shownPosition = review ?? gomoku;
  const evaluation = useRoomGomokuRates(shownPosition, room?.roomId ?? null, tableKey);
  const showingMessages = !gomokuMatch || tab === 'messages';
  const compactChat = pokerMatch ? pokerCompact : (waiting || gomokuMatch) && narrowRoom;
  const chatOpen = Boolean(compactChat && chatRoomId === room?.roomId);
  const messagesVisible = showingMessages && (waiting || gomokuMatch || pokerMatch
    ? compactChat ? chatOpen : !pokerMatch || !pokerDesktopChatHidden : expandRoomNotes);
  const voiceScope = `${client.session?.sessionId ?? ''}:${room?.roomId ?? ''}`;
  const voiceAvailable = messagesVisible && client.connection === 'online' && !confirmAction && Boolean(client.session?.socketProof);
  const recorder = useRoomVoiceRecorder(voiceScope, room?.roomId, client.session?.socketProof, voiceAvailable);
  const player = useRoomVoicePlayback(voiceScope, room?.roomId, client.session?.socketProof, voiceAvailable);
  const latestPeerMessage = client.messages.findLast((message) => !(message.isMine ?? (message.seat === room?.mySeat)))?.messageId;
  const [seenPeerMessage, setSeenPeerMessage] = useState(latestPeerMessage);
  if ((pokerMatch ? messagesVisible : !compactChat || (chatOpen && showingMessages)) && seenPeerMessage !== latestPeerMessage) {
    setSeenPeerMessage(latestPeerMessage);
  }
  const chatUnread = !!latestPeerMessage && seenPeerMessage !== latestPeerMessage;
  const sidebarRef = useRef<HTMLElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const backToWaiting = useRef<HTMLButtonElement>(null);
  const previousChatOpen = useRef(false);
  useLayoutEffect(() => {
    if ((chatOpen || previousChatOpen.current) && compactChat) {
      const target = waiting && chatOpen ? backToWaiting.current : chatButton.current;
      target?.focus({ preventScroll: true });
    }
    previousChatOpen.current = chatOpen;
  }, [chatOpen, compactChat, waiting]);

  useLayoutEffect(() => {
    if (manualCopyValue === null || !waiting) return;
    manualCopyDialog.current?.showModal();
    manualCopyInput.current?.select();
  }, [manualCopyValue, waiting]);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const sidebar = sidebarRef.current;
    if ((!waiting && !gomokuMatch && !pokerMatch) || (compactChat && !chatOpen) || !viewport || !sidebar) return;
    // A soft keyboard can resize only the visual viewport in either layout.
    // Constrain the chat independently so the board keeps its geometry.
    const fitChat = () => {
      if (viewport.scale !== 1 || Math.abs(viewport.height - window.innerHeight) < 1) {
        sidebar.style.removeProperty('--chat-inset');
        sidebar.style.removeProperty('--chat-height');
        return;
      }
      const origin = sidebar.offsetParent?.getBoundingClientRect().top ?? 0;
      const offset = Math.max(0, Math.min(viewport.offsetTop, window.innerHeight - viewport.height));
      const top = Math.max(origin, offset);
      sidebar.style.setProperty('--chat-inset', Math.max(0, top - origin) + 'px');
      sidebar.style.setProperty('--chat-height', Math.max(0, viewport.height + offset - top) + 'px');
    };
    fitChat();
    const layout = sidebar.offsetParent;
    const observer = new ResizeObserver(fitChat);
    if (layout) observer.observe(layout);
    viewport.addEventListener('resize', fitChat);
    viewport.addEventListener('scroll', fitChat);
    window.addEventListener('resize', fitChat);
    return () => {
      observer.disconnect();
      viewport.removeEventListener('resize', fitChat);
      viewport.removeEventListener('scroll', fitChat);
      window.removeEventListener('resize', fitChat);
      sidebar.style.removeProperty('--chat-inset');
      sidebar.style.removeProperty('--chat-height');
    };
  }, [gomokuMatch, pokerMatch, waiting, compactChat, chatOpen]);

  const [now, setNow] = useState(room?.serverTimeMs ?? 0);
  const [gameClockNow, setGameClockNow] = useState(room?.serverTimeMs ?? 0);
  const pauseDeadline = room?.pauseReason === 'restart'
    ? room.restartDeadlineMs
    : room?.members.find((member) => !member.online)?.disconnectDeadlineMs;
  useLayoutEffect(() => {
    gameContext.current = room && game ? { roomId: room.roomId, version: game.version } : null;
  }, [room, game]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; gameContext.current = null; };
  }, []);

  useEffect(() => {
    if (client.connection === 'offline') reconnectRequested.current = false;
  }, [client.connection]);

  useEffect(() => {
    if (!room?.roomId) return;
    followMessagesRef.current = true;
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    roomHeadingRef.current?.focus({ preventScroll: true });
  }, [room?.roomId]);

  useEffect(() => {
    const anchorServerMs = room?.serverTimeMs;
    if (anchorServerMs === undefined || !pauseDeadline) return undefined;
    const anchorMonotonicMs = performance.now();
    const immediate = window.setTimeout(() => setNow(anchorServerMs), 0);
    const timer = window.setInterval(() => {
      setNow(anchorServerMs + performance.now() - anchorMonotonicMs);
    }, 1_000);
    return () => { window.clearTimeout(immediate); window.clearInterval(timer); };
  }, [pauseDeadline, room?.serverTimeMs]);

  useEffect(() => () => {
    if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  const restoreConfirmationFocus = useEffectEvent(() => {
    const trigger = confirmTriggerRef.current;
    const focusTarget = trigger?.isConnected ? trigger : resultActionRef.current ?? resultStatusRef.current;
    focusTarget?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!confirmAction) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cancelButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !pendingRef.current) setConfirmAction(null);
      if (event.key !== 'Tab') return;
      const controls = [...(confirmDialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      if (!controls.length) { event.preventDefault(); confirmDialogRef.current?.focus(); return; }
      const first = controls[0]!, last = controls[controls.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      else if (!confirmDialogRef.current?.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreConfirmationFocus();
    };
  }, [confirmAction]);

  useEffect(() => {
    if (confirmAction && pending) confirmDialogRef.current?.focus();
  }, [confirmAction, pending]);

  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (list && showingMessages) list.scrollTop = followMessagesRef.current ? list.scrollHeight : historyScrollTop.current;
  }, [client.messages.length, newestMessageId, room?.roomId, chatOpen, showingMessages]);

  const me = room?.members.find((member) => member.seat === room.mySeat);
  const opponent = room?.members.find((member) => member.seat !== room.mySeat);
  const inviteUrl = room ? `${window.location.origin}${window.location.pathname}?room=${room.code}` : '';
  const result = !(room?.gameId === 'texas-holdem' && pokerPresentationLocked) && room && game ? resultMessage(room.gameId, game.view, room.mySeat) : null;
  const pokerBetweenHands = room?.gameId === 'texas-holdem' && (game?.view as TexasHoldemView | undefined)?.phase === 'hand-complete';
  const pauseSeconds = pauseDeadline ? Math.max(0, Math.ceil((pauseDeadline - now) / 1000)) : null;
  const canPlay = room?.status === 'active' && client.connection === 'online';
  const availability: OnlineGameAvailability = client.connection !== 'online' ? 'reconnecting'
    : room?.status === 'paused' ? room.pauseReason === 'restart' ? 'paused-restart' : 'paused-peer' : null;
  const gameActionPending = Boolean(gameActionRequest && gameActionRequest.roomId === room?.roomId);
  const canSubmitGameAction = canPlay && !gameActionPending;
  const anchorServerMs = game?.serverTimeMs ?? room?.serverTimeMs;
  const turnDeadline = gomoku?.deadlineAtMs;
  const timedPlay = turnDeadline != null || (game?.gameId === 'twenty-four' && (game.view as TwentyFourView).phase === 'answering');
  useEffect(() => {
    if (anchorServerMs === undefined) return undefined;
    if (!timedPlay || !canPlay) {
      if (room?.status !== 'paused') return undefined;
      const reanchor = window.setTimeout(() => setGameClockNow(anchorServerMs), 0);
      return () => window.clearTimeout(reanchor);
    }
    const anchorMonotonicMs = performance.now();
    const updateClock = () => {
      const next = anchorServerMs + performance.now() - anchorMonotonicMs;
      setGameClockNow(previous => turnDeadline != null && Math.ceil((turnDeadline - previous) / 1000) === Math.ceil((turnDeadline - next) / 1000) ? previous : next);
    };
    const immediate = window.setTimeout(updateClock, 0);
    const timer = window.setInterval(updateClock, 200);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(timer);
    };
  }, [anchorServerMs, canPlay, timedPlay, turnDeadline, room?.roomId, room?.status]);
  const rematchCount = room?.members.filter((member) => member.rematchReady).length ?? 0;
  const multiplayer = room?.gameId === 'splendor' || room?.gameId === 'texas-holdem';
  const statusText = useMemo(() => {
    if (!room) return '';
    if (room.status === 'waiting') {
      if (room.members.length < 2) return '等待好友加入';
      if (room.members.some(member => !member.online)) return '等待好友重新连接';
      if (multiplayer) return '等待准备与房主开局';
      if (me?.ready) return '等待好友准备';
      return '等待双方准备';
    }
    if (room.status === 'paused') return '对局暂停';
    if (room.status === 'finished') return '本局结束';
    return '对局进行中';
  }, [me?.ready, multiplayer, room]);

  if (!room) return null;
  const currentRoom = room;
  const isHost = room.mySeat === room.hostSeat;
  const hostStartLabel = starting ? '正在开局…' : client.connection !== 'online' ? '等待连接恢复' : room.members.length < 2 ? '等待好友加入'
    : room.members.some((member) => !member.online) ? '等待成员上线'
      : room.members.some((member) => member.seat !== room.hostSeat && !member.ready) ? '等待其他成员准备' : '开始游戏';

  async function run(operation: () => Promise<unknown>, start = false) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true); setStarting(start);
    try { await operation(); } finally { pendingRef.current = false; setPending(false); setStarting(false); }
  }

  function submitRoomGameAction(action: GameActionCommand['action']): ReturnType<GameHallClient['submitGameAction']> {
    const context = gameContext.current;
    if (!context || context.roomId !== currentRoom.roomId) {
      return Promise.resolve({ ok: false, error: { commandId: null, event: 'game:action', code: 'ACTION_UNAVAILABLE', message: '对局暂时不能操作', retryable: false } });
    }
    const inFlight = gameActionInFlight.current;
    if (inFlight?.roomId === context.roomId) return inFlight.promise;
    if (context.version !== game?.version || !canPlay) {
      return Promise.resolve({ ok: false, error: { commandId: null, event: 'game:action', code: 'ACTION_UNAVAILABLE', message: '对局暂时不能操作', retryable: false } });
    }
    const request = { roomId: context.roomId, id: ++gameActionSequence.current };
    const promise = client.submitGameAction(action);
    gameActionInFlight.current = { ...request, promise };
    setGameActionRequest(request);
    const settle = () => {
      if (gameActionInFlight.current?.id === request.id) gameActionInFlight.current = null;
      if (mounted.current && gameContext.current?.roomId === request.roomId) {
        setGameActionRequest((previous) => previous?.id === request.id ? null : previous);
      }
    };
    void promise.then(settle, settle);
    return promise;
  }

  function reconnectRoom() {
    if (client.connection !== 'offline' || reconnectRequested.current) return;
    reconnectRequested.current = true;
    client.reconnect();
  }

  async function copyInvite(target: 'link' | 'code') {
    const value = target === 'link' ? inviteUrl : currentRoom.code;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopiedTarget(null), 1_800);
    } catch {
      if (waiting) setManualCopyValue(value);
      else window.prompt(target === 'link' ? '复制下面的邀请链接' : '复制下面的房间码', value);
    }
  }

  function openConfirmation(action: 'leave' | 'resign', trigger: HTMLElement) {
    confirmTriggerRef.current = trigger;
    setConfirmAction(action);
  }

  async function confirmOperation() {
    if (!confirmAction || pending) return;
    const action = confirmAction;
    pendingRef.current = true;
    setPending(true);
    try {
      const result = action === 'leave'
        ? await client.leaveRoom()
        : await client.submitGameAction({ type: 'resign' });
      if (result.ok) setConfirmAction(null);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function sendMessage(content: string, draft?: string) {
    if (pending || client.connection !== 'online') return;
    setPending(true);
    try {
      const result = await client.sendMessage(content);
      if (result.ok && draft !== undefined) setMessageDraft((current) => current === draft ? '' : current);
    } finally {
      setPending(false);
    }
  }

  function handleMessageScroll() {
    const list = messageListRef.current;
    if (!list || !showingMessages || !list.clientHeight) return;
    historyScrollTop.current = list.scrollTop;
    followMessagesRef.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 24;
  }

  const pauseBanner = (room.status === 'paused' || client.connection !== 'online') && (
    <div className="pause-banner" role="status">
      {client.connection === 'offline' ? <WifiOff className="pause-offline-icon" size={20} /> : <LoaderCircle size={20} />}
      <div>
        <strong>{client.connection === 'offline' ? '连接已中断，对局暂时不可操作' : client.connection === 'connecting' ? '正在恢复连接与对局…' : room.pauseReason === 'restart' ? multiplayer ? '服务恢复后等待全员回来' : '服务恢复后等待双方回来' : '好友暂时断线，对局已暂停'}</strong>
        <span>{pauseSeconds === null ? '你的座位和对局状态会保留。' : `${pauseSeconds} 秒内重连即可继续本局。`}</span>
      </div>
      {client.connection !== 'online' && <button className="ui-button pause-reconnect" type="button" disabled={client.connection === 'connecting'} onClick={reconnectRoom}>
        <RoomActionLabel active={client.connection === 'connecting'} idleText="重新连接" activeText="正在连接…" />
      </button>}
    </div>
  );
  const invite = (
    <div className="invite-code" aria-label={`房间邀请码 ${room.code}`}>
      <small>房间邀请码</small><strong>{room.code}</strong>
      <div className="invite-actions" aria-live="polite">
        <button className={`ui-button copy-button is-icon ${copiedTarget === 'link' ? 'is-copied' : ''}`} type="button" onClick={() => void copyInvite('link')} title="复制邀请链接" aria-label="复制邀请链接">
          {copiedTarget === 'link' ? <Check size={17} /> : <Link2 size={17} />}
        </button>
        <button className={`ui-button copy-button is-icon ${copiedTarget === 'code' ? 'is-copied' : ''}`} type="button" onClick={() => void copyInvite('code')} title="复制六位房间码" aria-label="复制六位房间码">
          {copiedTarget === 'code' ? <Check size={15} /> : <Clipboard size={15} />}
        </button>
        <span className="sr-only">{copiedTarget === 'code' ? '房间码已复制' : copiedTarget === 'link' ? '链接已复制' : ''}</span>
      </div>
    </div>
  );
  const waitingInvite = (
    <div className="waiting-invite">
      <div className="waiting-code"><span>邀请码</span><strong>{room.code}</strong></div>
      <div className="waiting-invite-actions">
        <button className="ui-button is-primary" type="button" aria-label="复制邀请链接" onClick={() => void copyInvite('link')}>
          {copiedTarget === 'link' ? <Check size={17} /> : <Link2 size={17} />}
          <RoomActionLabel active={copiedTarget === 'link'} idleText="复制邀请链接" activeText="链接已复制" />
        </button>
        <button className="ui-button" type="button" aria-label="复制邀请码" onClick={() => void copyInvite('code')}>
          {copiedTarget === 'code' ? <Check size={17} /> : <Clipboard size={17} />}
          <RoomActionLabel active={copiedTarget === 'code'} idleText="复制邀请码" activeText="邀请码已复制" />
        </button>
      </div>
      <span className="sr-only" role="status">{copiedTarget === 'code' ? '邀请码已复制' : copiedTarget === 'link' ? '链接已复制' : ''}</span>
    </div>
  );
  let resultAction = null;
  if (result && multiplayer) {
    resultAction = isHost ? (
      <button ref={resultActionRef} className="ui-button is-primary room-top-action" type="button" aria-label="保留邀请码，返回等待区" disabled={pending || client.connection !== 'online'} onClick={() => void run(client.reopenRoom)}>
        <RotateCcw size={18} aria-hidden="true" /><span>返回等待区</span>
      </button>
    ) : <span className="room-result-wait" title="等待房主返回等待区">等待房主</span>;
  } else if (result) {
    resultAction = room.members.length === 2 ? (
      <button ref={resultActionRef} className={`ui-button room-top-action ${me?.rematchReady ? 'is-ready' : 'is-primary'}`} type="button" aria-pressed={Boolean(me?.rematchReady)} aria-label={`${me?.rematchReady ? '已同意再来一局' : '再来一局'}，同意人数 ${rematchCount}/2`} title="双方确认后自动交换阵营" disabled={client.connection !== 'online'} aria-disabled={pending || undefined} onClick={() => { if (!pending) void run(() => client.requestRematch(!me?.rematchReady)); }}>
        <RotateCcw size={18} aria-hidden="true" /><RoomActionLabel active={Boolean(me?.rematchReady)} idleText="再来一局" activeText="已同意" /><small>{rematchCount}/2</small>
      </button>
    ) : <span className="room-result-wait" title="好友已离开，本房间无法复赛。">无法复赛</span>;
  }
  const heading = (
    <div className="room-heading-title">
      <h1 ref={roomHeadingRef} className={result && !gomokuMatch ? 'sr-only' : undefined} tabIndex={-1}>{gameNames[room.gameId]}</h1>
      {!gomokuMatch && <div ref={resultStatusRef} className="room-result-status" role="status" tabIndex={-1}>{result}</div>}
    </div>
  );
  const resign = (
    <button className="ui-button is-quiet room-top-action is-resign" type="button" onClick={(event) => openConfirmation('resign', event.currentTarget)} disabled={pending || client.connection !== 'online'} aria-label="认输">
      <Flag size={18} /><span>认输</span>
    </button>
  );
  const leave = <button className="ui-button room-top-action room-leave" type="button" onClick={(event) => openConfirmation('leave', event.currentTarget)} disabled={pending || client.connection !== 'online'} aria-label="离开房间" title="离开房间">
    <DoorOpen size={18} aria-hidden="true" /><span>离开房间</span>
  </button>;
  const connectionBadge = <div className={`connection-badge is-${client.connection}`} aria-live="polite">
    {waiting ? <><i aria-hidden="true" /><span>{connectionLabel(client.connection)}</span></>
      : <>{client.connection === 'online' ? <Wifi size={15} /> : <WifiOff size={15} />}{connectionLabel(client.connection)}</>}
  </div>;
  const clockNow = room.status === 'paused' ? anchorServerMs : Math.max(anchorServerMs ?? 0, gameClockNow);
  const remainingSeconds = gomoku?.phase === 'playing' && turnDeadline != null && clockNow != null
    ? Math.max(0, Math.ceil((turnDeadline - clockNow) / 1000)) : null;
  const odds = shownPosition && <GomokuOddsBar {...evaluation} reviewMove={review?.moveCount} />;
  const undoActions = gomoku && !result && <GomokuActions state={gomoku} mySeat={room.mySeat}
    disabled={!canSubmitGameAction} onAction={submitRoomGameAction} resign={resign} mobile={narrowRoom} />;
  function playerRow(seat: number) {
    const reviewSeat = gomoku?.phase === 'playing' ? 1 - gomoku.turn : 1 - currentRoom.mySeat;
    return gomoku && <GomokuPlayer key={seat} state={gomoku} seat={seat} mine={seat === currentRoom.mySeat}
      messagePreview={narrowRoom && !chatOpen && seat !== currentRoom.mySeat &&
        <GomokuMessagePreview key={currentRoom.roomId} messages={client.messageToasts.filter(message => message.roomId === currentRoom.roomId && message.seat === seat)} />}
      reviewControl={narrowRoom && review && seat === reviewSeat ? <button type="button" className="gomoku-live-link" aria-label="返回实战" onClick={returnLive}>
        <small>回看第 {review.moveCount} 手</small><span>返回实战</span>
      </button> : null}
      member={currentRoom.members.find(member => member.seat === seat)} mobile={narrowRoom} running={canPlay} remainingSeconds={remainingSeconds} />;
  }
  function returnLive() {
    selectMove(null);
    if (narrowRoom) chatButton.current?.focus({ preventScroll: true });
    else document.getElementById(`gomoku-${tab}-tab`)?.focus({ preventScroll: true });
  }
  const draftLength = countVisibleCharacters(messageDraft);
  const messageInput = <input
    className="ui-input"
    id="room-message-input"
    type="text"
    value={messageDraft}
    onCompositionStart={() => { composingMessage.current = true; }}
    onCompositionEnd={(event) => { composingMessage.current = false; setMessageDraft(truncateVisibleCharacters(event.currentTarget.value, 100)); }}
    onChange={(event) => setMessageDraft(composingMessage.current ? event.target.value : truncateVisibleCharacters(event.target.value, 100))}
    disabled={client.connection !== 'online'}
    placeholder={gomokuMatch || pokerMatch || waiting ? '发一条消息…' : '最多 100 个字'}
    autoComplete="off"
  />;
  const MessagePanel = gomokuMatch || waiting || pokerMatch ? 'section' : 'details';
  const messagePanelProps = gomokuMatch || pokerMatch || waiting ? { 'aria-label': '房间消息' } : {
    open: expandRoomNotes,
    onToggle: (event: React.ToggleEvent<HTMLDetailsElement>) => {
      setExpandRoomNotes(event.currentTarget.open);
      const list = messageListRef.current;
      if (event.currentTarget.open && followMessagesRef.current && list) list.scrollTop = list.scrollHeight;
    },
  };
  const mobileMatch = gomokuMatch && narrowRoom;
  const mobileResign = mobileMatch && confirmAction === 'resign';
  const tableClass = waiting ? '' : room.gameId === 'splendor' ? 'splendor-room' : room.gameId === 'texas-holdem' ? 'poker-room' : '';
  const voiceComposer = <RoomVoiceComposer recorder={recorder} player={player} disabled={!voiceAvailable} />;

  return (
    <div className={`room-shell room-status-${room.status} ${gomokuMatch ? 'gomoku-room' : ''} ${tableClass}`}
      data-mobile={mobileMatch || pokerCompact || undefined} data-poker-chat-hidden={pokerMatch && pokerDesktopChatHidden || undefined}>
      <header className="room-topbar" inert={waiting && chatOpen}>
        {waiting ? <>
          <div className="waiting-brand">
            <button className="brand room-brand-button" type="button" aria-label="返回主界面并离开房间" onClick={event => openConfirmation('leave', event.currentTarget)}>
              <span className="brand-mark"><span /></span><strong>GameHall</strong>
            </button>
            <span title={gameNames[room.gameId]}>{gameNames[room.gameId]}</span>
          </div>
          <div className="room-utilities">
            <div className="waiting-connection">
              {connectionBadge}
              {client.connection === 'offline' && <button type="button" className="ui-button is-quiet waiting-retry" aria-label="重新连接" title="重新连接" onClick={reconnectRoom}><RotateCcw size={16} /><span>重新连接</span></button>}
            </div>
            {narrowRoom && <button ref={chatButton} className="ui-button is-quiet waiting-open-chat" type="button"
              aria-label="房间消息" aria-expanded={chatOpen} aria-controls="waiting-room-chat"
              aria-description={chatUnread ? '有未读消息' : undefined} onClick={() => setChatRoomId(room.roomId)}>
              <MessageCircle size={18} /><span>消息</span>{chatUnread && <i aria-hidden="true" />}
            </button>}
            <GameGuide key={room.roomId} gameId={room.gameId} showLabel />
            <ThemeToggle />
            {leave}
          </div>
        </> : pokerMatch ? <>
          <div className="poker-room-brand">
            <span className="poker-room-mark" aria-hidden="true">♠</span>
            <strong className="poker-wordmark">GameHall</strong>
            <h1 ref={roomHeadingRef} tabIndex={-1}>{gameNames[room.gameId]}</h1>
          </div>
          <div className="poker-room-utilities">
            <span className="poker-room-code" aria-label={`房间邀请码 ${room.code}`}><span>房间</span> <b>{room.code}</b></span>
            {chatOpen && client.connection !== 'online' && <button className="ui-button is-quiet poker-chat-reconnect" type="button"
              disabled={client.connection === 'connecting'} aria-label={client.connection === 'offline' ? '重新连接' : '正在连接…'}
              title={client.connection === 'offline' ? '重新连接' : '正在连接…'} onClick={reconnectRoom}>
              {client.connection === 'offline' ? <RotateCcw size={16} /> : <LoaderCircle className="spin" size={16} />}
            </button>}
            <button ref={chatButton} className="ui-button is-quiet poker-chat-switch" type="button"
              aria-label={chatOpen ? '返回牌桌' : '房间消息'} aria-controls="poker-room-sidebar" aria-expanded={messagesVisible}
              aria-description={chatUnread ? '有未读消息' : undefined}
              onClick={() => pokerCompact ? setChatRoomId(chatOpen ? null : room.roomId) : setPokerDesktopChatHidden(!pokerDesktopChatHidden)}>
              {chatOpen ? <ArrowLeft size={17} /> : <MessageCircle size={17} />}
              {chatUnread && <i aria-hidden="true" />}
            </button>
            <GomokuMobileOptions invite={invite} gameId="texas-holdem"
              canLeave={!pending && client.connection === 'online'} onLeave={trigger => openConfirmation('leave', trigger)}
              canResign={!pending && client.connection === 'online'}
              onResign={!result && (room.status === 'active' || room.status === 'paused') && !pokerBetweenHands
                ? trigger => openConfirmation('resign', trigger) : undefined} />
          </div>
        </> : mobileMatch ? <>
          <div className="gomoku-mobile-brand"><span className="brand-mark" aria-hidden="true"><span /></span>{heading}</div>
          <div className="gomoku-mobile-tools">
            {connectionBadge}
            <button ref={chatButton} className="gomoku-chat-switch" type="button"
              aria-label={chatOpen ? '返回棋盘' : '房间消息'} aria-controls="gomoku-room-sidebar" aria-expanded={chatOpen}
              aria-description={!chatOpen && chatUnread ? '有未读消息' : undefined}
              onClick={() => setChatRoomId(chatOpen ? null : room.roomId)}>
              {chatOpen ? <ArrowLeft size={17} /> : <MessageCircle size={17} />}<span>{chatOpen ? '棋盘' : '消息'}</span>
              {!chatOpen && chatUnread && <i aria-hidden="true" />}
            </button>
            <GomokuMobileOptions invite={invite} canLeave={!pending && client.connection === 'online'} onLeave={trigger => openConfirmation('leave', trigger)} />
          </div>
        </> : <>
          <div className="room-topbar-left">
            <button className="brand room-brand-button" type="button" aria-label="返回主界面并离开房间" onClick={(event) => openConfirmation('leave', event.currentTarget)}>
              <span className="brand-mark"><span /></span>
              <strong>GameHall</strong>
            </button>
            {gomokuMatch && invite}
            {!gomokuMatch && <div className="room-top-actions">
              {result ? resultAction : (room.status === 'active' || room.status === 'paused') && !pokerBetweenHands && resign}
              {leave}
            </div>}
          </div>
          <div className="room-utilities">
            {desktopTable && connectionBadge}
            <GameGuide key={room.roomId} gameId={room.gameId} />
            <ThemeToggle />
            {desktopTable && leave}
          </div>
          {!gomokuMatch && connectionBadge}
        </>}
      </header>

      {gomokuMatch && pauseBanner}
      <main className="room-layout" data-chat-open={chatOpen || undefined}>
        <section className="room-main" inert={chatOpen} aria-hidden={chatOpen || undefined}>
          {!gomokuMatch && !waiting && !pokerMatch && <div className="room-heading">{heading}{invite}</div>}

          {!gomokuMatch && !waiting && pauseBanner}

          {waiting && <WaitingRoomCard room={room} multiplayer={multiplayer} title={statusText} headingRef={roomHeadingRef}
            invite={waitingInvite} action={multiplayer && isHost
              ? <button className="ui-button ready-button" type="button" disabled={pending || hostStartLabel !== '开始游戏'} onClick={() => void run(client.startRoom, true)}>
                {pending ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}{hostStartLabel}
              </button>
              : <button className="ui-button ready-button" type="button" aria-pressed={Boolean(me?.ready)} disabled={pending || room.members.length < 2 || (!multiplayer && !opponent?.online) || client.connection !== 'online'} onClick={() => void run(() => client.setReady(!me?.ready))}>
                {pending ? <LoaderCircle className="spin" size={18} /> : <Check size={18} />}
                <RoomActionLabel active={Boolean(me?.ready)} idleText="准备" activeText="取消准备" />
              </button>} />}

          {game && room.status !== 'waiting' && (
            <div key={gomokuMatch ? 'gomoku-table' : room.roomId} className="game-stage">
              {room.gameId === 'splendor' && <SplendorGame key={game.version} state={game.view as SplendorView} mySeat={room.mySeat} active={canSubmitGameAction} members={room.members} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'gomoku' && <GomokuGame statusRef={resultStatusRef} table={{
                matchId: room.roomId, heading, result,
                review: review ? { position: review, onReturn: returnLive } : null,
                ...(narrowRoom && { mobile: { opponent: playerRow(1 - room.mySeat), self: playerRow(room.mySeat),
                  actions: <>{odds}{result ? <div className="gomoku-actions is-result">{resultAction}</div> : undoActions}</> } }),
              }} state={game.view as GomokuState} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'connect-four' && <ConnectFourGame state={game.view as ConnectFourState} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'reversi' && <ReversiGame state={game.view as ReversiState} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'dots-and-boxes' && <DotsAndBoxesGame state={game.view as DotsAndBoxesState} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'quoridor' && <QuoridorGame state={game.view as QuoridorView} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'twenty-four' && <TwentyFourGame state={game.view as TwentyFourView} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} serverNowMs={gameClockNow} onAction={submitRoomGameAction} />}
              {room.gameId === 'texas-holdem' && <TexasHoldemGame snapshotVersion={game.version} state={game.view as TexasHoldemView} mySeat={room.mySeat} active={canSubmitGameAction} members={room.members} onAction={submitRoomGameAction} onPresentationLockChange={setPokerPresentationLocked} availability={availability} actionPending={gameActionPending}
                resultControls={result ? <>
                  <div ref={resultStatusRef} className="room-result-status sr-only" role="status" tabIndex={-1}>{result}</div>
                  <span className="poker-final-result" title={result} aria-hidden="true">{result}</span>{resultAction}
                </> : undefined} />}
            </div>
          )}
        </section>

        <aside ref={sidebarRef} className="room-sidebar" aria-label="房间信息与操作"
          id={waiting ? 'waiting-room-chat' : gomokuMatch ? 'gomoku-room-sidebar' : pokerMatch ? 'poker-room-sidebar' : undefined}
          hidden={(waiting && narrowRoom && !chatOpen) || (pokerMatch && !messagesVisible)}
          inert={Boolean((waiting || gomokuMatch || pokerMatch) && compactChat && !chatOpen)}
          onKeyDown={(event) => {
            if (chatOpen && event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); setChatRoomId(null); }
          }}>
          {desktopTable && <section className="gomoku-desktop-players" aria-label="对局双方">
            <div className="gomoku-desktop-seats">{[gomoku.blackPlayer, 1 - gomoku.blackPlayer].map(playerRow)}</div>
            {odds}
            {result ? <div className="gomoku-actions is-result">{resultAction}</div> : undoActions}
          </section>}
          {!gomokuMatch && !pokerMatch && room.status !== 'waiting' && (
            <div className="active-seats" aria-label="座位">
              {multiplayer ? room.members.map((member) => <PlayerCard key={member.seat} member={member} mine={member.seat === room.mySeat} host={member.seat === room.hostSeat} playing />) : <>
                <PlayerCard member={me} mine playing />
                <PlayerCard member={opponent} mine={false} playing />
              </>}
            </div>
          )}
          {gomokuMatch && <div className="gomoku-tabs" role="tablist" aria-label="房间内容">
            {(['messages', 'record'] as const).map(id => <button type="button" key={id} id={`gomoku-${id}-tab`} role="tab"
              aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} aria-controls={`gomoku-${id}-panel`}
              onClick={() => setTab(id)} onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === 'Home' ? 'messages' : event.key === 'End' ? 'record' : id === 'record' ? 'messages' : 'record';
                setTab(next); document.getElementById(`gomoku-${next}-tab`)?.focus();
              }}>{id === 'record' ? '落子记录' : mobileMatch ? '消息' : '房间消息'}</button>)}
          </div>}
          <MessagePanel hidden={!showingMessages} role={gomokuMatch ? 'tabpanel' : undefined}
            id={gomokuMatch ? 'gomoku-messages-panel' : undefined} aria-labelledby={gomokuMatch ? 'gomoku-messages-tab' : undefined} className="room-messages-panel" {...messagePanelProps}>
            {waiting ? <header className="waiting-chat-head">
              {narrowRoom ? <button ref={backToWaiting} className="ui-button is-quiet" type="button" aria-label="返回房间" onClick={() => setChatRoomId(null)}><ArrowLeft size={19} /></button>
                : <MessageCircle size={19} aria-hidden="true" />}
              <h2>房间消息</h2>
            </header> : pokerMatch ? <header className="poker-chat-heading"><MessageCircle size={17} aria-hidden="true" /><h2>房间消息</h2></header>
              : !gomokuMatch && <summary className="sidebar-title"><span>房间消息</span><small>最近 100 条</small></summary>}
            <div className="message-list" ref={bindMessageList} onScroll={handleMessageScroll} role={waiting || pokerMatch ? 'log' : undefined} tabIndex={waiting || pokerMatch ? 0 : undefined} aria-live="polite" aria-label="房间消息记录">
              {client.messages.length === 0 && <p className="message-empty">{waiting && <span aria-hidden="true"><MessageCircle size={22} /></span>}暂无消息</p>}
              {client.messages.map((message) => (
                <article className={`room-message ${(message.isMine ?? (!multiplayer && message.seat === room.mySeat)) ? 'is-mine' : 'is-theirs'}`} key={message.messageId}>
                  <div><strong>{(message.isMine ?? (!multiplayer && message.seat === room.mySeat)) ? '你' : message.nickname}</strong><time>{messageTime(message.sentAtMs)}</time></div>
                  {message.voice ? <VoiceMessageButton messageId={message.messageId} durationMs={message.voice.durationMs} player={player} disabled={!voiceAvailable} />
                    : <p>{message.content}</p>}
                </article>
              ))}
            </div>
            {!gomokuMatch && !waiting && !pokerMatch && <div className="quick-message-grid" aria-label="快捷表情">
              {quickMessages.map((message) => <button className="ui-button" type="button" key={message} disabled={pending || client.connection !== 'online'} onClick={() => void sendMessage(message)} aria-label={`发送 ${message}`}>{message}</button>)}
            </div>}
            <form className="message-composer" onSubmit={(event) => { event.preventDefault(); if (!composingMessage.current && messageDraft.trim()) void sendMessage(messageDraft, messageDraft); }}>
              <label htmlFor="room-message-input">发一条消息</label>
              <div>
                {waiting && <GomokuReactions choices={quickMessages} disabled={pending || client.connection !== 'online'} send={message => void sendMessage(message)} />}
                {waiting && voiceComposer}
                {waiting ? <div className="waiting-message-input">
                  {messageInput}
                  {draftLength >= 90 && <span className="waiting-message-count" aria-hidden="true">{draftLength} / 100</span>}
                </div> : messageInput}
                {(gomokuMatch || pokerMatch) && <GomokuReactions choices={quickMessages} disabled={pending || client.connection !== 'online'} send={message => void sendMessage(message)} />}
                {!waiting && voiceComposer}
                <button className="ui-button is-primary" type="submit" disabled={pending || client.connection !== 'online' || messageDraft.trim().length === 0} aria-label="发送消息"><Send size={16} /></button>
              </div>
              <small className={draftLength >= 90 ? 'near-limit' : undefined} aria-live="polite">{draftLength} / 100</small>
            </form>
          </MessagePanel>
          {gomoku && <GomokuLedger key={tableKey} state={gomoku} selected={review?.moveCount ?? null} visible={tab === 'record' && (!narrowRoom || chatOpen)} onLive={returnLive}
            onSelect={n => {
              const prefix = movePrefix(gomoku, n);
              if (prefix === null) return;
              selectMove({ n, prefix });
              if (narrowRoom) setChatRoomId(null);
            }} />}
        </aside>
      </main>

      {client.error && <div className="command-toast" role="alert"><strong>{client.error.message}</strong><button className="ui-button" type="button" onClick={client.clearError}>知道了</button></div>}
      {!gomokuMatch && !pokerMatch && !waiting && <div className="message-toasts" aria-live="polite">
        {client.messageToasts.filter(item => item.roomId === room.roomId).map((item) => <div key={item.messageId}><strong>{item.nickname}</strong><span>{item.content}</span></div>)}
      </div>}

      {waiting && <dialog ref={manualCopyDialog} className="ui-dialog waiting-manual-copy" aria-labelledby="manual-copy-title" onClose={() => setManualCopyValue(null)}>
        <h2 id="manual-copy-title">手动复制邀请内容</h2>
        <button className="ui-button is-quiet ui-dialog-close" type="button" aria-label="关闭手动复制" onClick={() => manualCopyDialog.current?.close()}><X size={18} /></button>
        <input ref={manualCopyInput} className="ui-input" value={manualCopyValue ?? ''} readOnly autoFocus aria-label="可手动复制的邀请内容" />
      </dialog>}

      {confirmAction && (
        <div className="ui-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !pending) setConfirmAction(null); }}>
          <section ref={confirmDialogRef} tabIndex={-1} className={mobileResign ? 'ui-dialog room-confirm-dialog gomoku-resign-sheet' : 'ui-dialog room-confirm-dialog'} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
            {!mobileResign && <>
              <button className="ui-button is-quiet ui-dialog-close" type="button" onClick={() => setConfirmAction(null)} disabled={pending} aria-label="关闭确认窗口"><X size={18} /></button>
              <div className="confirm-icon">{confirmAction === 'leave' ? <DoorOpen size={27} /> : <TriangleAlert size={27} />}</div>
            </>}
            <h2 id="confirm-title">{confirmAction === 'leave' ? '确认离开房间？' : mobileResign ? '认输并结束本局？' : '确认认输？'}</h2>
            <p id="confirm-description">
              {mobileResign ? '确认后，本局将判对方获胜。' : multiplayer ? confirmAction === 'leave' ? '离开后返回主界面。进行中的对局会中止，不计胜负；房主离开会将房主身份交给最早入房的在线成员。' : '本局会立即中止，不计胜负。你仍可留在房间查看分数，由房主返回等待区再开。' : confirmAction === 'leave'
                ? (room.status === 'active' || room.status === 'paused' ? '对局尚未结束，现在离开将由服务器判负并返回主界面。' : '离开后将返回主界面；房主离开等待中的房间会关闭房间。')
                : '本局会立即结束并判对手获胜，你仍会留在房间查看结算并可申请复赛。'}
            </p>
            <div className="ui-dialog-actions">
              <button className="ui-button" ref={cancelButtonRef} type="button" onClick={() => setConfirmAction(null)} disabled={pending}>{mobileResign ? '继续对局' : '再想想'}</button>
              <button className="ui-button is-danger" type="button" onClick={() => void confirmOperation()} disabled={pending}>
                {pending ? <LoaderCircle className="spin" size={17} /> : confirmAction === 'leave' ? <LogOut size={17} /> : <Flag size={17} />}
                {confirmAction === 'leave' ? '确认离开' : '确认认输'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
