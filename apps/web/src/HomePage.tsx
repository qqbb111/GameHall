import { BookOpen, LoaderCircle, LogIn, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GameId } from '@gamehall/protocol';
import { BrandMark } from './BrandMark';
import { readRememberedNickname } from './client-preferences';
import { GameArtwork } from './GameArtwork';
import type { GameHallClient } from './gamehall-client';
import { games } from './games';
import { readLightsOutHomeAttempt } from './lights-out-progress';
import { parseRoomCodeInput, removeRoomQueryFromAddress } from './room-code';
import { readSokobanHomeAttempt } from './sokoban-progress';
import type { PracticeGameId } from './solo-navigation';
import { ThemeToggle } from './Theme';
import './lobby.css';

type LocalPuzzleId = 'sokoban' | 'lights-out';
type LobbyCard = {
  id: GameId | LocalPuzzleId;
  name: string;
  meta: string;
  rules: string;
  practice?: PracticeGameId;
};

const cards: LobbyCard[] = [
  ...(['gomoku', 'texas-holdem', 'connect-four', 'splendor', 'reversi', 'dots-and-boxes', 'twenty-four', 'quoridor'] as const).map((id) => {
    const game = games.find((entry) => entry.id === id)!;
    const name = id === 'twenty-four' ? '24 点' : game.name;
    const meta = id === 'twenty-four' ? '算式解谜 · 练习与抢答'
      : id === 'texas-holdem' ? '2–8 人 · 单桌锦标赛'
      : `${game.players} · 约 ${game.duration}`;
    const rules = id === 'twenty-four' ? `${game.rules} 单人可做 10 题练习或参加 60 秒挑战。` : game.rules!;
    const card = { id, name, meta, rules };
    return id === 'splendor' || id === 'quoridor' ? card : { ...card, practice: id };
  }),
  { id: 'sokoban', name: '推箱子', meta: '解谜 · 10 关', practice: 'sokoban',
    rules: '把所有箱子推到目标位置即可过关。每次只能推动一个箱子，不能穿墙。' },
  { id: 'lights-out', name: '连灯解谜', meta: '解谜 · 12 关', practice: 'lights-out',
    rules: '点击一格会翻转该格和它上下左右相邻灯的状态。所有灯熄灭时通关。' },
];
const upcoming = games.filter((game) => game.status === 'soon');
const nicknameSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

type RoomAction = { kind: 'create'; gameId: GameId; nickname: string } | { kind: 'join'; roomCode: string; nickname: string };
type HomeDialog = { kind: 'rules'; card: LobbyCard } | { kind: 'request'; action: Extract<RoomAction, { kind: 'join' }> };

function isLocalPuzzle(id: LobbyCard['id']): id is LocalPuzzleId {
  return id === 'sokoban' || id === 'lights-out';
}

function entryLabel(card: LobbyCard): string {
  if (card.id === 'sokoban') return readSokobanHomeAttempt().kind === 'saved' ? '继续游戏' : '开始游戏';
  if (card.id === 'lights-out') return readLightsOutHomeAttempt().kind === 'saved' ? '继续游戏' : '开始游戏';
  return '进入游戏';
}

function ConnectingNotice() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 1_200);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <p className="connection-state is-interrupted" role="status">正在连接实时服务</p> : null;
}

