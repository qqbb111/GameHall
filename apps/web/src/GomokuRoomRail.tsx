import { ArrowDown, Check, RotateCcw, Smile, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { type GomokuAction, type GomokuState } from '@gamehall/game-core';
import type { RoomMemberView } from '@gamehall/protocol';

export function GomokuClock({ deadline, serverTime, running }: { deadline: number; serverTime: number; running: boolean }) {
  const initial = Math.max(0, Math.ceil((deadline - serverTime) / 1000));
  const [tick, setTick] = useState({ deadline, serverTime, seconds: initial });
  const seconds = tick.deadline === deadline && tick.serverTime === serverTime ? tick.seconds : initial;
  useEffect(() => {
    if (!running) return;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - serverTime - (performance.now() - started)) / 1000));
      setTick(previous => previous.deadline === deadline && previous.serverTime === serverTime && previous.seconds === remaining
        ? previous : { deadline, serverTime, seconds: remaining });
    }, 200);
    return () => window.clearInterval(timer);
  }, [deadline, serverTime, running]);
  return <span className="gomoku-clock" role="timer" aria-live="off" data-urgent={running && seconds <= 10 || undefined}
    title={running ? seconds <= 10 ? '即将超时' : '本手剩余时间' : '行棋计时已暂停'}>
    <small>剩余</small><b>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</b>
  </span>;
}

export function GomokuSeats({ state, members, mySeat, running, serverTime }: {
  state: GomokuState; members: RoomMemberView[]; mySeat: number; running: boolean; serverTime: number;
}) {
  return <div className="gomoku-desktop-seats">
    {[state.blackPlayer, 1 - state.blackPlayer].map(seat => {
      const member = members.find(person => person.seat === seat);
      const black = seat === state.blackPlayer;
      const current = state.phase === 'playing' && state.turn === seat;
      return <div className="gomoku-player" key={seat} data-active={current && running || undefined}>
        <span className="gomoku-player-stone" role="img" aria-label={`${black ? '黑方' : '白方'}，${member?.online ? '在线' : '离线'}${current && running ? '，正在行棋' : ''}`}>
          <i className={`turn-stone ${black ? 'black' : 'white'}`} /><i className="gomoku-online" data-offline={!member?.online || undefined} />
        </span>
        <span className="gomoku-player-name"><strong title={member?.nickname}>{member?.nickname ?? '好友已离开'}</strong>{mySeat === seat && <small>你</small>}</span>
        {current && state.deadlineAtMs != null && <GomokuClock deadline={state.deadlineAtMs} serverTime={serverTime} running={running} />}
      </div>;
    })}
  </div>;
}

export function GomokuActions({ state, mySeat, disabled, onAction, resign }: {
  state: GomokuState; mySeat: number; disabled: boolean;
  onAction: (action: GomokuAction) => Promise<unknown>; resign: ReactNode;
}) {
  const request = state.undoRequest;
  const count = state.turn === mySeat ? 2 : 1;
  const responding = request && request.requestedBy !== mySeat;
  return <>
    {responding && <div className="gomoku-request" role="status">对方请求撤回最近 {request.count} 手</div>}
    <div className="gomoku-actions" aria-label="对局操作">
      {responding ? <>
        <button type="button" disabled={disabled} onClick={() => void onAction({ type: 'respondUndo', accept: true })}><Check />同意悔棋</button>
        <button type="button" disabled={disabled} onClick={() => void onAction({ type: 'respondUndo', accept: false })}><X />拒绝悔棋</button>
      </> : <>
        <button type="button" disabled={disabled || (!request && (state.moves?.length ?? 0) < count)}
          title={request ? '正在等待对方同意，点击撤回申请' : `请求对方同意撤回最近 ${count} 手`}
          onClick={() => void onAction(request ? { type: 'cancelUndo' } : { type: 'requestUndo' })}>
          <RotateCcw />{request ? '取消申请' : '请求悔棋'}
        </button>{resign}
      </>}
    </div>
  </>;
}

export function GomokuLedger({ state, selected, visible, onSelect, onLive }: {
  state: GomokuState; selected: number | null; visible: boolean; onSelect: (n: number) => void; onLive: () => void;
}) {
  const scroll = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const savedScroll = useRef(0);
  const previousSelection = useRef(selected);
  const [away, setAway] = useState(false);
  const moves = state.moves;
  const offset = state.moveCount - (moves?.length ?? 0);
  useLayoutEffect(() => {
    if (selected === null && previousSelection.current !== null) follow.current = true;
    previousSelection.current = selected;
    const list = scroll.current;
    if (visible && list) list.scrollTop = follow.current && selected === null ? list.scrollHeight : savedScroll.current;
  }, [visible, moves, selected]);
  function jumpToEnd() {
    follow.current = true;
    setAway(false);
    onLive();
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }
  return <section hidden={!visible} role="tabpanel" id="gomoku-record-panel" aria-labelledby="gomoku-record-tab" className="gomoku-record-panel">
    <ol className="gomoku-ledger" aria-label="本局落子记录" ref={scroll} onScroll={event => {
      const list = event.currentTarget;
      if (!visible || !list.clientHeight) return;
      savedScroll.current = list.scrollTop;
      follow.current = list.scrollHeight - list.clientHeight - list.scrollTop <= 3;
      setAway(!follow.current);
    }}>
      {offset > 0 && <li className="gomoku-record-empty">早期局面未保存逐手记录</li>}
      {!state.moveCount && <li className="gomoku-record-empty">尚未落子</li>}
      {moves?.map((move, i) => {
        const n = offset + i + 1, black = move.player === state.blackPlayer, point = String.fromCharCode(65 + move.col) + (15 - move.row);
        return <li key={n}><button type="button" aria-label={`第 ${n} 手，${black ? '黑' : '白'}棋 ${point}`}
          aria-pressed={n === (selected ?? state.moveCount)} onClick={() => onSelect(n)}>
          <small>{n}</small><i aria-hidden="true" className={`turn-stone ${black ? 'black' : 'white'}`} />{point}
        </button></li>;
      })}
    </ol>
    <div className="gomoku-record-foot"><span>{selected !== null && `回看第 ${selected} 手 · `}共 {state.moveCount} 手</span>
      {away && selected === null && <button type="button" onClick={jumpToEnd}>回到最新 <ArrowDown size={15} /></button>}
    </div>
  </section>;
}

export function GomokuReactions({ choices, disabled, send }: { choices: readonly string[]; disabled: boolean; send: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !group.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  return <div className="gomoku-reactions" ref={group} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    }}>
    <button type="button" ref={trigger} disabled={disabled} aria-label="快捷表情" aria-expanded={open} onClick={() => setOpen(!open)}><Smile size={18} /></button>
    {open && <div className="gomoku-reaction-choices" role="group" aria-label="选择快捷表情">{choices.map(choice =>
      <button key={choice} type="button" disabled={disabled} aria-label={`发送 ${choice}`} onClick={() => { setOpen(false); trigger.current?.focus(); send(choice); }}>{choice}</button>)}</div>}
  </div>;
}
