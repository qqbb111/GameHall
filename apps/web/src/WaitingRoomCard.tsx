import { lazy, Suspense, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode, type Ref } from 'react';
import { Bot, ChevronDown, Crown, Plus, Trash2, UserRound, Users, X } from 'lucide-react';
import { TEXAS_HOLDEM_SEATS, type PokerLevel } from '@gamehall/game-core';
import { pokerLevels, supportsBoardBots, type GameId, type PlayerSeat, type RoomSnapshot } from '@gamehall/protocol';
import { pokerBotName, pokerDifficultyNames } from './poker-labels';
import { defaultPokerConfig, practiceBotLevel, readPokerPractice } from './poker-practice';
import type { RoomPracticeGameId } from './solo-navigation';
import { gameNames } from './games';
import { GameArtwork } from './GameArtwork';

const Cloud = lazy<ComponentType<{ game: GameId; waiting: boolean }>>(() => import('./LobbyPointCloud').catch(() => ({
  default: ({ game }: { game: GameId }) => <GameArtwork kind={game} />,
})));

const subtitles: Record<GameId, string> = {
  'texas-holdem': "Texas Hold'em", gomoku: 'Gomoku', 'connect-four': 'Connect Four',
  splendor: 'Splendor', reversi: 'Reversi', 'dots-and-boxes': 'Dots and Boxes',
  'twenty-four': '24 Game', quoridor: 'Quoridor',
};

type PokerControls = { kind: 'poker'; disabled: boolean; setBot: (seat: PlayerSeat, level: PokerLevel | null) => void };
type BoardControls = { kind: 'board'; disabled: boolean; setBot: (seat: 0 | 1, occupied: boolean) => void };
type Controls = PokerControls | BoardControls;

type Place = {
  seat: PlayerSeat;
  name: string;
  level?: PokerLevel;
  state: 'host' | 'offline' | 'ready' | 'pending' | 'bot' | 'empty' | 'practice';
  label: string;
};

function places(gameId: GameId, room: RoomSnapshot | undefined, canAdd: boolean): Place[] {
  const poker = gameId === 'texas-holdem';
  const local = !room && poker ? readPokerPractice()?.config ?? defaultPokerConfig : null;
  const slots: readonly PlayerSeat[] = poker ? TEXAS_HOLDEM_SEATS : gameId === 'splendor' ? [0, 1, 2, 3]
    : !room && gameId === 'twenty-four' ? [0] : [0, 1];
  return slots.map((seat): Place => {
    const member = room?.members.find(m => m.seat === seat);
    if (member && room) {
      const mine = seat === room.mySeat;
      const owner = seat === room.hostSeat && (slots.length > 2 || room.members.length === 1);
      const name = member.nickname;
      if (room.practiceSeat === seat) return { seat, name, state: 'practice', label: '本机对局中' };
      if (!member.online) return { seat, name, state: 'offline', label: owner ? '房主离线' : '暂时离线' };
      if (owner) return { seat, name, state: 'host', label: mine ? '房主 · 你' : '房主' };
      return { seat, name, state: member.ready ? 'ready' : 'pending', label: (mine ? '你 · ' : '') + (member.ready ? '已准备' : '未准备') };
    }
    if (!room && seat === 0) return { seat, name: '你', state: 'host', label: '已入席' };
    if (supportsBoardBots(gameId) && (!room || room.boardBotSeats?.some(b => b.seat === seat))) {
      return { seat, name: '电脑玩家', state: 'bot', label: '已入席' };
    }
    const level = local && seat <= local.count ? practiceBotLevel(local, seat) : room?.botSeats?.find(b => b.seat === seat)?.level;
    if (level) return { seat, name: pokerBotName(seat), state: 'bot', level, label: pokerDifficultyNames[level] };
    return { seat, name: '', state: 'empty', label: canAdd ? '添加电脑' : '空座位' };
  });
}