export function HomePage({ client, onPractice, onFriendEntry }: {
  client: GameHallClient;
  onPractice?: (gameId: PracticeGameId, origin?: string) => void;
  onFriendEntry?: (origin: string) => void;
}) {
  const [nickname, setNickname] = useState(readRememberedNickname);
  const [roomCode, setRoomCode] = useState(() => parseRoomCodeInput(window.location.search) || client.session?.reconnectableRoomCode || '');
  const [nicknameError, setNicknameError] = useState(false);
  const [joinError, setJoinError] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [roomPending, setRoomPending] = useState(false);
  const [pendingCard, setPendingCard] = useState<GameId | null>(null);
  const [cardError, setCardError] = useState<{ gameId: GameId; message: string } | null>(null);
  const [dialog, setDialog] = useState<HomeDialog | null>(null);
  const lobby = useRef<HTMLDivElement>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const joinButton = useRef<HTMLButtonElement>(null);
  const modal = useRef<HTMLDivElement>(null);
  const modalTrigger = useRef<HTMLElement | null>(null);
  const pendingRequest = useRef(false);
  const composing = useRef(false);
  const canUseRooms = !roomPending && client.connection === 'online';

  const dialogOpen = dialog !== null;
  const dialogKind = dialog?.kind;
  useLayoutEffect(() => {
    if (!dialogOpen) return;
    const scrollRoot = (document.scrollingElement ?? document.documentElement) as HTMLElement;
    const scrollTop = scrollRoot.scrollTop;
    const scrollLeft = scrollRoot.scrollLeft;
    const stableGutter = getComputedStyle(document.documentElement).scrollbarGutter?.includes('stable');
    const layoutWidth = document.documentElement.clientWidth;
    const gutter = !stableGutter && layoutWidth > 0 ? Math.max(0, window.innerWidth - layoutWidth) : 0;
    const background = lobby.current;
    if (gutter > 0) scrollRoot.style.setProperty('--lobby-scroll-gutter', `${gutter}px`);
    scrollRoot.setAttribute('data-lobby-scroll-locked', '');
    background?.setAttribute('inert', '');
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !pendingRequest.current) {
        event.preventDefault();
        setDialog(null);
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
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
      if (modalTrigger.current?.isConnected) {
        modalTrigger.current.focus({ preventScroll: true });
      }
    };
  }, [dialogOpen]);

  useEffect(() => {
    if (!dialogKind) return;
    (modal.current?.querySelector<HTMLElement>('[data-dialog-primary]:not(:disabled)')
      ?? modal.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
  }, [dialogKind]);

  useEffect(() => {
    if (roomPending) modal.current?.focus({ preventScroll: true });
    else if (roomError && document.activeElement === modal.current) {
      (modal.current?.querySelector<HTMLElement>('[data-dialog-primary]:not(:disabled)')
        ?? modal.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
    }
  }, [roomPending, roomError]);

  function openDialog(next: HomeDialog, origin: HTMLElement) {
    modalTrigger.current = origin;
    setRoomError(null);
    setDialog(next);
  }

  function validatedNickname() {
    const value = nickname.trim();
    const length = [...nicknameSegmenter.segment(value)].length;
    if (length >= 1 && length <= 16) return value;
    setNicknameError(true);
    nicknameInput.current?.focus();
    return null;
  }

  function enterPractice(gameId: PracticeGameId) {
    setDialog(null);
    onPractice?.(gameId, `card:${gameId}`);
  }

  function enterCard(card: LobbyCard) {
    if (pendingRequest.current) return;
    if (isLocalPuzzle(card.id)) {
      enterPractice(card.id);
    } else if (canUseRooms && !composing.current) {
      const value = validatedNickname();
      if (value) void submitRoom({ kind: 'create', gameId: card.id, nickname: value });
    }
  }

  function openJoinDialog() {
    if (!canUseRooms || composing.current || !joinButton.current) return;
    const value = validatedNickname();
    if (!value) return;
    if (roomCode.length !== 6) {
      setJoinError(true);
      codeInput.current?.focus();
      return;
    }
    openDialog({ kind: 'request', action: { kind: 'join', roomCode, nickname: value } }, joinButton.current);
  }

  async function submitRoom(action: RoomAction) {
    if (pendingRequest.current || !canUseRooms || composing.current) return;
    onFriendEntry?.(action.kind === 'join' ? 'join' : `create:${action.gameId}`);
    pendingRequest.current = true;
    setRoomPending(true);
    setRoomError(null);
    setCardError(null);
    if (action.kind === 'create') setPendingCard(action.gameId);
    const reportError = (message: string) => {
      if (action.kind === 'create') setCardError({ gameId: action.gameId, message });
      else setRoomError(message);
    };
    try {
      const result = await (action.kind === 'join'
        ? client.joinRoom(action.nickname, action.roomCode)
        : client.createRoom(action.nickname, action.gameId));
      if (result.ok) {
        removeRoomQueryFromAddress();
        setDialog(null);
      } else reportError(result.error.message);
    } catch {
      reportError('连接异常，请重试');
    } finally {
      pendingRequest.current = false;
      setRoomPending(false);
      setPendingCard(null);
    }
  }

  return <>
    <div className="site-shell" ref={lobby}>
      <div className="lobby-topbar">
        <header className="lobby-shell topbar">
          <a className="brand" href="#top" aria-label="GameHall 首页"><BrandMark /><strong>GameHall</strong></a>
          <ThemeToggle showLabel />
        </header>
      </div>
      <main className="lobby-shell" id="top">
        <section className="lobby-heading" aria-labelledby="lobby-title">
          <h1 id="lobby-title" className="lobby-title" tabIndex={-1}>游戏大厅</h1>
          <form className="invite-form" aria-label="加入好友房"
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onSubmit={(event) => { event.preventDefault(); openJoinDialog(); }}>
            <div className="invite-field nickname-field">
              <label htmlFor="nickname">玩家昵称</label>
              <input className="ui-input" ref={nicknameInput} id="nickname" value={nickname} maxLength={256}
                aria-invalid={nicknameError} aria-describedby={nicknameError ? 'nickname-error' : undefined}
                onChange={(event) => { setNickname(event.target.value); setNicknameError(false); }} placeholder="输入昵称" autoComplete="nickname" />
              {nicknameError && <p className="lobby-error" id="nickname-error" role="alert">昵称请填写 1–16 个可显示字符</p>}
            </div>
            <div className="invite-field">
              <label htmlFor="room-code">房间邀请码</label>
              <input ref={codeInput} id="room-code" aria-invalid={joinError} aria-describedby={joinError ? 'join-error' : undefined}
                className="ui-input" value={roomCode} placeholder="邀请码或邀请链接" autoCapitalize="characters" spellCheck={false}
                onChange={(event) => { setRoomCode(composing.current ? event.target.value : parseRoomCodeInput(event.target.value)); setJoinError(false); }}
                onCompositionEnd={(event) => setRoomCode(parseRoomCodeInput(event.currentTarget.value))} />
              {joinError && <p className="lobby-error" id="join-error" role="alert">请输入完整的 6 位邀请码</p>}
            </div>
            <button ref={joinButton} className="ui-button is-primary invite-submit" type="submit" data-friend-origin="join" disabled={!canUseRooms}>
              <LogIn size={17} aria-hidden="true" />加入房间
            </button>
            <div className="connection-notice">
              {client.connection === 'connecting' && <ConnectingNotice />}
              {client.connection === 'offline' && <>
                <p className="connection-state is-interrupted" role="status">{client.error?.message ?? '实时服务连接中断'}</p>
                <button className="ui-button is-quiet" type="button" onClick={() => client.reconnect()}>重新连接</button>
              </>}
              {client.connection === 'online' && client.error?.event === 'room:closed' && <>
                <p className="connection-state is-interrupted" role="status">{client.error.message}</p>
                <button className="ui-button is-quiet" type="button" onClick={client.clearError}>知道了</button>
              </>}
              {client.connection === 'online' && client.error?.event !== 'room:closed' && <p className="connection-state">实时服务在线</p>}
            </div>
          </form>
        </section>

        <section className="catalog" aria-label="游戏目录">
          <div className="game-grid">
            {cards.map((card) => {
              const label = entryLabel(card);
              const local = isLocalPuzzle(card.id);
              const loading = pendingCard === card.id;
              const feedback = cardError?.gameId === card.id ? cardError.message : null;
              const feedbackId = `card-error-${card.id}`;
              return <article className="lobby-card" aria-labelledby={`title-${card.id}`} key={card.id}>
                <button className="card-entry" type="button" aria-label={`${label}：${card.name}`}
                  aria-describedby={feedback ? feedbackId : undefined} aria-disabled={roomPending || undefined} aria-busy={loading || undefined}
                  disabled={!local && client.connection !== 'online'}
                  data-practice-game={card.practice} data-practice-origin={card.practice ? `card:${card.id}` : undefined}
                  data-friend-origin={!local ? `create:${card.id}` : undefined} onClick={() => enterCard(card)} />
                {loading && <span className="card-entry-status" role="status"><LoaderCircle className="spin" size={16} aria-hidden="true" />正在入房</span>}
                <GameArtwork kind={card.id} />
                <div className="card-body">
                  <div className="card-title"><h2 id={`title-${card.id}`}>{card.name}</h2><p>{card.meta}</p></div>
                  <button className="ui-button is-quiet card-rules" type="button" aria-label={`查看${card.name}玩法规则`}
                    onClick={(event) => openDialog({ kind: 'rules', card }, event.currentTarget)}>
                    <BookOpen size={13} aria-hidden="true" />玩法规则
                  </button>
                </div>
                {feedback && <p className="lobby-error card-error" id={feedbackId} role="alert">{feedback}</p>}
              </article>;
            })}
          </div>
        </section>
        <details className="coming-details">
          <summary>更多玩法正在准备 · {upcoming.length} 款</summary>
          <ul className="coming-grid">{upcoming.map((game) => <li key={game.id}>{game.name}</li>)}</ul>
        </details>
        <footer className="lobby-footer"><span>GameHall</span><span>仅供娱乐</span></footer>
      </main>
    </div>

    {dialog && createPortal(<div className="ui-backdrop lobby-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !pendingRequest.current) setDialog(null);
    }}>
      <div ref={modal} className="ui-dialog lobby-dialog" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="home-dialog-title">
        <button type="button" className="ui-button is-quiet ui-dialog-close" disabled={roomPending}
          onClick={() => setDialog(null)} aria-label={dialog.kind === 'rules' ? '关闭玩法规则' : '关闭入房确认'}>
          <X size={18} aria-hidden="true" />
        </button>
        {dialog.kind === 'rules' && <>
          <h2 id="home-dialog-title">{dialog.card.name} · 玩法规则</h2>
          <p>{dialog.card.rules}</p>
          <p className="rules-meta">{dialog.card.meta}</p>
        </>}
        {dialog.kind === 'request' && <>
          <h2 id="home-dialog-title">加入房间</h2>
          <p>玩家昵称 <strong>{dialog.action.nickname}</strong></p>
          <p className="rules-meta">房间邀请码 <strong className="code-input">{dialog.action.roomCode}</strong></p>
          {roomError && <p className="lobby-error" role="alert">{roomError}</p>}
          {client.connection !== 'online' && <p className="lobby-error" role="status">实时服务连接中断</p>}
          <div className="ui-dialog-actions">
            <button className="ui-button" type="button" disabled={roomPending} onClick={() => setDialog(null)}>取消</button>
            <button data-dialog-primary className="ui-button is-primary" type="button" disabled={!canUseRooms} onClick={() => void submitRoom(dialog.action)}>
              {roomPending ? '正在入席' : '确认加入'}
            </button>
          </div>
        </>}
      </div>
    </div>, document.body)}
  </>;
}
