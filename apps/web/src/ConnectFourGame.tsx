import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { CONNECT_FOUR_COLS, CONNECT_FOUR_ROWS, type ConnectFourState, type Player } from '@gamehall/game-core';
import type { GameActionCommand } from '@gamehall/protocol';
import { useBoardKeyboardContinuity } from './useBoardKeyboardContinuity';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import './connect-four.css';

type FourProps = {
  state: ConnectFourState;
  mySeat: Player;
  active: boolean;
  opponentLabel?: string;
  myName?: string | undefined;
  opponentName?: string | undefined;
  opponentDetail?: string | undefined;
  hintColumn?: number | null;
  availability?: OnlineGameAvailability;
  actionPending?: boolean;
  statusLabel?: string | undefined;
  statusRef?: Ref<HTMLHeadingElement>;
  actions?: ReactNode;
  onAction: (action: GameActionCommand['action']) => Promise<unknown>;
};

function PlayerStack({ mine, first, name, detail }: { mine: boolean; first: boolean; name: string; detail: string }) {
  return <div className={`four-player ${mine ? 'four-you' : 'four-rival'}`} role="group"
    aria-label={`${name}，${first ? '白棋' : '红棋'}，${detail}`}>
    <div className={`four-pile ${first ? 'is-white' : 'is-red'}`} aria-hidden="true" />
    <div className="four-identity"><strong title={name}>{name}</strong><span>{detail}</span></div>
  </div>;
}

// A restored position, an undo or a repeated room snapshot must never replay a drop.
function useDropAnimation(state: ConnectFourState) {
  const previous = useRef(state);
  const grid = useRef<HTMLDivElement>(null);
  const { moveCount, firstPlayer, lastMove } = state;
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!lastMove || before.firstPlayer !== firstPlayer || before.moveCount + 1 !== moveCount
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const index = lastMove.row * CONNECT_FOUR_COLS + lastMove.col;
    if (before.board[index] !== null || before.board.some((cell, i) => i !== index && cell !== state.board[i])) return;
    const disc = grid.current?.querySelector<HTMLElement>('.four-hole .is-last');
    if (!disc?.animate) return;
    const distance = lastMove.row + 1;
    const duration = Math.sqrt(distance) * 136;
    // The rack occludes the counter between holes. Only the counter itself moves.
    disc.animate([
      { transform: `translateY(-${distance * 100}%)`, offset: 0, easing: 'cubic-bezier(.333,0,.667,.333)' },
      { transform: 'translateY(0)', offset: .78, easing: 'ease-out' },
      { transform: `translateY(-${Math.min(distance * 1.4, 8)}%)`, offset: .88, easing: 'ease-in' },
      { transform: 'translateY(0)', offset: 1 },
    ], { duration });
    const line = grid.current?.parentElement?.querySelector('path');
    if (line && state.winningLine.length) {
      line.animate([{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }], { delay: duration, duration: 420, fill: 'backwards', easing: 'ease-out' });
    }
  }, [state, firstPlayer, moveCount, lastMove]);
  return grid;
}

function linePoint({ row, col }: { row: number; col: number }) {
  return `${col * 100 + 50} ${row * 100 + 50}`;
}

