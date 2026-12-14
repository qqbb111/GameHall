import { lazy, Suspense, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { Bot, ChevronDown, Crown, Plus, Trash2, Users, X } from 'lucide-react';
import { TEXAS_HOLDEM_SEATS, type PokerLevel, type PokerSeat } from '@gamehall/game-core';
import { pokerLevels, type RoomSnapshot } from '@gamehall/protocol';
import { pokerBotName, pokerDifficultyNames } from './poker-labels';
import { defaultPokerConfig, practiceBotLevel, readPokerPractice } from './poker-practice';
import { GameArtwork } from './GameArtwork';

const Cloud = lazy(() => import('./LobbyPointCloud').catch(() => ({
  default: () => <GameArtwork kind="texas-holdem" />,
})));

export type PokerWaitingControls = {
  disabled: boolean;
  setBot: (seat: PokerSeat, level: PokerLevel | null) => void;
};

type Place = {
  seat: PokerSeat;
  name: string;
  level?: PokerLevel;
  state: 'host' | 'offline' | 'ready' | 'pending' | 'bot' | 'empty' | 'practice';
  label: string;
};

function places(room: RoomSnapshot | undefined, host: boolean): Place[] {
  const local = room ? null : readPokerPractice()?.config ?? defaultPokerConfig;
  return TEXAS_HOLDEM_SEATS.map((seat): Place => {
    const member = room?.members.find(m => m.seat === seat);
    if (member) {
      const mine = seat === room?.mySeat;
      const owner = seat === room?.hostSeat;
      const name = member.nickname;
      if (room?.practiceSeat === seat) return { seat, name, state: 'practice', label: '本机对局中' };
      if (!member.online) return { seat, name, state: 'offline', label: owner ? '房主离线' : '暂时离线' };
      if (owner) return { seat, name, state: 'host', label: mine ? '房主 · 你' : '房主' };
      return { seat, name, state: member.ready ? 'ready' : 'pending', label: (mine ? '你 · ' : '') + (member.ready ? '已准备' : '未准备') };
    }
    if (local && seat === 0) return { seat, name: '你', state: 'host', label: '本机练习' };
    const level = local && seat <= local.count ? practiceBotLevel(local, seat) : room?.botSeats?.find(b => b.seat === seat)?.level;
    if (level) return { seat, name: pokerBotName(seat), state: 'bot', level, label: pokerDifficultyNames[level] };
    return { seat, name: '', state: 'empty', label: host ? '添加电脑' : '空座位' };
  });
}

function Seat({ place, controls, inspect }: {
  place: Place; controls: PokerWaitingControls | undefined; inspect: () => void;
}) {
  const { state, seat, name, label, level } = place;
  const empty = state === 'empty';
  const button = useRef<HTMLButtonElement>(null);
  const wasEmpty = useRef(empty);
  useLayoutEffect(() => {
    const joined = wasEmpty.current && !empty;
    wasEmpty.current = empty;
    const tile = button.current;
    if (!joined || !tile?.animate || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cloud = tile.closest('.poker-lounge')?.querySelector('.lounge-cloud');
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
  const manage = Boolean(controls && level);
  const content = <>
    <span className="lounge-avatar" aria-hidden="true" style={{ '--col': seat % 4, '--row': Math.floor(seat / 4) } as CSSProperties}>
      {empty ? <Plus strokeWidth={1.5} /> : !level && Array.from(name)[0]}
    </span>
    <span className="lounge-identity">
      {!empty && <strong className="waiting-name">{name}</strong>}
      <small>{state === 'host' ? <Crown /> : level ? <Bot /> : !empty && <i />}{label}{manage && <ChevronDown />}</small>
    </span>
  </>;
  return <div className="lounge-place" data-slot={seat} data-state={state}>
    {(empty || level) && !controls ? <div className="lounge-member">{content}</div>
      : <button ref={button} type="button" className="lounge-member" aria-haspopup={empty ? undefined : 'dialog'}
          aria-label={empty ? `座位 ${seat + 1} 添加电脑` : manage ? `座位 ${seat + 1} 难度，${label}` : `${name}，${label}`}
          disabled={(empty || manage) && controls?.disabled} title={empty ? label : name + ' · ' + label}
          onClick={() => empty ? controls?.setBot(seat, 'normal') : inspect()}>{content}</button>}
  </div>;
}

function SeatDetails({ place, controls, close }: { place: Place; controls: PokerWaitingControls | undefined; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const set = (level: PokerLevel | null) => {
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
    {place.level && controls ? <>
      <div className="lounge-levels" role="group" aria-label="电脑难度">
        {pokerLevels.map(level => <button type="button" key={level} disabled={controls.disabled}
          aria-pressed={level === place.level} onClick={() => set(level)}>{pokerDifficultyNames[level]}</button>)}
      </div>
      <button type="button" className="lounge-remove" disabled={controls.disabled} aria-label={`移除座位 ${place.seat + 1} 的电脑`}
        onClick={() => set(null)}><Trash2 size={16} />移除电脑</button>
    </> : <p>{place.seat + 1} 号位 · {place.label}</p>}
  </dialog>;
}

export function PokerWaitingRoom({ room, title, headingRef, invite, action, controls, notice }: {
  room?: RoomSnapshot; title: string; headingRef?: Ref<HTMLHeadingElement>; invite?: ReactNode; action: ReactNode;
  controls?: PokerWaitingControls | undefined; notice?: string | undefined;
}) {
  const [selection, select] = useState<Place | null>(null);
  const list = places(room, !!controls);
  const count = list.filter(p => p.state !== 'empty').length;
  const current = selection && list[selection.seat];
  const visible = current && current.name === selection?.name && current.state !== 'empty' && Boolean(current.level) === Boolean(selection?.level);
  if (selection && !visible) select(null);
  return <section className="poker-lounge" aria-labelledby="waiting-title">
    <div className="lounge-meta">
      <h1 id="waiting-title" ref={headingRef} tabIndex={-1}>{title}</h1>
      <span role="status">{notice ?? (room ? '等待开局' : '本机练习')}</span><i />
      <span className="lounge-count"><Users size={16}/><b>{count}</b> / 8</span>
    </div>
    <div className="lounge-body">
      <div className="lounge-art">
        <div className="lounge-cloud" aria-hidden="true">
          <Suspense fallback={null}><Cloud game="texas-holdem" waiting /></Suspense>
        </div>
        <div className="lounge-title"><div aria-hidden="true">♠</div><h2>德州扑克</h2><span lang="en" aria-hidden="true">Texas Hold&apos;em</span></div>
      </div>
      <section className="lounge-roster" aria-label="房间成员">
        <header>入席玩家<span aria-hidden="true">♠ ♥ ♣ ♦</span></header>
        <div className="lounge-places">
          {list.map(place => <Seat key={place.seat} place={place} controls={controls} inspect={() => select(place)} />)}
        </div>
      </section>
    </div>
    <footer className="lounge-dock">{invite}{action}</footer>
    {visible && current && <SeatDetails place={current} controls={controls} close={() => select(null)} />}
  </section>;
}
