import {
  ArrowRight,
  CircleDot,
  Dices,
  DoorOpen,
  Heart,
  LockKeyhole,
  Search,
  Shuffle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { GameId } from '@gamehall/protocol';
import type { SoloGameId } from './solo-ai';
import type { PracticeGameId } from './solo-navigation';
import { readSoloDraft, readSoloSnapshot, soloProgressKey } from './solo-progress';
import { readSharedSoloSnapshot, subscribeSharedSoloProgress } from './solo-shared-store';
import { readTwentyFourDraft, readTwentyFourSnapshot, subscribeTwentyFourStore } from './twenty-four-store';
import { readSokobanHomeAttempt, readSokobanHomeCompletedCount, SOKOBAN_ATTEMPT_KEY, SOKOBAN_BEST_PREFIX, type SokobanHomeAttempt } from './sokoban-progress';
import { LIGHTS_OUT_ATTEMPT_KEY, LIGHTS_OUT_BEST_PREFIX, readLightsOutHomeAttempt, readLightsOutHomeCompletedCount } from './lights-out-progress';
import { readFavoriteGames, readRememberedNickname, rememberFavoriteGames } from './client-preferences';
import type { GameHallClient } from './gamehall-client';
import { games, type GameCardInfo } from './games';
import { Reveal } from './motion-primitives';
import { generateRandomNickname } from './random-nickname';
import { parseRoomCodeInput, removeRoomQueryFromAddress } from './room-code';
import { GemMark } from './GemMark';
import './splendor.css';
import './board-games.css';

function GameGlyph({ kind }: { kind: GameCardInfo['icon'] }) {
  if (kind === 'connect-four') return <div className="home-four" aria-hidden="true">{[0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0].map((value,index)=><i key={index} className={value ? 'coral' : 'gold'} />)}</div>;
  if (kind === 'reversi') return <div className="home-reversi" aria-hidden="true">{Array.from({ length: 16 }, (_, index) => <i key={index} className={index === 5 || index === 10 ? 'white' : index === 6 || index === 9 ? 'black' : ''} />)}</div>;
  if (kind === 'dots-and-boxes') return <svg className="home-dots" viewBox="0 0 120 120" aria-hidden="true" focusable="false"><path d="M15 15H105V105H15V15M45 15V105M75 15V105M15 45H105M15 75H105" /><rect x="16" y="16" width="28" height="28" /><rect x="46" y="46" width="28" height="28" /><circle cx="15" cy="15" r="4" /><circle cx="45" cy="15" r="4" /><circle cx="75" cy="15" r="4" /><circle cx="105" cy="15" r="4" /><circle cx="15" cy="45" r="4" /><circle cx="105" cy="45" r="4" /><circle cx="15" cy="75" r="4" /><circle cx="105" cy="75" r="4" /><circle cx="15" cy="105" r="4" /><circle cx="45" cy="105" r="4" /><circle cx="75" cy="105" r="4" /><circle cx="105" cy="105" r="4" /></svg>;
  if (kind === 'splendor') return <div className="splendor-home-gems" data-motion="hover-replay" aria-hidden="true">
    <svg className="splendor-gem-aura" viewBox="0 0 240 160" focusable="false"><ellipse cx="120" cy="87" rx="100" ry="48" /><ellipse cx="120" cy="87" rx="82" ry="37" /><path d="M120 2V25M120 139V158M8 87H28M212 87H232M34 25L50 40M190 134L208 150M205 24L188 40M30 150L48 134" /></svg>
    <span className="splendor-gem-dust">{Array.from({ length: 6 }, (_, index) => <i key={index} style={{ '--spark-index': index } as CSSProperties} />)}</span>
    <GemMark color="blue" detailed /><GemMark color="green" detailed /><GemMark color="gold" detailed />
  </div>;
  if (kind === 'gomoku') {
    return (
      <div className="gameplay-effect effect-gomoku" aria-hidden="true">
        <div className="mini-board">
          <svg className="gomoku-grid" viewBox="0 0 89 89" focusable="false">{Array.from({ length: 5 }, (_, index) => { const position = 14.5 + index * 15; return <path key={index} d={`M14.5 ${position}H74.5M${position} 14.5V74.5`} />; })}</svg>
          <span className="gomoku-win-guide" />
          {Array.from({ length: 5 }, (_, index) => <i className={`winning-stone stone-${index + 1}`} key={index} />)}
          <span className="gomoku-win-pulse" />
        </div>
      </div>
    );
  }
  if (kind === 'twenty-four') {
    return (
      <div className="gameplay-effect effect-twenty-four" aria-hidden="true">
        <span className="calculation-ring" />
        <div className="calculation-cards">
          {['♠', '♥', '♣', '♦'].map((suit, index) => <i className={`calculation-card card-${index + 1} ${index % 2 ? 'is-red' : 'is-black'}`} key={suit} data-suit={suit}>
            <span className="mini-card-corner">6<span>{suit}</span></span>
            <span className="mini-card-pips">{Array.from({ length: 6 }, (_, pip) => <span key={pip}>{suit}</span>)}</span>
            <span className="mini-card-corner is-bottom">6<span>{suit}</span></span>
          </i>)}
        </div>
        <strong className="calculation-result">24</strong>
      </div>
    );
  }
  if (kind === 'quoridor') {
    return (
      <div className="gameplay-effect effect-quoridor" aria-hidden="true">
        <div className="mini-quoridor">
          {Array.from({ length: 16 }, (_, index) => <i key={index} />)}
          <span className="quoridor-route route-one" />
          <span className="quoridor-route route-two" />
          <span className="quoridor-route route-three" />
          <span className="mini-quoridor-pawn is-dark" />
          <span className="mini-quoridor-pawn is-light" />
          <b className="quoridor-wall" />
        </div>
      </div>
    );
  }
  if (kind === 'texas-holdem') {
    return (
      <div className="gameplay-effect effect-poker" data-motion="hover-replay" data-community-cards="5" aria-hidden="true">
        <div className="mini-poker-table">
          <span className="mini-poker-table-line" />
          <span className="mini-poker-pot"><i className="mini-chip chip-gold" /><i className="mini-chip chip-red" /><i className="mini-chip chip-blue" /></span>
          <span className="mini-poker-hole hole-one">A<small>♠</small></span>
          <span className="mini-poker-hole hole-two">K<small>♠</small></span>
          <span className="mini-poker-community">
            {['4♥', '2♣', 'Q♠', 'J♠', '10♠'].map((label, index) => <span className={`mini-poker-board board-${index + 1} ${index >= 2 ? 'is-royal-card' : 'is-base-card'}`} key={label}><b>{label.slice(0, -1)}</b><small>{label.slice(-1)}</small></span>)}
          </span>
          <span className="mini-poker-win-burst">{Array.from({ length: 8 }, (_, index) => <i key={index} style={{ '--burst-index': index } as CSSProperties} />)}</span>
          <strong className="mini-poker-win">皇家同花顺</strong>
        </div>
      </div>
    );
  }
  if (kind === 'go') return <CircleDot aria-hidden="true" />;
  return <span className="suit-glyph" aria-hidden="true">♣</span>;
}

function SoloGlyph({ id }: { id: PracticeGameId }) {
  if (id === 'twenty-four') return <strong className="solo-number">24</strong>;
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    {id === 'sokoban' ? <><rect x="7" y="7" width="34" height="34" rx="5" className="is-lit" /><path d="M12 12L36 36M36 12L12 36M12 12H36V36H12V12" className="crate-brace" /></> : id === 'lights-out' ? <>{[10, 24, 38].flatMap((y, row) => [10, 24, 38].map((x, col) => <rect key={`${x}-${y}`} x={x - 5} y={y - 5} width="10" height="10" rx="3" className={(row + col) % 2 ? 'is-lit' : ''} />))}</>
      : id === 'dots-and-boxes' ? <><path d="M8 8H40V40H8V8M24 8V40M8 24H40" />{[8, 24, 40].flatMap((y) => [8, 24, 40].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2.5" className="is-lit" />))}<rect x="10" y="10" width="12" height="12" className="is-lit" /></>
      : id.startsWith('connect-four') ? <>{[10, 24, 38].flatMap((y, row) => [10, 24, 38].map((x, col) => <circle key={`${x}-${y}`} cx={x} cy={y} r="5" className={id === 'connect-four-puzzles' ? row === col ? 'is-lit' : '' : row + col > 1 ? 'is-lit' : ''} />))}</>
      : id === 'reversi' ? <>{[14, 34].flatMap((y, row) => [14, 34].map((x, col) => <circle key={`${x}-${y}`} cx={x} cy={y} r="8" className={row === col ? 'is-lit' : ''} />))}</>
      : <><path d="M8 8H40M8 24H40M8 40H40M8 8V40M24 8V40M40 8V40" /><circle cx="8" cy="8" r="5" className="is-lit" /><circle cx="24" cy="24" r="5" className="is-lit" /><circle cx="40" cy="40" r="5" className="is-lit" /></>}
  </svg>;
}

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

type PracticeSummary = Record<SoloGameId, 'loading' | 'none' | 'active' | 'finished'>;
export type HomeCatalogState = { search: string; filter: 'all' | 'solo' | 'quick' | 'strategy' | 'party' | 'favorites' };

const soloModes = [
  { id: 'connect-four', title: '四子连线电脑练习', name: '四子连线', detail: '练落点与攻防', quick: true, strategy: true, keywords: '四子连线 电脑 AI' },
  { id: 'reversi', title: '黑白棋电脑练习', name: '黑白棋', detail: '争角与翻转', quick: true, strategy: true, keywords: '黑白棋 电脑 AI' },
  { id: 'dots-and-boxes', title: '点格棋电脑练习', name: '点格棋', detail: '画边与封格', quick: true, strategy: true, keywords: '点格棋 电脑 AI' },
  { id: 'gomoku', title: '五子棋电脑练习', name: '五子棋', detail: '连珠与防守', quick: true, strategy: true, keywords: '五子棋 电脑 AI' },
  { id: 'connect-four-puzzles', title: '四子连线残局闯关', name: '四子连线残局', detail: '9 关定向练习', quick: false, strategy: true, keywords: '四子连线 残局 闯关' },
  { id: 'twenty-four', title: '24 点单人练习', name: '24 点', detail: '算式与限时挑战', quick: true, strategy: false, keywords: '24点 24 点 算式 练习' },
  { id: 'sokoban', title: '推箱子十关解谜', name: '推箱子', detail: '绕行与顺序规划', quick: false, strategy: true, keywords: '推箱子 箱子 解谜 益智 sokoban' },
  { id: 'lights-out', title: '连灯解谜十二关', name: '连灯解谜', detail: '翻转灯阵，直到全灭', quick: false, strategy: true, keywords: '连灯 解谜 翻灯 亮灯 lights out' },
] as const satisfies ReadonlyArray<{ id: PracticeGameId; title: string; name: string; detail: string; quick: boolean; strategy: boolean; keywords: string }>;
type CatalogSuggestion = { kind: 'friend'; id: GameId } | { kind: 'solo'; id: PracticeGameId };

function draftPracticeSummary(gameId: SoloGameId): PracticeSummary[SoloGameId] {
  const draft = readSoloDraft(gameId);
  if (draft) return draft.progress.state.phase === 'finished' ? 'finished' : 'active';
  return 'loading';
}

function practiceButtonLabel(summary: PracticeSummary[SoloGameId]): string {
  if (summary === 'loading') return '打开电脑练习';
  return summary === 'finished' ? '查看上局练习' : summary === 'active' ? '继续练习' : '和电脑练习';
}

type TwentyFourSummary = 'none' | 'active' | 'finished';
function twentyFourSummary(): TwentyFourSummary {
  const draft = readTwentyFourDraft();
  return draft ? draft.progress.phase === 'finished' ? 'finished' : 'active' : 'none';
}
function twentyFourButtonLabel(summary: TwentyFourSummary): string {
  return summary === 'active' ? '继续练习' : summary === 'finished' ? '查看上组结果' : '单人练习';
}

export function HomePage({ client, onPractice, initialCatalog, onCatalogChange }: { client: GameHallClient; onPractice?: (gameId: PracticeGameId, origin?: string) => void; initialCatalog?: HomeCatalogState; onCatalogChange?: (state: HomeCatalogState) => void }) {
  const [practiceSaves, setPracticeSaves] = useState<PracticeSummary>(() => ({ 'connect-four': draftPracticeSummary('connect-four'), reversi: draftPracticeSummary('reversi'), 'dots-and-boxes': draftPracticeSummary('dots-and-boxes'), gomoku: draftPracticeSummary('gomoku') }));
  const [twentyFourSave, setTwentyFourSave] = useState<TwentyFourSummary>(twentyFourSummary);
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
  const [pendingGameId, setPendingGameId] = useState<GameId | null>(null);
  const [joinPending, setJoinPending] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [search, setSearch] = useState(initialCatalog?.search ?? '');
  const [filter, setFilter] = useState<HomeCatalogState['filter']>(initialCatalog?.filter ?? 'all');
  const [favorites, setFavorites] = useState(readFavoriteGames);
  const [selectedRules, setSelectedRules] = useState<GameCardInfo | null>(null);
  const [suggestion, setSuggestion] = useState<CatalogSuggestion | null>(null);
  const identityPanel = useRef<HTMLDivElement>(null);
  const nicknameInput = useRef<HTMLInputElement>(null);
  const soloSection = useRef<HTMLElement>(null);
  const ruleDialog = useRef<HTMLDivElement>(null);
  const ruleTrigger = useRef<HTMLElement | null>(null);
  const restoreRuleFocus = useRef(true);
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
  const openSoloCatalog = (event: MouseEvent<HTMLButtonElement>) => {
    const trigger = event.currentTarget;
    setSearch(''); setFilter('solo'); onCatalogChange?.({ search: '', filter: 'solo' });
    window.setTimeout(() => {
      if (document.activeElement !== trigger && document.activeElement !== document.body) return;
      const heading = soloSection.current?.querySelector<HTMLElement>('h3');
      heading?.focus({ preventScroll: true });
      soloSection.current?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' });
    }, 0);
  };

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
      else if (event.key?.startsWith(LIGHTS_OUT_BEST_PREFIX) && matchesArea(event, 'localStorage')) refreshLightsBests();
      else if (event.key === null) {
        if (matchesArea(event, 'sessionStorage')) refreshAttempt();
        if (matchesArea(event, 'localStorage')) refreshBests();
        if (matchesArea(event, 'sessionStorage')) refreshLightsAttempt();
        if (matchesArea(event, 'localStorage')) refreshLightsBests();
      }
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      refreshAttempt();
      refreshBests();
      refreshLightsAttempt();
      refreshLightsBests();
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
      const summary = available ? available.state.phase === 'finished' ? 'finished' : 'active' : 'none';
      setPracticeSaves((current) => current[gameId] === summary ? current : { ...current, [gameId]: summary });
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

  useEffect(() => {
    if (!selectedRules) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const background = document.querySelector<HTMLElement>('.site-shell');
    background?.setAttribute('inert', '');
    ruleDialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setSelectedRules(null); }
      if (event.key !== 'Tab') return;
      const buttons = [...(ruleDialog.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      if (!buttons.length) return;
      const first = buttons[0]!, last = buttons[buttons.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; background?.removeAttribute('inert'); if (restoreRuleFocus.current) ruleTrigger.current?.focus(); restoreRuleFocus.current = true; };
  }, [selectedRules]);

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

  function requestNickname() {
    setNicknameError('昵称请填写 1–16 个可显示字符');
    identityPanel.current?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
    if (selectedRules) window.setTimeout(() => nicknameInput.current?.focus(), 0);
    else nicknameInput.current?.focus();
  }

  function randomizeNickname() {
    setNickname((current) => generateRandomNickname(current));
    setNicknameError(null);
  }

  function openFriendCatalog(event: MouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget;
    setSearch(''); setFilter('all'); onCatalogChange?.({ search: '', filter: 'all' });
    window.setTimeout(() => {
      if (document.activeElement !== trigger && document.activeElement !== document.body) return;
      const heading = document.getElementById('friend-hub-title');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    }, 0);
  }

  async function createRoom(gameId: GameId) {
    const cleanNickname = nickname.trim();
    if (!validNickname(cleanNickname)) return requestNickname();
    setPendingGameId(gameId);
    setNicknameError(null);
    setCreateError(null);
    const result = await client.createRoom(cleanNickname, gameId);
    if (!result.ok) setCreateError(result.error.message);
    else removeRoomQueryFromAddress();
    setPendingGameId(null);
  }

  async function joinRoom() {
    const cleanNickname = nickname.trim();
    if (!validNickname(cleanNickname)) return requestNickname();
    if (roomCode.length !== 6) return setJoinError('请输入完整的 6 位邀请码');
    setJoinPending(true);
    setNicknameError(null);
    setJoinError(null);
    const result = await client.joinRoom(cleanNickname, roomCode);
    if (!result.ok) setJoinError(result.error.message);
    else removeRoomQueryFromAddress();
    setJoinPending(false);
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
    <div className="site-shell">
      <div className="ambient-backdrop" aria-hidden="true">
        <span className="ambient-orb ambient-orb-jade" />
        <span className="ambient-orb ambient-orb-gold" />
        <span className="ambient-ribbon" />
        <span className="ambient-grain" />
      </div>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="GameHall 首页">
          <span className="brand-mark"><span /></span>
          <span><strong>GameHall</strong><small>好友棋牌桌游馆</small></span>
        </a>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <Reveal distance={12}>
              <h1 className="lobby-title" tabIndex={-1}>游戏大厅</h1>
              <div className="hero-actions">
                <button className="hero-solo-link" type="button" onClick={openSoloCatalog}>单人先玩一局 <ArrowRight size={16} /></button>
                <button className="hero-catalog-link" type="button" onClick={openFriendCatalog}>和好友开一局 <ArrowRight size={16} /></button>
              </div>
            </Reveal>
          </div>

          <Reveal className="hero-editorial-reveal" delayMs={60} distance={16}>
            <div className="hero-editorial">
              <div className="identity-panel" ref={identityPanel}>
                <h2 className="identity-title">好友房</h2>
                <label className="field-label" htmlFor="nickname">你的昵称</label>
                <div className="nickname-row">
                  <button className="nickname-random" type="button" onClick={randomizeNickname} aria-label="随机昵称" title="换一个雅致昵称">
                    <Dices size={19} />
                  </button>
                  <input ref={nicknameInput} id="nickname" value={nickname} maxLength={256} aria-invalid={!!nicknameError} aria-describedby={nicknameError ? 'nickname-error' : undefined} onChange={(event) => { setNickname(event.target.value); setNicknameError(null); }} placeholder="例如：落子无悔（最多 16 字）" autoComplete="nickname" />
                </div>
                {nicknameError && <p className="identity-error" id="nickname-error" role="alert">{nicknameError}</p>}
              </div>
              <form className="invite-strip" aria-label="加入好友房" onSubmit={(event) => { event.preventDefault(); void joinRoom(); }}>
                <label className="invite-copy" htmlFor="room-code"><DoorOpen size={19} /><strong>房间邀请码</strong></label>
                <div className="invite-entry">
                  <input id="room-code" aria-label="六位房间邀请码" aria-description="也可以粘贴完整邀请链接" className="code-input" value={roomCode} onChange={(event) => { setRoomCode(parseRoomCodeInput(event.target.value)); setJoinError(null); }} placeholder="房间码或邀请链接" autoCapitalize="characters" spellCheck={false} />
                  <button className="secondary-button" type="submit" disabled={joinPending || pendingGameId !== null || client.connection !== 'online'}>{joinPending ? '正在入席' : '加入房间'}<ArrowRight size={17} /></button>
                </div>
                {joinError && <p className="invite-error" role="alert">{joinError}</p>}
              </form>
            </div>
          </Reveal>
        </section>

        <section className="catalog" aria-labelledby="catalog-title">
          <h2 id="catalog-title" className="sr-only">选择游戏</h2>

          {client.connection === 'connecting' && <ConnectingNotice />}
          {client.connection === 'offline' && (
            <div className="connection-notice" role="status">
              <span><i />{client.error?.message ?? '实时服务连接中断'}</span>
              <button type="button" onClick={client.reconnect}>重新连接</button>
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

          {createError && <p className="catalog-error" role="alert">{createError}</p>}
          {visibleSoloModes.length > 0 && <section ref={soloSection} className="solo-hub" aria-labelledby="solo-hub-title">
            <div className="solo-hub-heading"><h3 id="solo-hub-title" tabIndex={-1}>单人游乐区</h3></div>
            <div className="solo-mode-grid">{visibleSoloModes.map((mode) => {
              const buttonLabel = mode.id === 'sokoban' ? sokobanAttempt.kind === 'saved' ? sokobanAttempt.solved ? `查看第 ${sokobanAttempt.levelNumber} 关结果` : `继续第 ${sokobanAttempt.levelNumber} 关` : '进入推箱子'
                : mode.id === 'twenty-four' ? twentyFourButtonLabel(twentyFourSave)
                : mode.id === 'connect-four-puzzles' || mode.id === 'lights-out' ? '开始闯关' : practiceButtonLabel(practiceSaves[mode.id]);
              const progress = mode.id === 'sokoban' ? sokobanProgress : mode.id === 'lights-out' ? lightsProgress
                : mode.id !== 'twenty-four' && mode.id !== 'connect-four-puzzles' && practiceSaves[mode.id] === 'loading' ? '进度读取中' : '';
              return <article className={`solo-mode-card${suggestion?.kind === 'solo' && suggestion.id === mode.id ? ' is-suggested' : ''}`} key={mode.id}>
                <div className={`solo-mode-icon solo-icon-${mode.id}`} aria-hidden="true"><SoloGlyph id={mode.id} /></div>
                <div><h4>{mode.name}</h4>{progress && <span className="solo-mode-progress">{progress}</span>}</div>
                <button type="button" data-practice-game={mode.id} data-practice-origin={`hub:${mode.id}`} onClick={() => onPractice?.(mode.id, `hub:${mode.id}`)} aria-label={mode.id === 'sokoban' ? buttonLabel : `进入${mode.title}`}>{buttonLabel === '和电脑练习' ? '电脑练习' : buttonLabel} <ArrowRight size={15} /></button>
              </article>;
            })}</div>
          </section>}
          <section hidden={!visibleGames.length} className="friend-hub" aria-labelledby="friend-hub-title"><h3 id="friend-hub-title" tabIndex={-1}>好友对局</h3>
          <div className="featured-grid">
            {visibleGames.map((game, index) => (
              <Reveal className="game-card-reveal" delayMs={Math.min(index * 35, 140)} distance={0} key={game.id}>
                <div className="game-card-surface">
                    <article className={`game-card featured-card ${suggestion?.kind === 'friend' && suggestion.id === game.id ? 'is-suggested' : ''}`} id={`game-${game.id}`}>
                      <div className={`game-art accent-${game.accent}`}><span className="game-art-orbit" aria-hidden="true" /><GameGlyph kind={game.icon} /></div>
                    <div className="game-info">
                      <div className="status-line"><span className="status-live">{game.players} · {durationLabel(game)}</span></div>
                      <h4>{game.name}</h4>
                    </div>
                    <div className="card-utilities">
                      <button type="button" onClick={(event) => { ruleTrigger.current = event.currentTarget; setSelectedRules(game); }} aria-label={`查看${game.name}玩法规则`}>玩法规则</button>
                      <button type="button" aria-label={`${favorites.includes(game.id) ? '取消收藏' : '收藏'}${game.name}`} aria-pressed={favorites.includes(game.id)} onClick={() => toggleFavorite(game.id)}><Heart size={16} fill={favorites.includes(game.id) ? 'currentColor' : 'none'} /></button>
                    </div>
                    {game.id === 'connect-four' || game.id === 'reversi' || game.id === 'dots-and-boxes' || game.id === 'gomoku' ? <div className={`card-actions ${game.id === 'connect-four' ? 'has-puzzles' : ''}`}>
                      <button type="button" className="card-create" aria-label={`创建${game.name}房间`} disabled={pendingGameId !== null || joinPending || client.connection !== 'online'} onClick={() => void createRoom(game.id as GameId)}>创建房间 <ArrowRight size={16} /></button>
                      <button type="button" className="card-practice" data-practice-game={game.id} data-practice-origin={`card:${game.id}`} aria-label={`${practiceButtonLabel(practiceSaves[game.id as SoloGameId])}${game.name}`} onClick={() => onPractice?.(game.id as SoloGameId, `card:${game.id}`)}>{practiceButtonLabel(practiceSaves[game.id as SoloGameId])}</button>
                      {game.id === 'connect-four' && <button type="button" className="card-puzzles" data-practice-game="connect-four-puzzles" data-practice-origin="card:connect-four-puzzles" aria-label="四子连线残局闯关" onClick={() => onPractice?.('connect-four-puzzles', 'card:connect-four-puzzles')}>残局闯关</button>}
                    </div> : game.id === 'twenty-four' ? <div className="card-actions">
                      <button type="button" className="card-create" aria-label={`创建${game.name}房间`} disabled={pendingGameId !== null || joinPending || client.connection !== 'online'} onClick={() => void createRoom(game.id as GameId)}>创建房间 <ArrowRight size={16} /></button>
                      <button type="button" className="card-practice" data-practice-game="twenty-four" data-practice-origin="card:twenty-four" aria-label={`${twentyFourButtonLabel(twentyFourSave)}24点`} onClick={() => onPractice?.('twenty-four', 'card:twenty-four')}>{twentyFourButtonLabel(twentyFourSave)}</button>
                    </div> : <button type="button" aria-label={`创建${game.name}房间`} disabled={pendingGameId !== null || joinPending || client.connection !== 'online'} onClick={() => void createRoom(game.id as GameId)}>
                      <span>{pendingGameId === game.id ? '正在创建' : '创建房间'}</span><ArrowRight size={18} />
                    </button>}
                  </article>
                </div>
              </Reveal>
            ))}
          </div>
          </section>
          {!visibleGames.length && !visibleSoloModes.length && <div className="catalog-empty"><p>没有符合条件的游戏。</p>{search && <button type="button" onClick={() => updateSearch('')}>清空搜索</button>}{filter !== 'all' && <button type="button" onClick={() => updateFilter('all')}>查看全部</button>}</div>}

          <Reveal className="coming-reveal" delayMs={80} distance={12}>
            <details className="coming-details">
              <summary>更多玩法正在准备 · {comingGames.length} 款</summary>
            <div className="coming-grid">
              {comingGames.map((game) => (
                <article className="coming-card" key={game.id}>
                  <div className={`coming-icon accent-${game.accent}`}><GameGlyph kind={game.icon} /></div>
                  <div><span className="coming-status">开发中</span><strong>{game.name}</strong><small>{game.subtitle}</small></div>
                  <button type="button" aria-label={`${game.name}尚未开放`} disabled><LockKeyhole size={15} /></button>
                </article>
              ))}
            </div>
            </details>
          </Reveal>
        </section>
      </main>
      {selectedRules && createPortal(<div className="rules-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedRules(null); }}>
        <div ref={ruleDialog} className="rules-dialog" role="dialog" aria-modal="true" aria-labelledby="rules-title" aria-describedby="rules-description">
          <button type="button" className="rules-close" onClick={() => setSelectedRules(null)} aria-label="关闭玩法规则">×</button>
          <span>玩法规则</span><h2 id="rules-title">{selectedRules.name}</h2>
          <p id="rules-description">{selectedRules.rules}</p>
          <div className="rules-meta">{selectedRules.players} · {durationLabel(selectedRules)} · {selectedRules.difficulty}</div>
          <button type="button" className="rules-create" disabled={pendingGameId !== null || client.connection !== 'online'} onClick={() => { const gameId = selectedRules.id as GameId; restoreRuleFocus.current = false; setSelectedRules(null); void createRoom(gameId); }}>创建{selectedRules.name}房间</button>
        </div>
      </div>, document.body)}
      <footer><span>GameHall</span><p>仅供娱乐</p></footer>
    </div>
  );
}
