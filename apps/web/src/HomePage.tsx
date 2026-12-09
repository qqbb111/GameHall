import { ArrowRight, BookOpen, Clock, LoaderCircle, LogIn, Users, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { GameId } from '@gamehall/protocol';
import { BrandMark } from './BrandMark';
import { readRememberedNickname } from './client-preferences';
import type { GameHallClient } from './gamehall-client';
import { readLightsOutHomeAttempt } from './lights-out-progress';
import { isLocalPuzzle, lobbyGames, type LobbyGameId } from './lobby-games';
import type { PointCloudControl } from './LobbyPointCloud';
import { copyDeparture, copyEntrance, sceneDuration, settledCopy, type CopyFrame } from './lobby-transition';
import { parseRoomCodeInput, removeRoomQueryFromAddress } from './room-code';
import { readSokobanHomeAttempt } from './sokoban-progress';
import type { PracticeGameId } from './solo-navigation';
import './lobby.css';

const PointCloud = lazy<ComponentType<{ game: LobbyGameId; ref?: Ref<PointCloudControl> }>>(
  () => import('./LobbyPointCloud').catch(() => ({ default: () => null })),
);
const nicknameSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const nicknameErrorText = '昵称请填写 1–16 个可显示字符';
const codeErrorText = '请输入完整的 6 位邀请码';
const gameNavColumns = 5;

type RoomAction = { kind: 'create'; gameId: GameId; nickname: string } | { kind: 'join'; roomCode: string; nickname: string };
type HomeDialog = 'rules' | 'join';
type VisibleCopy = { index: number; frames: CopyFrame[] };
type SceneSelection = { index: number; from: VisibleCopy | null; changed: boolean };

function validNickname(value: string) {
  const length = [...nicknameSegmenter.segment(value.trim())].length;
  return length >= 1 && length <= 16;
}

function entryLabel(id: LobbyGameId): string {
  if (id === 'sokoban') return readSokobanHomeAttempt().kind === 'saved' ? '继续游戏' : '开始游戏';
  if (id === 'lights-out') return readLightsOutHomeAttempt().kind === 'saved' ? '继续游戏' : '开始游戏';
  return '进入游戏';
}

function GameMeta({ game }: { game: (typeof lobbyGames)[number] }) {
  return <div className="game-meta">
    <span><Users className="icon" aria-hidden="true" />{game.players}</span>
    <span><Clock className="icon" aria-hidden="true" />{game.time}</span>
  </div>;
}

function GameCopy({ index, outgoing, ref }: { index: number; outgoing?: boolean; ref: Ref<HTMLDivElement> }) {
  const game = lobbyGames[index]!;
  return <div className="game-copy-layer" ref={ref} aria-hidden={outgoing} inert={outgoing}>
    <div className="game-category">
      <span className="game-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
      <span className="category-divider" aria-hidden="true" />
      <span>{game.category}</span>
    </div>
    <div className="game-description" aria-live={outgoing ? undefined : 'polite'} aria-atomic={outgoing ? undefined : true}>
      <h1 tabIndex={outgoing ? undefined : -1} className={game.id === 'twenty-four' ? 'mixed-title' : undefined}>{game.name}</h1>
      <p>{game.description}</p>
      <GameMeta game={game} />
    </div>
  </div>;
}

function copyParts(layer: HTMLDivElement | null) {
  return [...(layer?.querySelectorAll<HTMLElement>('.game-category, .game-description > *') ?? [])];
}

function drawCopy(parts: HTMLElement[], frames: CopyFrame[]) {
  parts.forEach((part, i) => {
    const { y, opacity } = frames[i]!;
    part.style.transform = y ? 'translateY(' + y + 'px)' : '';
    part.style.opacity = String(opacity);
  });
}

function ConnectingNotice() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 1_200);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <span role="status">正在连接实时服务</span> : null;
}

