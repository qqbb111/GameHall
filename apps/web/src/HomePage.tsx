import {
  ArrowRight,
  Dices,
  DoorOpen,
  Heart,
  Users,
  X,
  Search,
  Shuffle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { GameId } from '@gamehall/protocol';
import type { SoloGameId, SoloState } from './solo-ai';
import type { PracticeGameId } from './solo-navigation';
import { readSoloDraft, readSoloSnapshot, soloProgressKey } from './solo-progress';
import { readSharedSoloSnapshot, subscribeSharedSoloProgress } from './solo-shared-store';
import { readTwentyFourDraft, readTwentyFourSnapshot, subscribeTwentyFourStore } from './twenty-four-store';
import { readSokobanHomeAttempt, readSokobanHomeCompletedCount, SOKOBAN_ATTEMPT_KEY, SOKOBAN_BEST_PREFIX, type SokobanHomeAttempt } from './sokoban-progress';
import { LIGHTS_OUT_ATTEMPT_KEY, LIGHTS_OUT_BEST_PREFIX, readLightsOutHomeAttempt, readLightsOutHomeCompletedCount } from './lights-out-progress';
import { PUZZLE_ATTEMPT_KEY, readPuzzleAttempt } from './connect-four-puzzle-progress';
import { connectFourPuzzles } from './connect-four-puzzles';
import { readFavoriteGames, readRememberedNickname, rememberFavoriteGames } from './client-preferences';
import type { GameHallClient } from './gamehall-client';
import { games, type GameCardInfo } from './games';
import { ThemeToggle } from './Theme';
import { generateRandomNickname } from './random-nickname';
import { parseRoomCodeInput, removeRoomQueryFromAddress } from './room-code';
import { GameArtwork } from './GameArtwork';
import './lobby.css';

function ConnectingNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 1_200);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return <div className="connection-notice" role="status"><span><i />正在连接实时服务</span></div>;
}

function durationLabel(game: GameCardInfo): string {
  return game.duration?.includes('分钟') ? `约 ${game.duration}` : game.duration ?? '';
}

function validNickname(value: string): boolean {
  const count = [...new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(value.trim())].length;
  return count >= 1 && count <= 16;
}

type PracticeSave = { kind: 'loading' | 'none' } | { kind: 'active' | 'finished'; moves: number };
type PracticeSummary = Record<SoloGameId, PracticeSave>;
export type HomeCatalogState = { search: string; filter: 'all' | 'solo' | 'quick' | 'strategy' | 'party' | 'favorites' };

const soloModes = [
  { id: 'connect-four', title: '四子连线电脑练习', name: '四子连线', detail: '不限时', quick: true, strategy: true, keywords: '四子连线 电脑 AI' },
  { id: 'reversi', title: '黑白棋电脑练习', name: '黑白棋', detail: '不限时', quick: true, strategy: true, keywords: '黑白棋 电脑 AI' },
  { id: 'dots-and-boxes', title: '点格棋电脑练习', name: '点格棋', detail: '不限时', quick: true, strategy: true, keywords: '点格棋 电脑 AI' },
  { id: 'gomoku', title: '五子棋电脑练习', name: '五子棋', detail: '不限时', quick: true, strategy: true, keywords: '五子棋 电脑 AI' },
  { id: 'texas-holdem', title: '德州扑克电脑练习', name: '德州扑克', detail: '1–3 位电脑玩家', quick: false, strategy: true, keywords: '德州扑克 德州 电脑 AI 筹码' },
  { id: 'connect-four-puzzles', title: '四子连线残局闯关', name: '四子连线残局', detail: '9 关', quick: false, strategy: true, keywords: '四子连线 残局 闯关' },
  { id: 'twenty-four', title: '24 点单人练习', name: '24 点', detail: '10 题练习 / 60 秒挑战', quick: true, strategy: false, keywords: '24点 24 点 算式 练习' },
  { id: 'sokoban', title: '推箱子十关解谜', name: '推箱子', detail: '10 关', quick: false, strategy: true, keywords: '推箱子 箱子 解谜 益智 sokoban' },
  { id: 'lights-out', title: '连灯解谜十二关', name: '连灯解谜', detail: '12 关', quick: false, strategy: true, keywords: '连灯 解谜 翻灯 亮灯 lights out' },
] as const satisfies ReadonlyArray<{ id: PracticeGameId; title: string; name: string; detail: string; quick: boolean; strategy: boolean; keywords: string }>;
type CatalogSuggestion = { kind: 'friend'; id: GameId } | { kind: 'solo'; id: PracticeGameId };
type HomeDialog = { kind: 'rules' | 'create'; game: GameCardInfo } | { kind: 'join' };

