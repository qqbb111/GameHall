import { BrandMark } from './BrandMark';
import { ArrowLeft, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, Clipboard, DoorOpen, Flag, Link2, LoaderCircle, LogOut, MessageCircle, RotateCcw, Send, ShieldCheck, TriangleAlert, Wifi, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gomokuPositionAt, requireBinaryPlayer, type GomokuState, type ConnectFourState, type ReversiState, type DotsAndBoxesState, type QuoridorView, type TwentyFourView, type SplendorView, type TexasHoldemView } from '@gamehall/game-core';
import { supportsBoardBots, type BoardBotLevel, type GameActionCommand, type PokerRestartCommand, type RoomMemberView } from '@gamehall/protocol';
import type { GameHallClient } from './gamehall-client';
import { GomokuGame, QuoridorGame, TexasHoldemGame, TwentyFourGame } from './game-components';
import { GomokuActions, GomokuLedger, GomokuReactions, GomokuPlayer } from './GomokuRoomRail';
import { GomokuOddsBar } from './GomokuOddsBar';
import { useRoomGomokuRates } from './useRoomGomokuRates';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';
import { resultMessage } from './room-result';
import { SplendorGame } from './SplendorGame';
import { ConnectFourGame } from './ConnectFourGame';
import { ReversiGame } from './ReversiGame';
import { DotsAndBoxesGame } from './DotsAndBoxesGame';
import { gameNames } from './games';
import type { OnlineGameAvailability } from './online-game-heading';
import { useMediaQuery } from './useMediaQuery';
import { WaitingRoomCard } from './WaitingRoomCard';
import { BoardRoomOpening } from './BoardRoomOpening';
import { difficultyNames } from './practice-difficulty';
import type { PracticeGameId } from './solo-navigation';
import { RoomVoiceComposer, VoiceMessageButton } from './RoomVoiceControls';
import { useRoomVoicePlayback, useRoomVoiceRecorder } from './room-voice';
import { RoomMessagePreview } from './RoomMessagePreview';
import { useRoomMessagePreview } from './useRoomMessagePreview';
import { usePokerPresentation } from './usePokerPresentation';
import type { PokerSnapshot } from './poker-presentation';

const quickMessages = ['👍', '👏', '😄', '🤔', '🔥', '🎉', '😮', '😭'] as const;
const noPokerSnapshots: PokerSnapshot[] = [];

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