function Seat({ place, controls, inspect }: {
  place: Place; controls: Controls | undefined; inspect: () => void;
}) {
  const { state, seat, name, label, level } = place;
  const empty = state === 'empty';
  const slot = useRef<HTMLDivElement>(null);
  const wasEmpty = useRef(empty);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreFocus.current || controls?.disabled) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) {
      slot.current?.querySelector<HTMLButtonElement>(empty ? 'button.lounge-member' : '.lounge-remove-bot')?.focus({ preventScroll: true });
    }
  }, [empty, controls?.disabled]);
  useLayoutEffect(() => {
    const joined = wasEmpty.current && !empty;
    wasEmpty.current = empty;
    const tile = slot.current;
    if (!joined || !tile?.animate || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cloud = tile.closest('.game-lounge')?.querySelector('.lounge-cloud');
    const avatar = tile.querySelector('.lounge-avatar');
    if (!avatar || !cloud) return;
    const from = cloud.getBoundingClientRect();
    const to = avatar.getBoundingClientRect();
    const dx = from.left + from.width / 2 - to.left - to.width / 2;
    const dy = from.top + from.height / 2 - to.top - to.height / 2;
    const flight = avatar.animate([
      { transform: `translate(${dx}px,${dy}px) scale(.45) rotate(-80deg)`, opacity: 0 },
      { transform: `translate(${dx * .55}px,${dy * .55 - 25}px) rotate(-22deg)`, opacity: 1, offset: .37 },
      { transform: 'scale(1.08)', offset: .82 }, { transform: 'none' },
    ], { duration: 530, easing: 'cubic-bezier(.26,.24,.32,1)' });
    const reveal = tile.querySelector('.lounge-identity')?.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 260, duration: 230, fill: 'backwards' });
    return () => { flight.cancel(); reveal?.cancel(); };
  }, [empty]);
  const bot = state === 'bot';
  const manage = controls?.kind === 'poker' && Boolean(level);
  const action = empty ? `座位 ${seat + 1} 添加电脑`
    : manage ? `座位 ${seat + 1} 难度，${label}` : `${name}，${label}`;
  const removeLabel = `移除座位 ${seat + 1} 的电脑`;
  function activate() {
    if (!empty) inspect();
    else if (controls?.kind === 'board' && (seat === 0 || seat === 1)) controls.setBot(seat, true);
    else if (controls?.kind === 'poker') controls.setBot(seat, 'normal');
  }
  const content = <>
    <span className="lounge-avatar" aria-hidden="true" style={{ '--col': seat % 4, '--row': Math.floor(seat / 4) } as CSSProperties}>
      {empty ? controls ? <Plus strokeWidth={1.5} /> : <UserRound /> : !bot && Array.from(name)[0]}
    </span>
    <span className="lounge-identity">
      {!empty && <strong className="waiting-name">{name}</strong>}
      <small>{state === 'host' ? <Crown /> : bot ? <Bot /> : !empty && <i />}{label}{manage && <ChevronDown />}</small>
    </span>
  </>;
  return <div ref={slot} className="lounge-place" data-slot={seat} data-state={state}
    data-bot-controls={empty || bot ? controls?.kind : undefined}>
    {(empty && !controls) || (bot && !manage) ? <div className="lounge-member">{content}</div>
      : <button type="button" className="lounge-member" aria-haspopup={empty ? undefined : 'dialog'}
          aria-label={action} disabled={(empty || bot) && controls?.disabled} title={action} onClick={activate}>{content}</button>}
    {bot && controls && <button type="button" className="lounge-remove-bot" disabled={controls.disabled}
      aria-label={removeLabel} title={removeLabel} onClick={event => {
        restoreFocus.current = event.detail === 0;
        if (controls.kind === 'poker') controls.setBot(seat, null);
        else if (seat === 0 || seat === 1) controls.setBot(seat, false);
      }}>
      <Trash2 size={16} aria-hidden="true" /><span>移除</span>
    </button>}
  </div>;
}

function SeatDetails({ place, controls, close }: { place: Place; controls: PokerControls | undefined; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const set = (level: PokerLevel) => {
    if (!controls || controls.disabled) return;
    close();
    if (place.level !== level) controls.setBot(place.seat, level);
  };
  return <dialog ref={dialog} className="lounge-dialog" aria-labelledby="lounge-name" onCancel={close}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
    }}>
    <header><h2 id="lounge-name">{place.name}</h2>
      <button type="button" aria-label="关闭座位详情" onClick={close}><X size={19} /></button>
    </header>
    {place.level && controls ?
      <div className="lounge-levels" role="group" aria-label="电脑难度">
        {pokerLevels.map(level => <button type="button" key={level} disabled={controls.disabled}
          aria-pressed={level === place.level} onClick={() => set(level)}>{pokerDifficultyNames[level]}</button>)}
      </div>
      : <p>{place.seat + 1} 号位 · {place.label}</p>}
  </dialog>;
}

type Props = ({ room: RoomSnapshot; gameId?: never } | { room?: never; gameId: RoomPracticeGameId }) & {
  title: string;
  action: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  invite?: ReactNode;
  controls?: Controls | undefined;
  notice?: string | undefined;
};

export function WaitingRoomCard({ room, gameId: localGame, title, headingRef, invite, action, controls, notice }: Props) {
  const gameId = room ? room.gameId : localGame;
  const poker = gameId === 'texas-holdem';
  const name = gameId === 'twenty-four' ? '24 点' : gameNames[gameId];
  const [selection, select] = useState<Place | null>(null);
  const list = places(gameId, room, !!controls);
  const count = list.filter(p => p.state !== 'empty').length;
  const current = selection && list[selection.seat];
  const visible = current && current.name === selection?.name && current.state !== 'empty' && Boolean(current.level) === Boolean(selection?.level);
  if (selection && !visible) select(null);
  return <section className="game-lounge" data-game={gameId} data-capacity={list.length} aria-labelledby="waiting-title">
    <div className="lounge-meta">
      <h1 id="waiting-title" ref={headingRef} tabIndex={-1}>{title}</h1>
      <span role="status">{notice ?? (!room ? '本机练习' : list.length > 2 ? '等待开局' : title)}</span><i />
      <span className="lounge-count"><Users size={16}/><b>{count}</b> / {list.length}</span>
    </div>
    <div className="lounge-body">
      <div className="lounge-art">
        <div className="lounge-cloud" aria-hidden="true">
          <Suspense fallback={null}><Cloud key={gameId} game={gameId} waiting /></Suspense>
        </div>
        <div className="lounge-title">
          <div aria-hidden="true">{poker ? '♠' : <i className="lounge-diamond" />}</div>
          <h2>{name}</h2>
          <span lang="en" aria-hidden="true">{subtitles[gameId]}</span>
        </div>
      </div>
      <section className="lounge-roster" aria-label="房间成员">
        <header>入席玩家<span aria-hidden="true">{poker ? '♠ ♥ ♣ ♦' : <>
          <i className="lounge-diamond" /><i className="lounge-diamond" /><i className="lounge-diamond" />
        </>}</span></header>
        <div className="lounge-places">
          {list.map(place => <Seat key={place.seat} place={place} controls={controls} inspect={() => select(place)} />)}
        </div>
      </section>
    </div>
    <footer className="lounge-dock">{invite}{action}</footer>
    {visible && current && <SeatDetails place={current} controls={controls?.kind === 'poker' ? controls : undefined} close={() => select(null)} />}
  </section>;
}