export function ConnectFourGame({ state, mySeat, active, onAction, opponentLabel = '好友', hintColumn = null,
  availability, actionPending, statusLabel, myName, opponentName, opponentDetail, actions, statusRef }: FourProps) {
  const [pending, setPending] = useState(false);
  const busy = actionPending ?? pending;
  const [hovered, setHovered] = useState<number | null>(null);
  const [focusColumn, setFocusColumn] = useState(0);
  const mine = active && state.phase === 'playing' && state.turn === mySeat;
  const first = state.firstPlayer === mySeat;
  const openColumns = Array.from({ length: CONNECT_FOUR_COLS }, (_, col) => col).filter((col) => state.board[col] === null);
  const currentColumn = openColumns.includes(focusColumn) ? focusColumn : openColumns.toSorted((a, b) =>
    Math.abs(a - focusColumn) - Math.abs(b - focusColumn) || a - b)[0];
  const { boardRef, onKeyDownCapture, onPointerDownCapture } = useBoardKeyboardContinuity(
    mine && !busy, currentColumn === undefined ? null : `[data-col="${currentColumn}"]`,
  );
  function moveFocus(event: React.KeyboardEvent<HTMLButtonElement>, col: number) {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    const next = event.key === 'Home' ? openColumns[0] : event.key === 'End' ? openColumns.at(-1)
      : event.key === 'ArrowLeft' ? openColumns.filter((candidate) => candidate < col).at(-1)
        : event.key === 'ArrowRight' ? openColumns.find((candidate) => candidate > col) : undefined;
    if (!['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (next === undefined) return;
    setFocusColumn(next);
    boardRef.current?.querySelector<HTMLButtonElement>(`[data-col="${next}"]`)?.focus();
  }
  async function drop(col: number) {
    if (!mine || busy || state.board[col] !== null) return;
    setHovered(null);
    setPending(true);
    try { await onAction({ type: 'drop', col }); } finally { setPending(false); }
  }

  const grid = useDropAnimation(state);
  const [keyboard, setKeyboard] = useState(false);
  const gesture = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const aiming = mine && !busy ? (keyboard ? currentColumn : hovered) : null;
  const start = state.winningLine[0];
  const end = state.winningLine.at(-1);
  const result = state.result;
  const winner = result?.type === 'win' && result.winner === mySeat;
  const endLabel = result?.type !== 'win' ? '平局' : result.reason === 'resign' ? (winner ? '对方认输' : '你已认输')
    : result.reason === 'leave' ? '对方离开' : result.reason === 'disconnect' ? '断线超时'
      : winner ? '你赢了' : opponentLabel + '获胜';
  const heading = statusLabel ?? onlineGameHeading(state.phase === 'finished', endLabel, availability, actionPending,
    state.turn === mySeat ? '轮到你投放棋子' : `等待${opponentLabel}投放`);

  function aim(col: number) {
    if (mine && !busy && state.board[col] === null) { setHovered(col); setKeyboard(false); }
    else setHovered(null);
  }

  return <section className="connect-four-surface" aria-label="四子连线对局">
    <div className="four-layout">
      <PlayerStack mine first={first} name={myName ?? '你'} detail={myName ? '你' : first ? '先手' : '后手'} />
      <PlayerStack mine={false} first={!first} name={opponentName ?? opponentLabel} detail={opponentDetail ?? (first ? '后手' : '先手')} />
      <div className="four-machine">
        <div className="four-frame">
          <div className="four-field" onPointerLeave={() => setHovered(null)}
            onPointerDownCapture={event => {
              if (event.pointerType === 'mouse') { gesture.current = null; return; }
              gesture.current = { x: event.clientX, y: event.clientY, blocked: !event.isPrimary };
              if (!event.isPrimary) setHovered(null);
            }}
            onPointerMove={event => {
              const touch = gesture.current;
              if (touch && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 10) {
                touch.blocked = true;
                setHovered(null);
              }
            }}
            onPointerCancel={() => { if (gesture.current) gesture.current.blocked = true; setHovered(null); }}
            onClickCapture={event => { if (gesture.current?.blocked && event.detail) event.stopPropagation(); }}>
            <div ref={boardRef} className="four-columns" role="group" aria-label="选择投放列"
              onKeyDownCapture={event => { onKeyDownCapture(event); setKeyboard(true); }}
              onPointerDownCapture={onPointerDownCapture} onBlur={() => setKeyboard(false)}>
              {Array.from({ length: CONNECT_FOUR_COLS }, (_, col) => {
                const full = state.board[col] !== null;
                return <button key={col} type="button" className={`${full ? 'is-full' : ''} ${hintColumn === col ? 'is-hint' : ''} ${aiming === col ? 'is-aim' : ''}`}
                  disabled={!mine || busy || full} data-col={col} tabIndex={mine && !busy && col === currentColumn ? 0 : -1}
                  aria-label={`投放第 ${col + 1} 列${full ? '，已满' : ''}${hintColumn === col ? '，建议落点' : ''}`}
                  onPointerEnter={() => aim(col)} onFocus={event => { setFocusColumn(col); setKeyboard(event.currentTarget.matches(':focus-visible')); }}
                  onKeyDown={event => moveFocus(event, col)} onClick={() => void drop(col)}>
                  <span>{col + 1}</span>
                </button>;
              })}
            </div>
            <div className={`four-board ${mine && !busy ? 'is-interactive' : ''} ${start ? 'has-line' : ''}`}
              ref={grid} role="grid" aria-label={`7 列 6 行四子连线棋盘，已投放 ${state.moveCount} 枚棋子`}
              onPointerLeave={() => setHovered(null)}>
              {Array.from({ length: CONNECT_FOUR_ROWS }, (_, row) => <div key={row} className="four-row" role="row">
                {Array.from({ length: CONNECT_FOUR_COLS }, (_, col) => {
                  const index = row * CONNECT_FOUR_COLS + col;
                  const cell = state.board[index];
                  const last = state.lastMove?.row === row && state.lastMove.col === col;
                  const win = state.winningLine.some(entry => entry.row === row && entry.col === col);
                  const landing = cell === null && (row === CONNECT_FOUR_ROWS - 1 || state.board[index + CONNECT_FOUR_COLS] !== null);
                  const suggested = landing && hintColumn === col;
                  const preview = landing && aiming === col;
                  const white = cell === null ? first : cell === state.firstPlayer;
                  const color = white ? 'is-white' : 'is-red';
                  return <span key={col} role="gridcell"
                    className={`four-hole ${win ? 'is-winning' : ''} ${suggested ? 'is-hint' : ''} ${preview ? 'is-preview' : ''} ${state.board[col] !== null ? 'is-full' : ''}`}
                    aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${cell === null ? '空位' : white ? '白棋' : '红棋'}${suggested ? '，建议落点' : ''}${last ? '，上一步' : ''}${win ? '，连线' : ''}`}
                    onPointerEnter={() => aim(col)} onClick={() => void drop(col)}>
                    <i aria-hidden="true" className={`${cell !== null || preview || suggested ? color : ''} ${last ? 'is-last' : ''}`} />
                  </span>;
                })}
              </div>)}
            </div>
            {start && end && <svg className={`four-line ${state.board[start.row * CONNECT_FOUR_COLS + start.col] === state.firstPlayer ? 'is-white' : ''}`}
              aria-hidden="true" viewBox="0 0 700 600" preserveAspectRatio="none">
              <path pathLength="1" d={`M${linePoint(start)} L${linePoint(end)}`} />
            </svg>}
          </div>
        </div>
      </div>
      <div className="four-readout">
        <h2 ref={statusRef} role="status" aria-live="polite" tabIndex={-1}>{heading}</h2>
        <span className="four-count">{state.moveCount} 手</span>
      </div>
      {actions && <div className="four-actions" role="group" aria-label="棋盘操作">{actions}</div>}
    </div>
  </section>;
}