function PlayerCard({ member, mine, host = false, playing = false, botLevel }: { member: RoomMemberView | undefined; mine: boolean; host?: boolean; playing?: boolean; botLevel?: BoardBotLevel | undefined }) {
  if (botLevel) {
    return <div className="player-card">
      <span className="player-avatar"><Bot size={17} aria-hidden="true" /></span>
      <div><strong>电脑玩家</strong><small>{difficultyNames[botLevel]}</small></div>
    </div>;
  }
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

export function RoomPage({ client, onPractice }: { client: GameHallClient; onPractice?: (gameId: PracticeGameId) => void }) {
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
  const [confirmAction, setConfirmAction] = useState<'leave' | 'resign' | 'return' | 'poker-vote' | null>(null);
  const confirmTriggerRef = useRef<HTMLElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const confirmDialogRef = useRef<HTMLElement | null>(null);
  const roomHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const boardStartButton = useRef<HTMLButtonElement>(null);
  const hadBoardOpening = useRef(false);
  const [boardOpeningRoomId, setBoardOpeningRoomId] = useState<string | null>(null);
  const resultActionRef = useRef<HTMLButtonElement>(null);
  const resultStatusRef = useRef<HTMLDivElement>(null);
  const composingMessage = useRef(false);
  const [messageDraft, setMessageDraft] = useState('');
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const followMessagesRef = useRef(true);
  const historyScrollTop = useRef(0);
  const bindMessageList = useCallback((list: HTMLDivElement | null) => {
    messageListRef.current = list;
    if (list) list.scrollTop = followMessagesRef.current ? list.scrollHeight : historyScrollTop.current;
  }, []);
  const newestMessageId = client.messages.at(-1)?.messageId;
  const narrowWindow = useMediaQuery('(max-width: 959px)');
  const shortWindow = useMediaQuery('(max-height: 300px)');
  const narrowRoom = narrowWindow || shortWindow;
  const shortPokerWindow = useMediaQuery('(max-height: 430px)');
  const [chatRoomId, setChatRoomId] = useState<string | null>(null);
  const [closedChatRoomId, setClosedChatRoomId] = useState<string | null>(() =>
    room?.status === 'waiting' ? room.roomId : null);
  const waiting = room?.status === 'waiting';
  const practiceLocked = room?.practiceSeat != null;
  const wasWaiting = useRef(waiting);
  const wasPracticing = useRef(practiceLocked);
  useLayoutEffect(() => {
    if (waiting && (!wasWaiting.current || (wasPracticing.current && !practiceLocked))) {
      setConfirmAction(null);
      setChatRoomId(null);
      roomHeadingRef.current?.focus({ preventScroll: true });
    }
    wasWaiting.current = waiting;
    wasPracticing.current = practiceLocked;
  }, [practiceLocked, waiting]);
  const gomokuMatch = room?.gameId === 'gomoku' && room.status !== 'waiting' && game?.gameId === 'gomoku';
  const fourMatch = room?.gameId === 'connect-four' && !waiting && game?.gameId === 'connect-four';
  const reversiMatch = room?.gameId === 'reversi' && !waiting && game?.gameId === 'reversi';
  const dotsMatch = room?.gameId === 'dots-and-boxes' && !waiting && game?.gameId === 'dots-and-boxes';
  const wallMatch = room?.gameId === 'quoridor' && !waiting && game?.gameId === 'quoridor';
  const cardsMatch = room?.gameId === 'twenty-four' && !waiting && game?.gameId === 'twenty-four';
  const gemMatch = room?.gameId === 'splendor' && !waiting && game?.gameId === 'splendor';
  const tabletopMatch = fourMatch || reversiMatch || dotsMatch || wallMatch || cardsMatch || gemMatch;
  const pokerMatch = room?.gameId === 'texas-holdem' && !waiting && game?.gameId === 'texas-holdem';
  const [waitingPokerRoom, setWaitingPokerRoom] = useState<string>();
  if (waiting && room?.gameId === 'texas-holdem' && room.roomId !== waitingPokerRoom) setWaitingPokerRoom(room.roomId);
  const pokerLatest = useMemo(() => pokerMatch && game ? { view: game.view as TexasHoldemView, version: game.version } : null, [game, pokerMatch]);
  const pokerPresentation = usePokerPresentation(pokerLatest, client.pokerSnapshots ?? noPokerSnapshots, room?.roomId ?? '',
    client.connection === 'online' && room?.status !== 'paused', waitingPokerRoom === room?.roomId && pokerLatest?.view.actionSequence === 0);
  const pokerCompact = pokerMatch && (narrowWindow || shortPokerWindow);
  const gomoku = gomokuMatch ? game.view as GomokuState : null;
  const recordTrigger = useRef<HTMLButtonElement>(null);
  const recordClose = useRef<HTMLButtonElement>(null);
  const recordFocus = useRef<HTMLElement | null>(null);
  const [tab, setTab] = useState<'messages' | 'record'>('messages');
  useLayoutEffect(() => { if (tab === 'record') recordClose.current?.focus({ preventScroll: true }); }, [tab]);
  function closeRecord() {
    setTab('messages');
    recordTrigger.current?.focus({ preventScroll: true });
  }
  const [selected, selectMove] = useState<{ n: number; prefix: string; reveal: boolean } | null>(null);
  const tableKey = gomoku ? room?.roomId + ':' + gomoku.blackPlayer : null;
  const [observedTable, setObservedTable] = useState(tableKey);
  if (observedTable !== tableKey) { setObservedTable(tableKey); selectMove(null); setTab('messages'); }
  const review = useMemo(() => selected && gomoku && movePrefix(gomoku, selected.n) === selected.prefix
    ? gomokuPositionAt(gomoku, selected.n) : null, [gomoku, selected]);
  if (selected && !review) selectMove(null);
  useLayoutEffect(() => {
    const focused = recordFocus.current;
    if (!focused || (focused.isConnected && tab === 'record')) return;
    recordFocus.current = null;
    if (document.activeElement === focused || document.activeElement === document.body) {
      recordTrigger.current?.focus({ preventScroll: true });
    }
  }, [gomoku?.moves, tab, tableKey]);
  const shownPosition = review ?? gomoku;
  const evaluation = useRoomGomokuRates(shownPosition, room?.roomId ?? null, tableKey);
  const compactChat = narrowRoom;
  const voiceScope = `${client.session?.sessionId ?? ''}:${room?.roomId ?? ''}`;
  const canRecordVoice = client.connection === 'online' && !confirmAction && Boolean(client.session?.socketProof);
  const recorder = useRoomVoiceRecorder(voiceScope, room?.roomId, client.session?.socketProof, canRecordVoice);
  const capture = recorder.capture;
  const chatCloseHint = capture.phase === 'requesting' || capture.phase === 'recording' || capture.phase === 'stopping'
    ? '请先完成或取消录音' : capture.phase === 'draft' && capture.sending ? '正在发送语音' : undefined;
  const [recordingLayoutCompact, setRecordingLayoutCompact] = useState(compactChat);
  if (recordingLayoutCompact !== compactChat) {
    setRecordingLayoutCompact(compactChat);
    if (chatCloseHint && room) {
      if (compactChat) setChatRoomId(room.roomId);
      else setClosedChatRoomId(null);
    }
  }
  const chatOpen = Boolean(compactChat && chatRoomId === room?.roomId);
  const desktopChatOpen = closedChatRoomId !== room?.roomId;
  const messagesVisible = compactChat ? chatOpen : desktopChatOpen;
  const chatLabel = compactChat && chatOpen ? '返回房间'
    : compactChat ? '房间消息'
    : desktopChatOpen ? '收起房间消息' : '展开房间消息';
  const voiceAvailable = messagesVisible && canRecordVoice;
  const player = useRoomVoicePlayback(voiceScope, room?.roomId, client.session?.socketProof, voiceAvailable);
  const { notices, unread: chatUnread } = useRoomMessagePreview(room?.roomId ?? '', room?.mySeat, messagesVisible, client.messageToasts);
  const sidebarRef = useRef<HTMLElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const previousChatOpen = useRef(false);
  const previousCompact = useRef(compactChat);
  useLayoutEffect(() => {
    const layoutChanged = previousCompact.current !== compactChat;
    if (!layoutChanged && (chatOpen || previousChatOpen.current) && compactChat) {
      chatButton.current?.focus({ preventScroll: true });
    }
    if (layoutChanged && !messagesVisible &&
        (document.activeElement === document.body || sidebarRef.current?.contains(document.activeElement))) {
      chatButton.current?.focus({ preventScroll: true });
    }
    previousChatOpen.current = chatOpen;
    previousCompact.current = compactChat;
  }, [chatOpen, compactChat, messagesVisible]);
  function toggleChat() {
    if (messagesVisible && chatCloseHint) return;
    if (compactChat) setChatRoomId(chatOpen ? null : room?.roomId ?? null);
    else if (room) setClosedChatRoomId(closed => closed === room.roomId ? null : room.roomId);
  }
  function closeChat() {
    if (chatCloseHint) return;
    if (compactChat) setChatRoomId(null);
    else if (room) setClosedChatRoomId(room.roomId);
    chatButton.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (manualCopyValue === null || !waiting) return;
    manualCopyDialog.current?.showModal();
    manualCopyInput.current?.select();
  }, [manualCopyValue, waiting]);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const sidebar = sidebarRef.current;
    if (!messagesVisible || !viewport || !sidebar) return;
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
  }, [messagesVisible]);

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

  const restoreConfirmationFocus = useEffectEvent((action: NonNullable<typeof confirmAction>) => {
    if (waiting && (action === 'return' || action === 'poker-vote')) return;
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
      restoreConfirmationFocus(confirmAction);
    };
  }, [confirmAction]);

  useEffect(() => {
    if (confirmAction && pending) confirmDialogRef.current?.focus();
  }, [confirmAction, pending]);

  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (list) list.scrollTop = followMessagesRef.current ? list.scrollHeight : historyScrollTop.current;
  }, [client.messages.length, newestMessageId, room?.roomId, chatOpen]);

  const me = room?.members.find((member) => member.seat === room.mySeat);
  const opponent = room?.members.find((member) => member.seat !== room.mySeat);
  const boardBot = room?.boardBotSeats?.find((bot) => bot.seat !== room.mySeat);
  const boardOpening = room && waiting && !practiceLocked && room.roomId === boardOpeningRoomId && room.mySeat === room.hostSeat
    && room.members.length === 1 && boardBot && supportsBoardBots(room.gameId) ? room.gameId : null;
  if (boardOpeningRoomId && !boardOpening) setBoardOpeningRoomId(null);
  useLayoutEffect(() => {
    if (boardOpening) roomHeadingRef.current?.focus();
    else if (hadBoardOpening.current && waiting) {
      const trigger = boardStartButton.current;
      (trigger && !trigger.disabled ? trigger : roomHeadingRef.current)?.focus();
    }
    hadBoardOpening.current = Boolean(boardOpening);
  }, [boardOpening, waiting]);
  const inviteUrl = room ? `${window.location.origin}${window.location.pathname}?room=${room.code}` : '';
  const result = !pokerPresentation.locked && room && game ? resultMessage(room.gameId, game.view, room.mySeat) : null;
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
  const seatCount = (room?.members.length ?? 0) + (room?.botSeats?.length ?? room?.boardBotSeats?.length ?? 0);
  const computerOnly = room?.members.length === 1 && seatCount > 1;
  const statusText = useMemo(() => {
    if (!room) return '';
    if (room.status === 'waiting') {
      if (room.practiceSeat != null) return '等待开局';
      if (computerOnly) return '等待开局';
      if (seatCount < 2) return (room.gameId === 'texas-holdem' || supportsBoardBots(room.gameId)) && room.mySeat === room.hostSeat ? '等待开局' : '等待好友加入';
      if (room.members.some(member => !member.online)) return '等待好友重新连接';
      if (multiplayer) return '等待准备与房主开局';
      if (me?.ready) return '等待好友准备';
      return '等待双方准备';
    }
    if (room.status === 'paused') return '对局暂停';
    if (room.status === 'finished') return '本局结束';
    return '对局进行中';
  }, [computerOnly, me?.ready, multiplayer, room, seatCount]);

  if (!room) return null;
  const currentRoom = room;
  const isHost = room.mySeat === room.hostSeat;
  const pokerRestart = pokerMatch ? room.pokerRestart : undefined;
  const presentedPokerView = pokerPresentation.frame?.view;
  const showPokerRestart = pokerRestart && (!presentedPokerView || Boolean(pokerRestart.proposal) || room.members.every(({ seat }) =>
    presentedPokerView.players.some((player) => player.seat === seat && player.eliminated)
    && !(presentedPokerView.lastHandResult?.reason === 'showdown' && presentedPokerView.lastHandResult.hands.some((hand) => hand.seat === seat))));
  const waitingPractice = waiting && !practiceLocked && room.members.length === 1 && onPractice && isHost && (
    room.gameId === 'twenty-four' || (supportsBoardBots(room.gameId) && boardBot) || (room.gameId === 'texas-holdem' && room.botSeats?.length)
  ) ? room.gameId : null;
  const enterWaitingPractice = (gameId: PracticeGameId) => void run(async () => {
    const outcome = await client.setRoomPractice('enter');
    if (outcome.ok) onPractice?.(gameId);
  }, true);
  const hostStartLabel = starting ? '正在开局…' : client.connection !== 'online' ? '等待连接恢复' : seatCount < 2 ? (room.gameId === 'texas-holdem' ? '开始游戏' : '等待好友加入')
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
    } catch { setManualCopyValue(value); }
  }

  function openConfirmation(action: NonNullable<typeof confirmAction>, trigger: HTMLElement) {
    confirmTriggerRef.current = trigger;
    setConfirmAction(action);
  }

  function requestReturn(trigger: HTMLElement) {
    if (pendingRef.current || client.connection !== 'online') return;
    if (pokerRestart) openConfirmation('poker-vote', trigger);
    else if (currentRoom.status === 'finished') void run(client.returnToWaiting);
    else openConfirmation('return', trigger);
  }

  async function confirmOperation() {
    if (!confirmAction || confirmAction === 'poker-vote' || pendingRef.current || client.connection !== 'online') return;
    const action = confirmAction;
    pendingRef.current = true;
    setPending(true);
    try {
      const result = action === 'leave' ? await client.leaveRoom() : action === 'return'
        ? await client.returnToWaiting() : await client.submitGameAction({ type: 'resign' });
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
    if (!list || !list.clientHeight) return;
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
  const proposal = pokerRestart?.proposal;
  const voteDisabled = pending || Boolean(availability);
  function voteToRestart(action: PokerRestartCommand['action']) {
    if (!pokerRestart || voteDisabled) return;
    if (action === 'propose') {
      void run(() => client.pokerCommand('poker:restart', { action, round: pokerRestart.round }));
    } else if (proposal) {
      void run(() => client.pokerCommand('poker:restart', { action, proposalId: proposal.id }));
    }
  }
  const voteNotice = pokerRestart?.notice === 'declined' ? '有玩家拒绝' : pokerRestart?.notice === 'cancelled' ? '房主已取消' : null;
  const voteDetail = room.status === 'paused' ? '对局恢复后可继续表决'
    : room.status === 'finished' ? voteNotice ?? '电脑对局已结束'
      : voteNotice ? `${voteNotice}，继续观战` : proposal ? '表决时电脑继续对局' : '电脑继续对局';
  const voteSummary = showPokerRestart ? <>
    <strong role="status">{proposal ? `重开表决 · ${proposal.approvals.length} / ${room.members.length} 已同意` : '真人已全部出局'}</strong>
    <span>{voteDetail}</span>
  </> : undefined;
  let voteControls;
  if (pokerRestart && proposal) {
    voteControls = isHost ? <button className="ui-button" type="button" disabled={voteDisabled} onClick={() => voteToRestart('cancel')}>取消重开</button>
      : proposal.approvals.includes(room.mySeat) ? <button className="ui-button" type="button" disabled>已同意</button>
        : <>
          <button className="ui-button" type="button" disabled={voteDisabled} onClick={() => voteToRestart('reject')}>拒绝</button>
          <button className="ui-button is-primary" type="button" disabled={voteDisabled} onClick={() => voteToRestart('approve')}>同意重开</button>
        </>;
  } else if (pokerRestart) {
    voteControls = isHost ? <button className="ui-button is-primary" type="button" disabled={voteDisabled} onClick={() => voteToRestart('propose')}>
      {room.members.length === 1 ? '返回等待房' : '提议重开'}
    </button> : <button className="ui-button" type="button" disabled>等待房主提议</button>;
  }
  let resultAction = null;
  if (result && multiplayer) {
    resultAction = pokerRestart ? null : (
      <button ref={resultActionRef} className="ui-button is-primary room-top-action" type="button" aria-label="保留邀请码，返回等待房" disabled={pending || client.connection !== 'online'} onClick={(event) => requestReturn(event.currentTarget)}>
        <RotateCcw size={18} aria-hidden="true" /><span>返回等待房</span>
      </button>
    );
  } else if (result) {
    resultAction = boardBot ? (
      <button ref={resultActionRef} className="ui-button is-primary room-top-action" type="button" title="交换阵营后开始新一局"
        disabled={pending || client.connection !== 'online'} onClick={() => void run(() => client.requestRematch(true))}>
        <RotateCcw size={18} aria-hidden="true" /><span>再来一局</span>
      </button>
    ) : room.members.length === 2 ? (
      <button ref={resultActionRef} className={`ui-button room-top-action ${me?.rematchReady ? 'is-ready' : 'is-primary'}`} type="button" aria-pressed={Boolean(me?.rematchReady)} aria-label={`${me?.rematchReady ? '已同意再来一局' : '再来一局'}，同意人数 ${rematchCount}/2`} title="双方确认后自动交换阵营" disabled={client.connection !== 'online'} aria-disabled={pending || undefined} onClick={() => { if (!pending) void run(() => client.requestRematch(!me?.rematchReady)); }}>
        <RotateCcw size={18} aria-hidden="true" /><RoomActionLabel active={Boolean(me?.rematchReady)} idleText="再来一局" activeText="已同意" /><small>{rematchCount}/2</small>
      </button>
    ) : <span className="room-result-wait" title="好友已离开，本房间无法复赛。">无法复赛</span>;
  }
  const heading = (
    <div className="room-heading-title">
      <h1 ref={roomHeadingRef} className={result && !gomokuMatch ? 'sr-only' : undefined} tabIndex={-1}>{gameNames[room.gameId]}</h1>
      {!gomokuMatch && !cardsMatch && !gemMatch && <div ref={resultStatusRef} className="room-result-status" role="status" tabIndex={-1}>{result}</div>}
    </div>
  );
  const resign = (
    <button className="ui-button is-quiet room-top-action is-resign" type="button" onClick={(event) => openConfirmation('resign', event.currentTarget)} disabled={pending || client.connection !== 'online'} aria-label="认输">
      <Flag size={18} /><span>认输</span>
    </button>
  );
  const connectionBadge = <div className={`connection-badge is-${client.connection}`} aria-live="polite">
    {client.connection === 'online' ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{connectionLabel(client.connection)}</span>
  </div>;
  const clockNow = room.status === 'paused' ? anchorServerMs : Math.max(anchorServerMs ?? 0, gameClockNow);
  const remainingSeconds = gomoku?.phase === 'playing' && turnDeadline != null && clockNow != null
    ? Math.max(0, Math.ceil((turnDeadline - clockNow) / 1000)) : null;
  const odds = shownPosition && <GomokuOddsBar {...evaluation} reviewMove={review?.moveCount} />;
  const undoActions = gomoku && !result && <GomokuActions state={gomoku} mySeat={room.mySeat}
    disabled={!canSubmitGameAction} onAction={submitRoomGameAction} resign={resign} mobile={narrowRoom} />;
  function playerRow(seat: number) {
    return gomoku && <GomokuPlayer key={seat} state={gomoku} seat={seat} mine={seat === currentRoom.mySeat}
      member={currentRoom.members.find(member => member.seat === seat)} botLevel={boardBot?.seat === seat ? boardBot.level : undefined}
      mobile={false} running={canPlay} remainingSeconds={remainingSeconds} />;
  }
  function returnLive() {
    selectMove(null);
    recordTrigger.current?.focus({ preventScroll: true });
  }
  function reviewMove(n: number, reveal = false) {
    if (!gomoku) return;
    const prefix = movePrefix(gomoku, n);
    if (prefix !== null) selectMove({ n, prefix, reveal });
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
    placeholder="发一条消息…"
    autoComplete="off"
  />;
  const mobileMatch = gomokuMatch && narrowRoom;
  const mobileResign = mobileMatch && confirmAction === 'resign';
  const tableClass = fourMatch || boardOpening === 'connect-four' ? 'tabletop-shell'
    : reversiMatch || boardOpening === 'reversi' ? 'tabletop-shell reversi-shell'
    : dotsMatch || boardOpening === 'dots-and-boxes' ? 'tabletop-shell dots-shell'
    : wallMatch ? 'tabletop-shell game-table surface-wall'
    : cardsMatch ? 'tabletop-shell game-table surface-cards'
    : gemMatch ? 'tabletop-shell game-table surface-gem' : waiting ? (boardOpening ? '' : 'cloud-waiting')
    : room.gameId === 'texas-holdem' ? 'poker-room' : '';
  const voiceComposer = <RoomVoiceComposer recorder={recorder} player={player} disabled={!voiceAvailable} />;

  return (
    <div className={`room-shell friend-room room-status-${room.status} ${gomokuMatch ? 'gomoku-room' : ''} ${tableClass}`}
      data-mobile={mobileMatch || pokerCompact || undefined} data-compact={compactChat || undefined}
      data-desktop-chat-closed={!compactChat && !desktopChatOpen || undefined}>
      <RoomHeader className="room-topbar friend-room-topbar" titleClass="room-topbar-left" actionsClass="room-utilities" title={
          <button className="brand room-brand-button" type="button" aria-label={waiting ? 'GameHall，离开房间' : 'GameHall，返回等待房'}
            disabled={pending || client.connection !== 'online'}
            onClick={(event) => waiting ? openConfirmation('leave', event.currentTarget) : requestReturn(event.currentTarget)}>
            <BrandMark />
            <strong>{cardsMatch ? '24 点' : tabletopMatch ? gameNames[room.gameId] : 'GameHall'}</strong>
          </button>
      } actions={<>
          {connectionBadge}
          {client.connection === 'offline' && (waiting || chatOpen) &&
            <button type="button" className="ui-button is-quiet room-reconnect" aria-label="重新连接" title="重新连接" onClick={reconnectRoom}>
              <RotateCcw size={16} aria-hidden="true" />
            </button>}
          <button ref={chatButton} className={`ui-button is-quiet ${compactChat ? 'room-compact-chat-toggle' : 'room-chat-toggle'}`} type="button"
            aria-label={chatLabel} title={chatCloseHint ?? chatLabel} aria-controls="room-chat" aria-expanded={messagesVisible}
            aria-disabled={Boolean(chatCloseHint) || undefined}
            aria-description={chatCloseHint ?? (!messagesVisible && chatUnread ? '有未读消息' : undefined)} onClick={toggleChat}>
            {compactChat && chatOpen ? <ArrowLeft size={17} aria-hidden="true" /> : <MessageCircle size={compactChat ? 17 : 18} aria-hidden="true" />}
            {compactChat && <span>{chatOpen ? '返回' : '消息'}</span>}
            {!messagesVisible && chatUnread && <i className="room-message-unread" aria-hidden="true" />}
          </button>
          <RoomOptions gameId={room.gameId} inviteCode={waiting ? undefined : room.code} canLeave={!pending && client.connection === 'online'}
            onLeave={waiting ? (trigger) => openConfirmation('leave', trigger) : undefined} />
          {!waiting && <button className="ui-button is-quiet room-return-trigger" type="button" aria-label="返回等待房" title="返回等待房"
            disabled={pending || client.connection !== 'online'} onClick={(event) => requestReturn(event.currentTarget)}><ArrowLeft size={18} aria-hidden="true" /></button>}
      </>} />
      <RoomMessagePreview notices={notices} />

      <main className="room-layout" data-chat-open={chatOpen || undefined}>
        <section className={`room-main ${!waiting && !gomokuMatch && !pokerMatch && !tabletopMatch ? 'room-other-game' : ''}`} inert={chatOpen} aria-hidden={chatOpen || undefined}
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing || confirmAction) return;
            if (boardOpening && !pendingRef.current) setBoardOpeningRoomId(null);
            else if (tab === 'record') closeRecord();
            else if (review) returnLive();
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}>
          {tabletopMatch && <div className="sr-only">{heading}</div>}
          {!gomokuMatch && !waiting && !pokerMatch && !tabletopMatch && <div className="room-game-heading room-heading">
            {heading}
            <div className="room-top-actions">{result ? resultAction : (room.status === 'active' || room.status === 'paused') && resign}</div>
          </div>}
          {!gomokuMatch && !pokerMatch && !waiting && !tabletopMatch && <div className="active-seats" aria-label="座位">
            {multiplayer ? room.members.map(member => <PlayerCard key={member.seat} member={member} mine={member.seat === room.mySeat} host={member.seat === room.hostSeat} playing />) : <>
              <PlayerCard member={me} mine playing />
              <PlayerCard member={opponent} botLevel={boardBot?.level} mine={false} playing />
            </>}
          </div>}

          {!waiting && pauseBanner}

          {boardOpening && boardBot ? <BoardRoomOpening gameId={boardOpening} initialLevel={boardBot.level}
            online={client.connection === 'online'} busy={pending} headingRef={roomHeadingRef}
            onBack={() => setBoardOpeningRoomId(null)} onStart={(setup) => void run(() => client.startRoom(setup), true)} />
            : waiting && <WaitingRoomCard key={room.roomId} room={room} title={statusText} headingRef={roomHeadingRef}
            notice={copiedTarget === 'code' ? '邀请码已复制' : client.creationNotice}
            controls={room.gameId === 'texas-holdem' && isHost && client.pokerCommand ? {
              kind: 'poker',
              disabled: pending || practiceLocked || client.connection !== 'online',
              setBot: (seat, level) => void run(() => client.pokerCommand('poker:bot:set', { seat, level })),
            } : supportsBoardBots(room.gameId) && isHost ? {
              kind: 'board',
              disabled: pending || practiceLocked || client.connection !== 'online',
              setBot: (seat, occupied) => void run(() => client.setBoardBot(seat, occupied ? 'easy' : null)),
            } : undefined}
            invite={waitingInvite} action={practiceLocked ?
              room.practiceSeat === room.mySeat ? <button className="ui-button ready-button" type="button" disabled={pending || client.connection !== 'online'}
                onClick={() => void run(() => client.setRoomPractice('exit'))}>返回等待房</button>
                : <button className="ui-button ready-button" type="button" disabled>等待对方返回</button>
              : waitingPractice ? <button className="ui-button ready-button" type="button" disabled={pending || client.connection !== 'online'}
                onClick={() => enterWaitingPractice(waitingPractice)}>
                {pending ? <LoaderCircle className="spin" size={18} /> : <Check size={18} aria-hidden="true" />}
                {waitingPractice === 'twenty-four' ? '单人练习' : '开始游戏'}
              </button>
              : multiplayer && isHost
              ? <button className="ui-button ready-button" type="button" disabled={pending || seatCount < 2 || hostStartLabel !== '开始游戏'} onClick={() => void run(client.startRoom, true)}>
                {pending ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}{hostStartLabel}
              </button>
              : <button className="ui-button ready-button" type="button" ref={boardBot ? boardStartButton : undefined} aria-pressed={boardBot ? undefined : Boolean(me?.ready)}
                  disabled={pending || seatCount < 2 || (!multiplayer && !boardBot && !opponent?.online) || client.connection !== 'online'}
                  onClick={() => {
                    if (boardBot) setBoardOpeningRoomId(room.roomId);
                    else void run(() => client.setReady(!me?.ready));
                  }}>
                {pending ? <LoaderCircle className="spin" size={18} /> : <Check size={18} />}
                {boardBot ? '开始游戏' : <RoomActionLabel active={Boolean(me?.ready)} idleText="准备" activeText="取消准备" />}
              </button>} />}

          {game && room.status !== 'waiting' && (
            <div key={gomokuMatch ? 'gomoku-table' : room.roomId} className="game-stage">
              {gemMatch && <SplendorGame key={room.roomId} result={result} actions={result ? resultAction : resign} statusRef={resultStatusRef}
                state={game.view as SplendorView} mySeat={room.mySeat} active={canSubmitGameAction} members={room.members} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {room.gameId === 'gomoku' && <GomokuGame statusRef={resultStatusRef} table={{
                matchId: room.roomId, heading, result,
                review: review ? { position: review, onReturn: returnLive } : null,
                layout: {
                  recordControl: gomoku &&
                    <button type="button" className="gomoku-live-link gomoku-record-trigger" ref={recordTrigger}
                      aria-controls="gomoku-record" aria-expanded={tab === 'record'}
                      onClick={() => tab === 'record' ? closeRecord() : setTab('record')}>
                      <span>记录 {gomoku.moveCount} 手</span><ChevronDown size={16} aria-hidden="true" />
                    </button>,
                  recordPanel: gomoku && <div className="gomoku-record-dock" data-open={tab === 'record' || undefined}>
                    <section id="gomoku-record" className="gomoku-record" aria-label="落子记录"
                      hidden={tab !== 'record'} inert={tab !== 'record'}
                      onFocusCapture={event => {
                        if (event.target instanceof HTMLElement) recordFocus.current = event.target;
                      }}
                      onBlurCapture={event => {
                        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) recordFocus.current = null;
                      }}>
                      <header><h2>落子记录</h2><button type="button" className="ui-button is-quiet" ref={recordClose} aria-label="关闭落子记录" onClick={closeRecord}><X size={18} /></button></header>
                      <GomokuLedger key={tableKey} state={gomoku} selected={review?.moveCount ?? null} visible={tab === 'record'}
                        continuousReview={selected?.reveal ? 'reveal' : 'retain'} onLive={returnLive} onSelect={reviewMove} />
                    </section>
                  </div>,
                  reviewSteps: review && gomoku && <>
                    <button type="button" className="gomoku-live-link gomoku-review-step" aria-label="上一手" title="上一手"
                      disabled={movePrefix(gomoku, review.moveCount - 1) === null} onClick={() => reviewMove(review.moveCount - 1, true)}><ChevronLeft size={17} /></button>
                    <button type="button" className="gomoku-live-link gomoku-review-step" aria-label="下一手" title="下一手"
                      disabled={review.moveCount >= gomoku.moveCount} onClick={() => reviewMove(review.moveCount + 1, true)}><ChevronRight size={17} /></button>
                  </>,
                  players: gomoku && <section className="gomoku-room-players" aria-label="对局双方">
                    {[gomoku.blackPlayer, 1 - gomoku.blackPlayer].map(playerRow)}
                  </section>,
                  actions: <footer className="gomoku-room-footer">
                    {odds}
                    {result ? <div className="gomoku-actions is-result">{resultAction}</div> : undoActions}
                  </footer>,
                },
              }} state={game.view as GomokuState} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending} />}
              {fourMatch && <ConnectFourGame state={game.view as ConnectFourState} mySeat={requireBinaryPlayer(room.mySeat)}
                active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending}
                myName={me?.nickname} opponentName={opponent?.nickname} opponentLabel={boardBot ? '电脑' : '好友'}
                opponentDetail={boardBot ? difficultyNames[boardBot.level] : opponent && !opponent.online ? '离线' : undefined}
                actions={result ? resultAction : resign} />}
              {reversiMatch && <ReversiGame state={game.view as ReversiState} mySeat={requireBinaryPlayer(room.mySeat)}
                active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending}
                myName={me?.nickname} opponentName={opponent?.nickname} opponentLabel={boardBot ? '电脑' : '好友'}
                opponentDetail={boardBot ? difficultyNames[boardBot.level] : opponent && !opponent.online ? '离线' : undefined}
                actions={result ? resultAction : resign} />}
              {dotsMatch && <DotsAndBoxesGame state={game.view as DotsAndBoxesState} mySeat={requireBinaryPlayer(room.mySeat)}
                active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending}
                myName={me?.nickname} opponentName={opponent?.nickname} opponentLabel={boardBot ? '电脑' : '好友'}
                opponentDetail={boardBot ? difficultyNames[boardBot.level] : opponent && !opponent.online ? '离线' : undefined}
                actions={result ? resultAction : resign} />}
              {wallMatch && <QuoridorGame state={game.view as QuoridorView} mySeat={requireBinaryPlayer(room.mySeat)}
                active={canSubmitGameAction} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending}
                myName={me?.nickname} opponentName={opponent?.nickname} actions={result ? resultAction : resign} />}
              {cardsMatch && <TwentyFourGame result={result} statusRef={resultStatusRef} state={game.view as TwentyFourView} mySeat={requireBinaryPlayer(room.mySeat)} active={canSubmitGameAction} serverNowMs={clockNow ?? gameClockNow} onAction={submitRoomGameAction}
                opponentName={opponent?.nickname} availability={availability} actionPending={gameActionPending} actions={result ? resultAction : resign} />}
              {room.gameId === 'texas-holdem' && <TexasHoldemGame snapshotVersion={pokerPresentation.frame?.version ?? game.version} state={pokerPresentation.frame?.view ?? game.view as TexasHoldemView} mySeat={room.mySeat}
                active={canSubmitGameAction && game.version === room.version} members={room.members} botSeats={room.botSeats} onAction={submitRoomGameAction} availability={availability} actionPending={gameActionPending}
                onFinishPayout={pokerPresentation.finishPayout} sequencePresentation={pokerPresentation.frame ?? pokerPresentation.stable}
                title={<h1 ref={roomHeadingRef} tabIndex={-1}>{gameNames[room.gameId]}</h1>}
                spectatorSummary={voteSummary} spectatorControls={showPokerRestart && confirmAction !== 'poker-vote' ? voteControls : undefined}
                resultStatus={result && !pokerRestart ? <>
                  <div ref={resultStatusRef} className="room-result-status sr-only" role="status" tabIndex={-1}>{result}</div>
                  <span className="poker-final-result" title={result} aria-hidden="true">{result}</span>
                </> : undefined} resultControls={resultAction} />}
            </div>
          )}
        </section>

        <aside ref={sidebarRef} className="room-sidebar" aria-label="房间消息栏"
          id="room-chat"
          hidden={compactChat && !chatOpen}
          inert={!messagesVisible}
          aria-hidden={!messagesVisible || undefined}
          onKeyDown={(event) => {
            if (messagesVisible && event.key === 'Escape' && !event.nativeEvent.isComposing && !confirmAction) {
              event.preventDefault();
              closeChat();
            }
          }}>
          <section aria-label="房间消息" className="room-messages-panel">
            <div className="room-chat-heading">
              <MessageCircle size={19} aria-hidden="true" />
              <h2>房间消息</h2>
            </div>
            <div className="message-list" ref={bindMessageList} onScroll={handleMessageScroll} role="log" tabIndex={0} aria-live="polite" aria-label="房间消息记录">
              {client.messages.length === 0 && <p className="message-empty"><span aria-hidden="true"><MessageCircle size={22} /></span>暂无消息</p>}
              {client.messages.map((message) => (
                <article className={`room-message ${(message.isMine ?? (!multiplayer && message.seat === room.mySeat)) ? 'is-mine' : 'is-theirs'}`} key={message.messageId}>
                  <div><strong>{(message.isMine ?? (!multiplayer && message.seat === room.mySeat)) ? '你' : message.nickname}</strong><time>{messageTime(message.sentAtMs)}</time></div>
                  {message.voice ? <VoiceMessageButton messageId={message.messageId} durationMs={message.voice.durationMs} player={player} disabled={!voiceAvailable} />
                    : <p>{message.content}</p>}
                </article>
              ))}
            </div>
            <form className="message-composer" onSubmit={(event) => { event.preventDefault(); if (!composingMessage.current && messageDraft.trim()) void sendMessage(messageDraft, messageDraft); }}>
              <label htmlFor="room-message-input">发一条消息</label>
              <div>
                <GomokuReactions choices={quickMessages} disabled={pending || client.connection !== 'online'} send={message => void sendMessage(message)} />
                {voiceComposer}
                <div className="room-message-input">
                  {messageInput}
                  {draftLength >= 90 && <span className="room-message-count" aria-hidden="true">{draftLength} / 100</span>}
                </div>
                <button className="ui-button is-primary" type="submit" disabled={pending || client.connection !== 'online' || messageDraft.trim().length === 0} aria-label="发送消息"><Send size={16} /></button>
              </div>
              <small className={draftLength >= 90 ? 'near-limit' : undefined} aria-live="polite">{draftLength} / 100</small>
            </form>
          </section>
        </aside>
      </main>

      {client.error && <div className="command-toast" role="alert"><strong>{client.error.message}</strong><button className="ui-button" type="button" onClick={client.clearError}>知道了</button></div>}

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
            <h2 id="confirm-title">{confirmAction === 'poker-vote' ? '重开表决' : confirmAction === 'return' ? '结束本局并返回等待房？'
              : confirmAction === 'leave' ? '确认离开房间？' : mobileResign ? '认输并结束本局？' : '确认认输？'}</h2>
            <p id="confirm-description">
              {confirmAction === 'poker-vote' ? proposal
                ? `${proposal.approvals.length} / ${room.members.length} 位真人已同意。${voteDetail}。`
                : isHost ? '发起后，所有真人同意即可回到原等待房。' : '等房主提议后，你可以同意或拒绝重开。'
                : confirmAction === 'return'
                  ? multiplayer ? '本局将中止，不计胜负。所有成员回到原等待房。' : '本局将判你负。所有成员回到原等待房。'
                  : confirmAction === 'leave'
                    ? multiplayer ? '你将返回大厅。房主离开后，房主身份交给其他在线成员。' : '你将返回大厅。房主离开等待房会关闭房间。'
                    : mobileResign ? '确认后，本局将判对方获胜。' : multiplayer ? '本局会立即中止，不计胜负。你仍可在房间查看结算。'
                      : '本局会立即结束并判对手获胜。你仍会留在房间查看结算，并可申请复赛。'}
            </p>
            <div className="ui-dialog-actions">
              <button className="ui-button" ref={cancelButtonRef} type="button" onClick={() => setConfirmAction(null)} disabled={pending}>{mobileResign ? '继续对局' : confirmAction === 'poker-vote' ? '关闭' : '再想想'}</button>
              {confirmAction === 'poker-vote' ? voteControls : <button className="ui-button is-danger" type="button" onClick={() => void confirmOperation()} disabled={pending || client.connection !== 'online'}>
                {pending ? <LoaderCircle className="spin" size={17} /> : confirmAction === 'leave' ? <LogOut size={17} /> : <Flag size={17} />}
                {confirmAction === 'leave' ? '确认离开' : confirmAction === 'return' ? '确认返回等待房' : '确认认输'}
              </button>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
