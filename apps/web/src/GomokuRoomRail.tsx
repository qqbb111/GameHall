import { ArrowDown, Check, RotateCcw, Smile, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GOMOKU_TURN_MS, type GomokuAction, type GomokuState } from '@gamehall/game-core';
import type { RoomMemberView, RoomMessage } from '@gamehall/protocol';
import { gomokuMessagePreviewMs } from './gamehall-client';

const turnSeconds = GOMOKU_TURN_MS / 1000;
const urgentSeconds = 10;

export function GomokuClock({ seconds, running }: { seconds: number; running: boolean }) {
  const urgent = running && seconds <= urgentSeconds;
  return <span className="gomoku-clock" role="timer" aria-live="off" data-urgent={urgent || undefined}
    title={running ? urgent ? '即将超时' : '本手剩余时间' : '行棋计时已暂停'}>
    <small>剩余</small><b>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</b>
  </span>;
}

export function GomokuMessagePreview({ messages }: { messages: RoomMessage[] }) {
  // A visit to the board starts with the next live message, even if chat just closed.
  const [alreadyPresent] = useState(() => new Set(messages.map(message => message.messageId)));
  const lines = messages.filter(message => !alreadyPresent.has(message.messageId)).slice(-2);
  return <div className="gomoku-message-preview" role="log" aria-label="对手新消息" aria-relevant="additions">
    {lines.map((message, index) => <div key={message.messageId} className="gomoku-preview-line" data-previous={index < lines.length - 1 || undefined}>
      <span style={{ animationDuration: gomokuMessagePreviewMs + 'ms' }}>{message.content}</span>
    </div>)}
  </div>;
}

export function GomokuPlayer({ state, member, seat, mine, mobile, running, remainingSeconds, reviewControl, messagePreview }: {
  state: GomokuState; member: RoomMemberView | undefined; seat: number; mine: boolean;
  mobile: boolean; running: boolean; remainingSeconds: number | null; reviewControl?: ReactNode; messagePreview?: ReactNode;
}) {
  const black = seat === state.blackPlayer;
  const current = state.phase === 'playing' && state.turn === seat;
  const active = current && running;
  const last = state.lastMove;
  return <div className="gomoku-player" data-active={active || undefined}>
    <span className="gomoku-player-stone" role="img" aria-label={`${black ? '黑方' : '白方'}，${member?.online ? '在线' : '离线'}${active ? '，正在行棋' : ''}`}>
      {active && <svg className="gomoku-turn-ring" viewBox="0 0 40 40" aria-hidden="true"
        data-urgent={remainingSeconds !== null && remainingSeconds <= urgentSeconds || undefined}>
        <circle className="gomoku-ring-track" cx="20" cy="20" r="18" />
        <circle className="gomoku-ring-remaining" cx="20" cy="20" r="18" pathLength={turnSeconds}
          strokeDasharray={`${Math.min(remainingSeconds ?? turnSeconds, turnSeconds)} ${turnSeconds}`} transform="rotate(-90 20 20)" />
      </svg>}
      <i className={`turn-stone ${black ? 'black' : 'white'}`} /><i className="gomoku-online" data-offline={!member?.online || undefined} />
    </span>
    <span className="gomoku-player-name"><strong title={member?.nickname}>{member?.nickname ?? '好友已离开'}</strong>
      {mobile ? <small>{black ? '黑方' : '白方'}{mine && ' · 你'}
        {state.undoRequest?.requestedBy === seat && (mine ? ' · 等待同意' : ' · 请求悔棋')}</small> : mine && <small>你</small>}
    </span>
    {messagePreview}
    {current && remainingSeconds !== null && <GomokuClock seconds={remainingSeconds} running={running} />}
    {reviewControl ?? (mobile && !current && last?.player === seat && state.phase === 'playing' &&
      <span className="gomoku-last-coordinate"><small>上一手</small><b>{String.fromCharCode(65 + last.col)}{15 - last.row}</b></span>)}
  </div>;
}

export function GomokuActions({ state, mySeat, disabled, onAction, resign, mobile }: {
  state: GomokuState; mySeat: number; disabled: boolean;
  onAction: (action: GomokuAction) => Promise<unknown>; resign: ReactNode; mobile: boolean;
}) {
  const request = state.undoRequest;
  const count = state.turn === mySeat ? 2 : 1;
  const responding = request && request.requestedBy !== mySeat;
  return <>
    {responding && <div className={mobile ? 'sr-only' : 'gomoku-request'} role="status">对方请求撤回最近 {request.count} 手</div>}
    <div className="gomoku-actions" aria-label="对局操作">
      {responding ? <>
        <button type="button" disabled={disabled} onClick={() => void onAction({ type: 'respondUndo', accept: true })}><Check />同意悔棋</button>
        <button type="button" disabled={disabled} onClick={() => void onAction({ type: 'respondUndo', accept: false })}><X />拒绝悔棋</button>
      </> : <>
        <button type="button" disabled={disabled || (!request && (state.moves?.length ?? 0) < count)}
          title={request ? '正在等待对方同意，点击撤回申请' : `请求对方同意撤回最近 ${count} 手`}
          onClick={() => void onAction(request ? { type: 'cancelUndo' } : { type: 'requestUndo' })}>
          <RotateCcw />{request ? (mobile ? '撤回请求' : '取消申请') : '请求悔棋'}
        </button>{resign}
      </>}
    </div>
  </>;
}

export function GomokuLedger({ state, selected, visible, continuousReview, onSelect, onLive }: {
  state: GomokuState; selected: number | null; visible: boolean; continuousReview?: 'retain' | 'reveal'; onSelect: (n: number) => void; onLive: () => void;
}) {
  const scroll = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const savedScroll = useRef(0);
  const previousSelection = useRef(selected);
  const previousVisible = useRef(false);
  const [away, setAway] = useState(false);
  const moves = state.moves;
  const offset = state.moveCount - (moves?.length ?? 0);
  useLayoutEffect(() => {
    const changed = previousSelection.current !== selected;
    const reopened = visible && !previousVisible.current;
    if (changed && selected === null) follow.current = true;
    previousSelection.current = selected;
    previousVisible.current = visible;
    const list = scroll.current;
    if (!visible || !list) return;
    if (follow.current && selected === null) list.scrollTop = list.scrollHeight;
    else if (!continuousReview || reopened) list.scrollTop = savedScroll.current;
    else if (changed && continuousReview === 'reveal') {
      const entry = list.querySelector('[aria-pressed="true"]');
      if (entry) {
        const top = list.getBoundingClientRect().top + list.clientTop;
        const bottom = top + list.clientHeight;
        const bounds = entry.getBoundingClientRect();
        if (bounds.top < top) list.scrollTop += bounds.top - top;
        else if (bounds.bottom > bottom) list.scrollTop += bounds.bottom - bottom;
      }
    }
    if (continuousReview) {
      savedScroll.current = list.scrollTop;
      setAway(list.scrollHeight - list.clientHeight - list.scrollTop > 3);
    }
  }, [visible, moves, selected, continuousReview]);
  function jumpToEnd() {
    follow.current = true;
    setAway(false);
    onLive();
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }
  return <section hidden={!visible} role={continuousReview ? undefined : 'tabpanel'} id="gomoku-record-panel"
    aria-labelledby={continuousReview ? undefined : 'gomoku-record-tab'} className="gomoku-record-panel">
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