function savedPracticeSummary(state: SoloState): PracticeSave {
  return { kind: state.phase === 'finished' ? 'finished' : 'active', moves: state.kind === 'dots-and-boxes' ? state.edgeCount : state.moveCount };
}

function draftPracticeSummary(gameId: SoloGameId): PracticeSave {
  const draft = readSoloDraft(gameId);
  return draft ? savedPracticeSummary(draft.progress.state) : { kind: 'loading' };
}

function practiceButtonLabel(summary: PracticeSave): string {
  if (summary.kind === 'loading') return '打开电脑练习';
  return summary.kind === 'finished' ? '查看上局练习' : summary.kind === 'active' ? '继续练习' : '和电脑练习';
}

type TwentyFourSummary = 'none' | 'active' | 'finished';
function twentyFourSummary(): TwentyFourSummary {
  const draft = readTwentyFourDraft();
  return draft ? draft.progress.phase === 'finished' ? 'finished' : 'active' : 'none';
}
function twentyFourButtonLabel(summary: TwentyFourSummary): string {
  return summary === 'active' ? '继续练习' : summary === 'finished' ? '查看上组结果' : '单人练习';
}

function readPuzzleResume() {
  const { attempt, warning } = readPuzzleAttempt();
  const levelNumber = connectFourPuzzles.findIndex((puzzle) => puzzle.id === attempt.id) + 1;
  return warning || (levelNumber === 1 && !attempt.hintShown && !attempt.moves.length) ? null : { levelNumber, solved: attempt.completed };
}

function levelEntryLabel(attempt: { levelNumber: number; solved: boolean }) {
  return attempt.solved ? `查看第 ${attempt.levelNumber} 关结果` : `继续第 ${attempt.levelNumber} 关`;
}