export function HomePage({ client, onPractice, onFriendEntry, initialGame = 'gomoku', onSelectGame }: {
  client: GameHallClient;
  onPractice?: (gameId: PracticeGameId, origin?: string) => void;
  onFriendEntry?: (origin: string) => void;
  initialGame?: LobbyGameId;
  onSelectGame?: (gameId: LobbyGameId) => void;
}) {
  const [selection, setSelection] = useState<SceneSelection>(() => ({
    index: lobbyGames.findIndex((game) => game.id === initialGame),
    from: null,
    changed: false,
  }));
  const selected = selection.index;
  const selectedRef = useRef(selected);
  const visibleCopy = useRef<VisibleCopy | null>({ index: selected, frames: settledCopy() });
  const cloud = useRef<PointCloudControl>(null);
  const incomingCopy = useRef<HTMLDivElement>(null);
  const outgoingCopy = useRef<HTMLDivElement>(null);
  const departing = selection.from?.index === selected ? null : selection.from;
  const game = lobbyGames[selected]!;
  const local = isLocalPuzzle(game.id);
  const [nickname, setNickname] = useState(readRememberedNickname);
  const [roomCodeDraft, setRoomCodeDraft] = useState<string | null>(null);
  const roomCode = roomCodeDraft ?? (parseRoomCodeInput(window.location.search) || client.session?.reconnectableRoomCode || '');
  const [nicknameError, setNicknameError] = useState(false);
  const [joinError, setJoinError] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [pending, setPending] = useState<RoomAction['kind'] | null>(null);
  const [dialog, setDialog] = useState<HomeDialog | null>(null);
  const lobby = useRef<HTMLDivElement>(null);
  const gameNav = useRef<HTMLElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const joinNicknameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDivElement>(null);
  const modalTrigger = useRef<HTMLElement | null>(null);
  const pendingRequest = useRef(false);
  const composing = useRef(false);
  const online = client.connection === 'online';
  const roomClosed = online && client.error?.event === 'room:closed' ? client.error.message : null;

  useLayoutEffect(() => {
    if (!selection.changed) return;
    const incoming = copyParts(incomingCopy.current);
    const outgoing = copyParts(outgoingCopy.current);
    const returning = selection.from?.index === selected ? selection.from.frames : undefined;
    const update = (elapsed: number) => {
      const arrival = copyEntrance(elapsed, returning);
      drawCopy(incoming, arrival);
      const departure = departing && copyDeparture(elapsed, departing.frames);
      if (departure) drawCopy(outgoing, departure);
      visibleCopy.current = arrival.some((part) => part.opacity > 0) ? { index: selected, frames: arrival }
        : departing && departure?.some((part) => part.opacity > 0) ? { index: departing.index, frames: departure }
          : null;
    };
    if (cloud.current) {
      update(0);
      cloud.current.select(game.id, { startedAt: performance.now(), update });
    } else update(sceneDuration);
  }, [selection, selected, game.id, departing]);

  const dialogOpen = dialog !== null;
  useLayoutEffect(() => {
    if (!dialogOpen) return;
    const scrollRoot = (document.scrollingElement ?? document.documentElement) as HTMLElement;
    const scrollTop = scrollRoot.scrollTop;
    const scrollLeft = scrollRoot.scrollLeft;
    const stableGutter = getComputedStyle(document.documentElement).scrollbarGutter?.includes('stable');
    const layoutWidth = document.documentElement.clientWidth;
    const gutter = !stableGutter && layoutWidth > 0 ? Math.max(0, window.innerWidth - layoutWidth) : 0;
    const background = lobby.current;
    if (gutter > 0) scrollRoot.style.setProperty('--lobby-scroll-gutter', gutter + 'px');
    scrollRoot.setAttribute('data-lobby-scroll-locked', '');
    background?.setAttribute('inert', '');
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing && !composing.current && !pendingRequest.current) {
        event.preventDefault();
        setDialog(null);
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])];
      const first = focusable[0] ?? modal.current;
      const last = focusable.at(-1) ?? modal.current;
      if (!focusable.includes(document.activeElement as HTMLElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      scrollRoot.removeAttribute('data-lobby-scroll-locked');
      if (gutter > 0) scrollRoot.style.removeProperty('--lobby-scroll-gutter');
      if (scrollRoot.scrollTop !== scrollTop) scrollRoot.scrollTop = scrollTop;
      if (scrollRoot.scrollLeft !== scrollLeft) scrollRoot.scrollLeft = scrollLeft;
      background?.removeAttribute('inert');
      composing.current = false;
      if (modalTrigger.current?.isConnected) modalTrigger.current.focus({ preventScroll: true });
    };
  }, [dialogOpen]);

  useLayoutEffect(() => {
    if (dialog) modal.current?.querySelector<HTMLElement>('[data-dialog-initial]')?.focus({ preventScroll: true });
  }, [dialog]);

  useEffect(() => {
    if (pending === 'join') modal.current?.focus({ preventScroll: true });
    else if (roomError && document.activeElement === modal.current) {
      (modal.current?.querySelector<HTMLElement>('button[type="submit"]:not(:disabled)')
        ?? modal.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
    }
  }, [pending, roomError]);

  function updateNickname(value: string) {
    setNickname(value);
    setNicknameError(false);
  }

  function openDialog(next: HomeDialog, origin: HTMLElement) {
    if (pendingRequest.current || composing.current) return;
    cloud.current?.settle();
    modalTrigger.current = origin;
    setRoomError(null);
    setJoinError(false);
    setDialog(next);
  }

  function selectGame(index: number) {
    if (pendingRequest.current || index === selectedRef.current) return;
    selectedRef.current = index;
    setSelection({ index, from: visibleCopy.current, changed: true });
    setRoomError(null);
    onSelectGame?.(lobbyGames[index]!.id);
  }

  const onLobbyKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.isComposing || event.keyCode === 229 || composing.current || dialog || pendingRequest.current) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;

    if (event.key === 'Enter') {
      const onPage = target === document || target === document.body || target === document.documentElement;
      if (!onPage && !(target instanceof Element && target.matches('.game-link[aria-current], .game-description h1'))) return;
      event.preventDefault();
      if (!event.repeat) playButton.current?.click();
      return;
    }

    const current = selectedRef.current;
    const column = current % gameNavColumns;
    let next = current;
    switch (event.key) {
      case 'ArrowLeft': if (column > 0) next--; break;
      case 'ArrowRight': if (column + 1 < gameNavColumns && current + 1 < lobbyGames.length) next++; break;
      case 'ArrowUp': if (current >= gameNavColumns) next -= gameNavColumns; break;
      case 'ArrowDown': if (current + gameNavColumns < lobbyGames.length) next += gameNavColumns; break;
      default: return;
    }
    event.preventDefault();
    selectGame(next);
    gameNav.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onLobbyKey(event);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  function enterGame() {
    if (pendingRequest.current || composing.current) return;
    cloud.current?.settle();
    if (isLocalPuzzle(game.id)) {
      onPractice?.(game.id, 'card:' + game.id);
    } else if (online) {
      if (!validNickname(nickname)) {
        setNicknameError(true);
        nicknameInput.current?.focus();
        return;
      }
      void submitRoom({ kind: 'create', gameId: game.id, nickname: nickname.trim() });
    }
  }

  function confirmJoin() {
    if (pendingRequest.current || !online || composing.current) return;
    const code = parseRoomCodeInput(roomCode);
    const invalidNickname = !validNickname(nickname);
    setNicknameError(invalidNickname);
    setJoinError(code.length !== 6);
    if (invalidNickname) joinNicknameInput.current?.focus();
    else if (code.length !== 6) codeInput.current?.focus();
    else void submitRoom({ kind: 'join', roomCode: code, nickname: nickname.trim() });
  }

  async function submitRoom(action: RoomAction) {
    if (pendingRequest.current || !online || composing.current) return;
    pendingRequest.current = true;
    setPending(action.kind);
    setRoomError(null);
    onFriendEntry?.(action.kind === 'join' ? 'join' : 'create:' + action.gameId);
    try {
      const result = await (action.kind === 'join'
        ? client.joinRoom(action.nickname, action.roomCode)
        : client.createRoom(action.nickname, action.gameId));
      if (result.ok) {
        removeRoomQueryFromAddress();
        setDialog(null);
      } else setRoomError(result.error.message);
    } catch {
      setRoomError('连接异常，请重试');
    } finally {
      pendingRequest.current = false;
      setPending(null);
    }
  }

  const label = entryLabel(game.id);
  const joinPending = pending === 'join';
  const announceConnection = client.connection === 'offline' && (client.error?.message ?? '实时服务连接中断');
  const nicknameEvents = {
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: () => { composing.current = false; },
  };

  return <>
    <div className="point-lobby" ref={lobby}>
      <header className="top-bar">
        <div className="lobby-brand" aria-label="GameHall 游戏大厅">
          <BrandMark />
          <span>GameHall</span>
        </div>
        <div className="room-tools">
          <div className="connection">
            {client.connection === 'connecting' && <ConnectingNotice />}
            {online && <><i aria-hidden="true" /><span>实时服务在线</span></>}
            {client.connection === 'offline' && <button className="status-action" type="button" onClick={() => client.reconnect()}>重新连接</button>}
          </div>
          <input className="nickname" ref={nicknameInput} aria-label="玩家昵称" autoComplete="nickname" maxLength={256}
            placeholder="玩家昵称" value={nickname} aria-invalid={!dialog && nicknameError}
            aria-describedby={!dialog && nicknameError ? 'lobby-feedback' : undefined}
            onChange={(event) => updateNickname(event.target.value)} {...nicknameEvents} />
          <button className="button join-button" type="button" data-friend-origin="join" aria-haspopup="dialog"
            aria-disabled={pending !== null || undefined} onClick={(event) => openDialog('join', event.currentTarget)}>
            <LogIn className="icon" aria-hidden="true" />加入房间
          </button>
        </div>
      </header>

      <main className="lobby-main" id="top">
        <section className="stage" aria-label="当前游戏">
          <div className="stage-copy">
            <div className="game-copy-stack">
              <GameCopy index={selected} ref={incomingCopy} />
              {departing && <GameCopy index={departing.index} outgoing ref={outgoingCopy} />}
            </div>
            <div className="game-actions">
              <button ref={playButton} className="button primary play-button" type="button" aria-label={label + '：' + game.name}
                disabled={!local && !online} aria-disabled={pending !== null || undefined} aria-busy={pending === 'create' || undefined}
                data-practice-game={local ? game.id : undefined} data-practice-origin={local ? 'card:' + game.id : undefined}
                data-friend-origin={!local ? 'create:' + game.id : undefined} onClick={enterGame}>
                {pending === 'create' ? '正在入房' : label}
                {pending === 'create' ? <LoaderCircle className="icon spin" aria-hidden="true" /> : <ArrowRight className="icon" aria-hidden="true" />}
              </button>
              <button className="button rules-button" type="button" aria-label={'查看' + game.name + '玩法规则'} aria-haspopup="dialog"
                aria-disabled={pending !== null || undefined} onClick={(event) => openDialog('rules', event.currentTarget)}>
                <BookOpen className="icon" aria-hidden="true" />玩法规则
              </button>
            </div>
            <div className="stage-feedback" id="lobby-feedback">
              {!dialog && (nicknameError ? <span role="alert">{nicknameErrorText}</span>
                : roomError ? <span role="alert">{roomError}</span>
                  : pending === 'create' ? <span className="sr-only" role="status">正在入房</span>
                    : announceConnection ? <span role="status">{announceConnection}</span>
                      : roomClosed && <><span role="status">{roomClosed}</span>
                        <button className="status-action" type="button" onClick={client.clearError}>知道了</button></>)}
            </div>
          </div>
          <div className="stage-art">
            <Suspense fallback={null}><PointCloud game={game.id} ref={cloud} /></Suspense>
          </div>
        </section>

        <nav ref={gameNav} className="game-nav" aria-label="选择游戏">
          {lobbyGames.map((option, index) => <button className="game-link" key={option.id} type="button"
            tabIndex={index === selected ? 0 : -1} aria-current={index === selected ? 'true' : undefined} aria-disabled={pending !== null || undefined}
            onClick={() => selectGame(index)}><span>{option.name}</span></button>)}
        </nav>
      </main>
    </div>

    {dialog && createPortal(<div className="point-lobby-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !pendingRequest.current) setDialog(null);
    }}>
      <div ref={modal} className="sheet" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="home-dialog-title">
        <div className="sheet-inner">
          <header className="sheet-heading">
            <h2 id="home-dialog-title">{dialog === 'rules' ? game.name + ' · 玩法规则' : '加入房间'}</h2>
            <button type="button" className="icon-button" disabled={joinPending}
              onClick={() => setDialog(null)} aria-label={dialog === 'rules' ? '关闭玩法规则' : '关闭加入房间'}
              data-dialog-initial={dialog === 'rules' ? '' : undefined}>
              <X className="icon" aria-hidden="true" />
            </button>
          </header>
          {dialog === 'rules' && <>
            <p className="sheet-copy">{game.rules}</p>
            <div className="sheet-meta"><GameMeta game={game} /></div>
          </>}
          {dialog === 'join' && <form className="join-form" aria-label="加入好友房" onSubmit={(event) => {
            event.preventDefault();
            confirmJoin();
          }}>
            <label htmlFor="join-nickname">玩家昵称</label>
            <input ref={joinNicknameInput} id="join-nickname" value={nickname} placeholder="输入昵称" autoComplete="nickname" maxLength={256}
              disabled={joinPending} aria-invalid={nicknameError}
              aria-describedby={nicknameError ? 'join-nickname-error' : undefined}
              data-dialog-initial={!validNickname(nickname) ? '' : undefined}
              onChange={(event) => updateNickname(event.target.value)} {...nicknameEvents} />
            <div className="field-feedback" id="join-nickname-error">{nicknameError && <span role="alert">{nicknameErrorText}</span>}</div>
            <label htmlFor="join-code">房间邀请码</label>
            <input ref={codeInput} id="join-code" value={roomCode} placeholder="邀请码或邀请链接" autoCapitalize="characters" spellCheck={false}
              disabled={joinPending} aria-invalid={joinError} aria-describedby={joinError ? 'join-code-error' : undefined}
              data-dialog-initial={validNickname(nickname) ? '' : undefined}
              onChange={(event) => {
                setRoomCodeDraft(composing.current ? event.target.value : parseRoomCodeInput(event.target.value));
                setJoinError(false);
              }}
              onCompositionStart={nicknameEvents.onCompositionStart}
              onCompositionEnd={(event) => {
                composing.current = false;
                setRoomCodeDraft(parseRoomCodeInput(event.currentTarget.value));
              }} />
            <div className="field-feedback" id="join-code-error">{joinError && <span role="alert">{codeErrorText}</span>}</div>
            <div className="form-hint">
              {joinPending ? <span role="status">正在入房</span>
                : client.connection === 'offline' ? <>
                    <span role="status">{announceConnection}</span>
                    <button className="status-action" type="button" onClick={() => client.reconnect()}>重新连接</button>
                  </> : roomError ? <span role="alert">{roomError}</span>
                    : client.connection === 'connecting' && <ConnectingNotice />}
            </div>
            <button className="button primary sheet-action" type="submit" disabled={joinPending || !online}>
              {joinPending ? '正在入房' : '确认加入'}<ArrowRight className="icon" aria-hidden="true" />
            </button>
          </form>}
        </div>
      </div>
    </div>, document.body)}
  </>;
}