export function HomePage({ client, onPractice, initialCatalog, onCatalogChange, onFriendEntry }: { client: GameHallClient; onPractice?: (gameId: PracticeGameId, origin?: string) => void; initialCatalog?: HomeCatalogState; onCatalogChange?: (state: HomeCatalogState) => void; onFriendEntry?: (origin: string) => void }) {
  const [practiceSaves, setPracticeSaves] = useState<PracticeSummary>(() => ({ 'connect-four': draftPracticeSummary('connect-four'), reversi: draftPracticeSummary('reversi'), 'dots-and-boxes': draftPracticeSummary('dots-and-boxes'), gomoku: draftPracticeSummary('gomoku') }));
  const [twentyFourSave, setTwentyFourSave] = useState<TwentyFourSummary>(twentyFourSummary);
  const [puzzleResume, setPuzzleResume] = useState(readPuzzleResume);
  const [sokobanAttempt, setSokobanAttempt] = useState<SokobanHomeAttempt>(readSokobanHomeAttempt);
  const [sokobanBests, setSokobanBests] = useState(() => {
    const count = readSokobanHomeCompletedCount();
    return { count, unavailable: count === null };
  });
  const [lightsAttempt, setLightsAttempt] = useState(readLightsOutHomeAttempt);
  const [lightsBests, setLightsBests] = useState(() => {
    const count = readLightsOutHomeCompletedCount();
    return { count, unavailable: count === null };
  });
  const [nickname, setNickname] = useState(readRememberedNickname);
  const [roomCode, setRoomCode] = useState(() => {
    const queryCode = parseRoomCodeInput(window.location.search);
    return queryCode || client.session?.reconnectableRoomCode || '';
  });
  const [roomPending, setRoomPending] = useState(false);
  const pendingRequest = useRef(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [search, setSearch] = useState(initialCatalog?.search ?? '');
  const [filter, setFilter] = useState<HomeCatalogState['filter']>(initialCatalog?.filter ?? 'all');
  const [favorites, setFavorites] = useState(readFavoriteGames);
  const [dialog, setDialog] = useState<HomeDialog | null>(null);
  const [suggestion, setSuggestion] = useState<CatalogSuggestion | null>(null);
  const lobby = useRef<HTMLDivElement>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDivElement>(null);
  const modalTrigger = useRef<HTMLElement | null>(null);
  const catalogTimer = useRef<number | null>(null);
  const canUseRooms = !roomPending && client.connection === 'online';
  const onlineGames = useMemo(() => games.filter((game) => game.status === 'online'), []);
  const comingGames = useMemo(() => games.filter((game) => game.status === 'soon'), []);
  const visibleGames = onlineGames.filter((game) => {
    const matchesSearch = `${game.name} ${game.subtitle}`.toLocaleLowerCase('zh-CN').includes(search.trim().toLocaleLowerCase('zh-CN'));
    const matchesFilter = filter === 'all' || filter === 'favorites' && favorites.includes(game.id) || (filter === 'quick' || filter === 'strategy' || filter === 'party') && game.categories?.includes(filter);
    return matchesSearch && matchesFilter;
  });
  const visibleSoloModes = soloModes.filter((mode) => {
    const matchesSearch = `${mode.title} ${mode.detail} ${mode.keywords}`.toLocaleLowerCase('zh-CN').includes(search.trim().toLocaleLowerCase('zh-CN'));
    return matchesSearch && (filter === 'all' || filter === 'solo' || filter === 'quick' && mode.quick || filter === 'strategy' && mode.strategy);
  });
  const suggestionVisible = suggestion?.kind === 'friend'
    ? visibleGames.some((game) => game.id === suggestion.id)
    : suggestion?.kind === 'solo' && visibleSoloModes.some((mode) => mode.id === suggestion.id);
  const updateSearch = (next: string) => { setSearch(next); onCatalogChange?.({ search: next, filter }); };
  const updateFilter = (next: HomeCatalogState['filter']) => { setFilter(next); onCatalogChange?.({ search, filter: next }); };
  const scrollBehavior = (): ScrollBehavior => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
  function jumpToCatalog(event: MouseEvent<HTMLButtonElement>, section: 'solo' | 'friend') {
    const trigger = event.currentTarget;
    const next = section === 'solo' ? 'solo' : 'all';
    setSearch('');
    setFilter(next);
    onCatalogChange?.({ search: '', filter: next });
    if (catalogTimer.current !== null) window.clearTimeout(catalogTimer.current);
    catalogTimer.current = window.setTimeout(() => {
      catalogTimer.current = null;
      if (document.activeElement !== trigger && document.activeElement !== document.body) return;
      const heading = document.getElementById(section === 'solo' ? 'solo-hub-title' : 'friend-hub-title');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' });
    }, 0);
  }

  useEffect(() => () => {
    if (catalogTimer.current !== null) window.clearTimeout(catalogTimer.current);
  }, []);

  useEffect(() => {
    const availableArea = (kind: 'localStorage' | 'sessionStorage'): Storage | null => {
      try { return window[kind]; } catch { return null; }
    };
    const localArea = availableArea('localStorage');
    const sessionArea = availableArea('sessionStorage');
    const matchesArea = (event: StorageEvent, kind: 'localStorage' | 'sessionStorage') => {
      if (!event.storageArea) return true;
      return event.storageArea === (availableArea(kind) ?? (kind === 'localStorage' ? localArea : sessionArea));
    };
    const refreshAttempt = () => setSokobanAttempt(readSokobanHomeAttempt());
    const refreshLightsAttempt = () => setLightsAttempt(readLightsOutHomeAttempt());
    const refreshPuzzle = () => setPuzzleResume(readPuzzleResume());
    const refreshBests = () => {
      const count = readSokobanHomeCompletedCount();
      setSokobanBests((current) => count === null
        ? current.unavailable ? current : { ...current, unavailable: true }
        : current.count === count && !current.unavailable ? current : { count, unavailable: false });
    };
    const refreshLightsBests = () => {
      const count = readLightsOutHomeCompletedCount();
      setLightsBests((current) => count === null
        ? current.unavailable ? current : { ...current, unavailable: true }
        : current.count === count && !current.unavailable ? current : { count, unavailable: false });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOKOBAN_ATTEMPT_KEY && matchesArea(event, 'sessionStorage')) refreshAttempt();
      else if (event.key?.startsWith(SOKOBAN_BEST_PREFIX) && matchesArea(event, 'localStorage')) refreshBests();
      else if (event.key === LIGHTS_OUT_ATTEMPT_KEY && matchesArea(event, 'sessionStorage')) refreshLightsAttempt();
      else if (event.key === PUZZLE_ATTEMPT_KEY && matchesArea(event, 'sessionStorage')) refreshPuzzle();
      else if (event.key?.startsWith(LIGHTS_OUT_BEST_PREFIX) && matchesArea(event, 'localStorage')) refreshLightsBests();
      else if (event.key === null) {
        if (matchesArea(event, 'sessionStorage')) { refreshAttempt(); refreshLightsAttempt(); refreshPuzzle(); }
        if (matchesArea(event, 'localStorage')) refreshBests();
        if (matchesArea(event, 'localStorage')) refreshLightsBests();
      }
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      refreshAttempt();
      refreshBests();
      refreshLightsAttempt();
      refreshLightsBests();
      refreshPuzzle();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const generations: Record<SoloGameId, number> = { 'connect-four': 0, reversi: 0, 'dots-and-boxes': 0, gomoku: 0 };
    const refreshOne = async (gameId: SoloGameId) => {
      const generation = ++generations[gameId];
      const saved = await readSharedSoloSnapshot(gameId);
      if (!active || generation !== generations[gameId]) return;
      const draft = readSoloDraft(gameId);
      const legacy = saved.read.kind === 'unavailable' ? readSoloSnapshot(gameId) : null;
      const available = draft?.progress ?? (saved.read.kind === 'valid' ? saved.read.progress : legacy?.read.kind === 'valid' ? legacy.read.progress : null);
      const summary: PracticeSave = available ? savedPracticeSummary(available.state) : { kind: 'none' };
      setPracticeSaves((current) => {
        const previous = current[gameId];
        return previous.kind === summary.kind && (!('moves' in previous) || 'moves' in summary && previous.moves === summary.moves)
          ? current : { ...current, [gameId]: summary };
      });
    };
    const refresh = (gameId?: SoloGameId) => {
      if (gameId) void refreshOne(gameId);
      else { void refreshOne('connect-four'); void refreshOne('reversi'); void refreshOne('dots-and-boxes'); void refreshOne('gomoku'); }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null) refresh();
      else if (event.key === soloProgressKey('connect-four')) refresh('connect-four');
      else if (event.key === soloProgressKey('reversi')) refresh('reversi');
      else if (event.key === soloProgressKey('dots-and-boxes')) refresh('dots-and-boxes');
      else if (event.key === soloProgressKey('gomoku')) refresh('gomoku');
    };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const onLocalSave = (event: Event) => {
      const gameId = (event as CustomEvent<SoloGameId>).detail;
      if (gameId === 'connect-four' || gameId === 'reversi' || gameId === 'dots-and-boxes' || gameId === 'gomoku') refresh(gameId);
    };
    window.addEventListener('storage', onStorage);
    const unsubscribe = subscribeSharedSoloProgress((gameId) => refresh(gameId));
    window.addEventListener('gamehall:solo-progress', onLocalSave);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    refresh();
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('gamehall:solo-progress', onLocalSave);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      const shared = await readTwentyFourSnapshot();
      if (!active || request !== generation) return;
      const draft = readTwentyFourDraft();
      const available = draft?.progress ?? (shared.kind === 'valid' ? shared.progress : null);
      setTwentyFourSave(available ? available.phase === 'finished' ? 'finished' : 'active' : 'none');
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onLocalSave = () => { void refresh(); };
    const unsubscribe = subscribeTwentyFourStore(() => { void refresh(); });
    window.addEventListener('gamehall:twenty-four-progress', onLocalSave);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('gamehall:twenty-four-progress', onLocalSave);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const dialogOpen = dialog !== null;
  const dialogKind = dialog?.kind;
  useEffect(() => {
    if (!dialogOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    const background = lobby.current;
    const trigger = modalTrigger.current;
    document.body.style.overflow = 'hidden';
    background?.setAttribute('inert', '');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!pendingRequest.current) setDialog(null);
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])];
      const first = focusable[0] ?? modal.current;
      const last = focusable.at(-1) ?? modal.current;
      if (!focusable.includes(document.activeElement as HTMLElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      background?.removeAttribute('inert');
      trigger?.focus({ preventScroll: true });
    };
  }, [dialogOpen]);

  useEffect(() => {
    if (dialogKind === 'rules') modal.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    else if (dialogKind) nicknameInput.current?.focus({ preventScroll: true });
  }, [dialogKind]);

  useEffect(() => {
    if (roomPending) modal.current?.focus({ preventScroll: true });
    else if (roomError && document.activeElement === modal.current) {
      modal.current?.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [roomPending, roomError]);

  function toggleFavorite(id: string) {
    setFavorites((current) => {
      const next = current.includes(id) ? current.filter((favorite) => favorite !== id) : [...current, id];
      rememberFavoriteGames(next);
      return next;
    });
  }

  function suggestGame() {
    const candidates: CatalogSuggestion[] = [
      ...visibleGames.map((game) => ({ kind: 'friend' as const, id: game.id as GameId })),
      ...visibleSoloModes.map((mode) => ({ kind: 'solo' as const, id: mode.id })),
    ];
    if (!candidates.length) return;
    const next = candidates[Math.floor(Math.random() * candidates.length)]!;
    setSuggestion(next);
    const target = next.kind === 'solo'
      ? document.querySelector<HTMLElement>(`button[data-practice-origin="hub:${next.id}"]`)
      : document.querySelector<HTMLElement>(`#game-${next.id} button[aria-label^="查看"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
  }

  function openDialog(next: HomeDialog, trigger: HTMLElement) {
    modalTrigger.current = trigger;
    setNicknameError(null);
    setRoomError(null);
    setDialog(next);
  }

  function randomizeNickname() {
    setNickname((current) => generateRandomNickname(current));
    setNicknameError(null);
  }

  function openJoinDialog(trigger: HTMLElement) {
    if (!canUseRooms) return;
    if (roomCode.length !== 6) {
      setJoinError('请输入完整的 6 位邀请码');
      codeInput.current?.focus();
      return;
    }
    openDialog({ kind: 'join' }, trigger);
  }

  async function submitRoom() {
    if (!dialog || dialog.kind === 'rules' || pendingRequest.current || !canUseRooms) return;
    const cleanNickname = nickname.trim();
    if (!validNickname(cleanNickname)) {
      setNicknameError('昵称请填写 1–16 个可显示字符');
      nicknameInput.current?.focus();
      return;
    }
    const origin = modalTrigger.current?.dataset.friendOrigin;
    if (origin) onFriendEntry?.(origin);
    pendingRequest.current = true;
    setRoomPending(true);
    setRoomError(null);
    try {
      const result = await (dialog.kind === 'join'
        ? client.joinRoom(cleanNickname, roomCode)
        : client.createRoom(cleanNickname, dialog.game.id as GameId));
      if (!result.ok) setRoomError(result.error.message);
      else {
        removeRoomQueryFromAddress();
        setDialog(null);
      }
    } finally {
      pendingRequest.current = false;
      setRoomPending(false);
    }
  }

  const sokobanProgress = [
    sokobanAttempt.kind === 'saved' ? `本标签第 ${sokobanAttempt.levelNumber} 关 · ${sokobanAttempt.steps} 步 · ${sokobanAttempt.pushes} 次推箱` : sokobanAttempt.kind === 'fresh' ? '' : '本标签进度暂不可用',
    sokobanBests.count === null ? '通关数暂不可读' : sokobanBests.count > 0 || sokobanAttempt.kind !== 'fresh' ? `已通关 ${sokobanBests.count} / 10 关` : '',
    sokobanBests.count !== null && sokobanBests.unavailable ? '更新暂不可用' : '',
  ].filter(Boolean).join(' · ');
  const lightsProgress = [
    lightsAttempt.kind === 'saved' ? `本标签第 ${lightsAttempt.levelNumber} 关 · ${lightsAttempt.moves} 次点击` : lightsAttempt.kind === 'fresh' ? '' : '本标签进度暂不可用',
    lightsBests.count === null ? '通关数暂不可读' : lightsBests.count > 0 || lightsAttempt.kind !== 'fresh' ? `已通关 ${lightsBests.count} / 12 关` : '',
    lightsBests.count !== null && lightsBests.unavailable ? '更新暂不可用' : '',
  ].filter(Boolean).join(' · ');

  return (
    <>
      <div className="site-shell" ref={lobby}>
        <header className="topbar">
          <a className="brand" href="#top" aria-label="GameHall 首页">
            <span className="brand-mark" aria-hidden="true"><span /></span>
            <strong>GameHall</strong>
          </a>
          <ThemeToggle showLabel />
        </header>

        <main id="top">
          <section className="hero" aria-labelledby="lobby-title">
            <span className="hero-watermark" aria-hidden="true">棋</span>
            <h1 id="lobby-title" className="lobby-title" tabIndex={-1}>游戏大厅</h1>
            <div className="hero-actions">
              <button className="hero-route hero-solo-link" type="button" onClick={(event) => jumpToCatalog(event, 'solo')}>
                <Dices aria-hidden="true" size={22} /> <span>单人先玩一局</span> <ArrowRight aria-hidden="true" size={18} />
              </button>
              <button className="hero-route hero-catalog-link" type="button" onClick={(event) => jumpToCatalog(event, 'friend')}>
                <Users aria-hidden="true" size={22} /> <span>和好友开一局</span> <ArrowRight aria-hidden="true" size={18} />
              </button>
              <form className="invite-strip" aria-label="加入好友房" onSubmit={(event) => {
                event.preventDefault();
                const trigger = event.currentTarget.querySelector('button');
                if (trigger) openJoinDialog(trigger);
              }}>
                <label htmlFor="room-code"><DoorOpen aria-hidden="true" size={18} /> 房间邀请码</label>
                <div className="invite-entry">
                  <input ref={codeInput} id="room-code" aria-label="六位房间邀请码" aria-description="也可以粘贴完整邀请链接" aria-invalid={!!joinError} aria-describedby={joinError ? 'join-error' : undefined} className="ui-input code-input" value={roomCode} onChange={(event) => { setRoomCode(parseRoomCodeInput(event.target.value)); setJoinError(null); }} placeholder="房间码或邀请链接" autoCapitalize="characters" spellCheck={false} />
                  <button className="ui-button is-primary" type="submit" data-friend-origin="join" disabled={!canUseRooms}>加入房间</button>
                </div>
                {joinError && <p className="lobby-error" id="join-error" role="alert">{joinError}</p>}
              </form>
            </div>
          </section>

        <section className="catalog" aria-labelledby="catalog-title">
          <h2 id="catalog-title" className="sr-only">选择游戏</h2>

          {client.connection === 'connecting' && <ConnectingNotice />}
          {client.connection === 'offline' && (
            <div className="connection-notice" role="status">
              <span><i />{client.error?.message ?? '实时服务连接中断'}</span>
              <button type="button" onClick={() => client.reconnect()}>重新连接</button>
            </div>
          )}
          {client.connection === 'online' && client.error?.event === 'room:closed' && (
            <div className="connection-notice" role="status">
              <span>{client.error.message}</span>
              <button type="button" onClick={client.clearError}>知道了</button>
            </div>
          )}

          <div className="catalog-tools">
            <label className="catalog-search"><Search size={18} aria-hidden="true" /><span className="sr-only">搜索游戏</span><input value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="搜索游戏名称或玩法" /></label>
            <div className="catalog-filters" role="group" aria-label="筛选游戏">
              {([['all', '全部'], ['solo', '单人玩法'], ['quick', '轻松短局'], ['strategy', '策略棋盘'], ['party', '多人桌游'], ['favorites', '收藏']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => updateFilter(id)}>{label}</button>)}
            </div>
            <button className="suggest-button" type="button" disabled={!visibleGames.length && !visibleSoloModes.length} onClick={suggestGame}><Shuffle size={16} /> 帮我选一款</button>
          </div>
          {suggestionVisible && suggestion && <p className="suggestion-note" role="status">推荐你试试 {suggestion.kind === 'solo' ? soloModes.find((mode) => mode.id === suggestion.id)?.title : games.find((game) => game.id === suggestion.id)?.name}。{suggestion.kind === 'solo' ? '按入口按钮再进入单人玩法。' : '看看规则，再决定是否创建房间。'}</p>}

          {visibleSoloModes.length > 0 && <section className="solo-hub" aria-labelledby="solo-hub-title">
            <div className="solo-hub-heading"><h3 id="solo-hub-title" tabIndex={-1}>单人游乐区</h3></div>
            <div className="solo-mode-grid">{visibleSoloModes.map((mode) => {
              const resumedLevel = mode.id === 'sokoban' && sokobanAttempt.kind === 'saved' ? sokobanAttempt
                : mode.id === 'lights-out' && lightsAttempt.kind === 'saved' ? lightsAttempt
                  : mode.id === 'connect-four-puzzles' ? puzzleResume : null;
              const boardSave = mode.id === 'connect-four' || mode.id === 'gomoku' || mode.id === 'reversi' || mode.id === 'dots-and-boxes' ? practiceSaves[mode.id] : null;
              const buttonLabel = resumedLevel ? levelEntryLabel(resumedLevel) : mode.id === 'sokoban' ? '进入推箱子'
                : mode.id === 'twenty-four' ? twentyFourButtonLabel(twentyFourSave)
                : mode.id === 'connect-four-puzzles' || mode.id === 'lights-out' ? '开始闯关' : mode.id === 'texas-holdem' ? '和电脑练习' : practiceButtonLabel(practiceSaves[mode.id]);
              const progress = mode.id === 'sokoban' ? sokobanProgress : mode.id === 'lights-out' ? lightsProgress
                : boardSave?.kind === 'loading' ? '进度读取中'
                  : boardSave && 'moves' in boardSave ? `${boardSave.kind === 'finished' ? '上局' : '已走'} ${boardSave.moves} 步` : '';
              return <article className={`lobby-card solo-mode-card${suggestion?.kind === 'solo' && suggestion.id === mode.id ? ' is-suggested' : ''}`} key={mode.id}>
                <GameArtwork kind={mode.id} />
                <div className="card-title"><h4>{mode.name}</h4><p>单人 · {mode.detail}</p>{progress && <p className="solo-mode-progress">{progress}</p>}</div>
                <button className="ui-button card-main" type="button" data-practice-game={mode.id} data-practice-origin={`hub:${mode.id}`} onClick={() => onPractice?.(mode.id, `hub:${mode.id}`)} aria-label={mode.id === 'sokoban' ? buttonLabel : resumedLevel ? `${buttonLabel} · ${mode.title}` : `进入${mode.title}`}>{buttonLabel === '和电脑练习' ? '电脑练习' : buttonLabel} <ArrowRight size={15} aria-hidden="true" /></button>
              </article>;
            })}</div>
          </section>}
          <section hidden={!visibleGames.length} className="friend-hub" aria-labelledby="friend-hub-title"><h3 id="friend-hub-title" tabIndex={-1}>好友对局</h3>
          <div className="featured-grid">
            {visibleGames.map((game) => {
              const boardGame = game.id === 'connect-four' || game.id === 'reversi' || game.id === 'dots-and-boxes' || game.id === 'gomoku' ? game.id : null;
              const practiceGame = boardGame ?? (game.id === 'twenty-four' || game.id === 'texas-holdem' ? game.id : null);
              const practiceLabel = boardGame ? practiceButtonLabel(practiceSaves[boardGame]) : game.id === 'texas-holdem' ? '和电脑练习' : twentyFourButtonLabel(twentyFourSave);
              const favorite = favorites.includes(game.id);
              return <article className={`lobby-card game-card ${suggestion?.kind === 'friend' && suggestion.id === game.id ? 'is-suggested' : ''}`} id={`game-${game.id}`} key={game.id}>
                <GameArtwork kind={game.icon} />
                <div className="card-title"><h4>{game.name}</h4><p>{game.players} · {durationLabel(game)}</p></div>
                <div className="card-utilities">
                  <button className="ui-button is-quiet" type="button" onClick={(event) => openDialog({ kind: 'rules', game }, event.currentTarget)} data-friend-origin={`rules:${game.id}`} aria-label={`查看${game.name}玩法规则`}>玩法规则</button>
                  {practiceGame && <button className="ui-button is-quiet" type="button" data-practice-game={practiceGame} data-practice-origin={`card:${practiceGame}`} aria-label={`${practiceLabel}${game.id === 'twenty-four' ? '24点' : game.name}`} onClick={() => onPractice?.(practiceGame, `card:${practiceGame}`)}>{practiceLabel}</button>}
                  {game.id === 'connect-four' && <button className="ui-button is-quiet" type="button" data-practice-game="connect-four-puzzles" data-practice-origin="card:connect-four-puzzles" aria-label="四子连线残局闯关" onClick={() => onPractice?.('connect-four-puzzles', 'card:connect-four-puzzles')}>残局闯关</button>}
                  <button className="ui-button is-quiet card-favorite" type="button" aria-label={`${favorite ? '取消收藏' : '收藏'}${game.name}`} aria-pressed={favorite} onClick={() => toggleFavorite(game.id)}><Heart size={16} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} /></button>
                </div>
                <button type="button" className="ui-button is-primary card-main" aria-label={`创建${game.name}房间`} data-friend-origin={`create:${game.id}`} disabled={!canUseRooms} onClick={(event) => openDialog({ kind: 'create', game }, event.currentTarget)}>创建房间 <ArrowRight size={15} aria-hidden="true" /></button>
              </article>;
            })}
          </div>
          </section>
          {!visibleGames.length && !visibleSoloModes.length && <div className="catalog-empty"><p>没有符合条件的游戏。</p>{search && <button type="button" onClick={() => updateSearch('')}>清空搜索</button>}{filter !== 'all' && <button type="button" onClick={() => updateFilter('all')}>查看全部</button>}</div>}

          <details className="coming-details">
            <summary>更多玩法正在准备 · {comingGames.length} 款</summary>
            <div className="coming-grid">
              {comingGames.map((game) => <article className="coming-card" key={game.id}>
                <GameArtwork kind={game.icon} />
                <div><h4>{game.name}</h4><span>尚未开放</span></div>
              </article>)}
            </div>
          </details>
        </section>
        </main>
        <footer className="lobby-footer"><span>GameHall</span><span>仅供娱乐</span></footer>
      </div>
      {dialog && createPortal(<div className="ui-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !roomPending) setDialog(null); }}>
        <div ref={modal} className="ui-dialog" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="home-dialog-title" aria-describedby={dialog.kind === 'rules' ? 'rules-description' : undefined}>
          <button type="button" className="ui-button is-quiet ui-dialog-close" disabled={roomPending} onClick={() => setDialog(null)} aria-label={dialog.kind === 'rules' ? '关闭玩法规则' : '关闭确认窗口'}><X size={18} aria-hidden="true" /></button>
          {dialog.kind === 'rules' ? <>
            <h2 id="home-dialog-title">{dialog.game.name}</h2>
            <p id="rules-description">{dialog.game.rules}</p>
            <p className="rules-meta">{dialog.game.players} · {durationLabel(dialog.game)} · {dialog.game.difficulty}</p>
            <div className="ui-dialog-actions">
              <button type="button" className="ui-button is-primary" disabled={!canUseRooms} onClick={() => setDialog({ kind: 'create', game: dialog.game })}>创建{dialog.game.name}房间</button>
            </div>
          </> : <>
            <h2 id="home-dialog-title">{dialog.kind === 'join' ? '加入好友房' : `创建${dialog.game.name}房间`}</h2>
            {dialog.kind === 'join' && <p className="rules-meta">房间邀请码 <strong className="code-input">{roomCode}</strong></p>}
            <form onSubmit={(event) => { event.preventDefault(); void submitRoom(); }}>
              <label className="lobby-field" htmlFor="nickname">你的昵称</label>
              <div className="nickname-row">
                <input className="ui-input" ref={nicknameInput} id="nickname" disabled={roomPending} value={nickname} maxLength={256} aria-invalid={!!nicknameError} aria-describedby={nicknameError ? 'nickname-error' : undefined} onChange={(event) => { setNickname(event.target.value); setNicknameError(null); }} placeholder="最多 16 字" autoComplete="nickname" />
                <button className="ui-button" type="button" disabled={roomPending} onClick={randomizeNickname} aria-label="随机昵称" title="随机昵称"><Dices size={18} aria-hidden="true" /></button>
              </div>
              {nicknameError && <p className="lobby-error" id="nickname-error" role="alert">{nicknameError}</p>}
              {roomError && <p className="lobby-error" role="alert">{roomError}</p>}
              {client.connection !== 'online' && <p className="lobby-error" role="status">实时服务连接中断</p>}
              <div className="ui-dialog-actions">
                <button className="ui-button" type="button" disabled={roomPending} onClick={() => setDialog(null)}>取消</button>
                <button className="ui-button is-primary" type="submit" disabled={!canUseRooms}>
                  {dialog.kind === 'join' ? roomPending ? '正在入席' : '加入房间' : roomPending ? '正在创建' : '创建房间'}
                </button>
              </div>
            </form>
          </>}
        </div>
      </div>, document.body)}
    </>
  );
}
