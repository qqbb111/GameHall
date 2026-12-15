import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { legalReversiMoves, reversiFlips, type Player, type ReversiState } from '@gamehall/game-core';
import type { GameActionCommand } from '@gamehall/protocol';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import { ReversiScore } from './ReversiScore';
import './reversi.css';

type Cell = { row: number; col: number };
type ReversiProps = {
  state: ReversiState;
  mySeat: Player;
  active: boolean;
  opponentLabel?: string;
  myName?: string | undefined;
  opponentName?: string | undefined;
  opponentDetail?: string | undefined;
  hintCell?: Cell | null;
  availability?: OnlineGameAvailability;
  actionPending?: boolean;
  error?: boolean;
  statusRef?: Ref<HTMLHeadingElement>;
  actions?: ReactNode;
  onAction: (action: GameActionCommand['action']) => Promise<unknown>;
};

const columns = 'ABCDEFGH';
const indexOf = ({ row, col }: Cell) => row * 8 + col;
const flipDelay = (a: Cell, b: Cell) => 100 + 63 * (Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col)) - 1);

function Coordinates() {
  return <div className="rv-legends" aria-hidden="true">
    {Array.from(columns, (letter, i) => {
      const pos = `${(i + 1) * 100 / 9}%`;
      return <div key={letter}>
        <span style={{ left: pos, top: '2.79%' }}>{letter}</span>
        <span style={{ left: pos, top: '96.85%' }}>{letter}</span>
        <span style={{ left: '2.82%', top: pos }}>{i + 1}</span>
        <span style={{ left: '97.22%', top: pos }}>{i + 1}</span>
      </div>;
    })}
  </div>;
}

// Accept only a single new move, never an undo, a saved position or a repeated room snapshot.
function follows(before: ReversiState, next: ReversiState) {
  const move = next.lastMove;
  if (!move || before.phase !== 'playing' || before.turn !== move.player || next.blackPlayer !== before.blackPlayer
    || next.moveCount !== before.moveCount + 1 || before.board[indexOf(move)] !== null) return false;
  const flips = new Set(next.lastFlipped.map(indexOf));
  return flips.size > 0 && before.board.every((cell, i) => {
    if (i === indexOf(move)) return next.board[i] === move.player;
    if (flips.has(i)) return cell !== null && cell !== move.player && next.board[i] === move.player;
    return cell === next.board[i];
  });
}

function useReversiMotion(state: ReversiState) {
  const [position, setPosition] = useState<{ current: ReversiState; previous?: ReversiState }>({ current: state });
  if (position.current !== state) {
    const before = position.current;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setPosition(!reduced && follows(before, state) ? { previous: before, current: state } : { current: state });
  }
  const grid = useRef<HTMLDivElement>(null);
  const { previous } = position;
  const { lastMove, lastFlipped, blackPlayer } = state;
  const delay = previous && lastMove ? Math.max(...lastFlipped.map(p => flipDelay(lastMove, p))) + 85 : 0;
  useLayoutEffect(() => {
    const board = grid.current;
    if (!board || !previous || !lastMove) return;
    const black = lastMove.player === blackPlayer;
    const frames = Array.from({ length: 30 }, (_, i) => {
      const frame = black ? 29 - i : i;
      return {
        offset: Math.acos(1 - 2 * i / 29) / Math.PI,
        easing: 'steps(1, end)',
        backgroundImage: 'var(--rv-turns)',
        backgroundSize: '600% 500%',
        backgroundPosition: `${frame % 6 * 20}% ${Math.floor(frame / 6) * 25}%`,
      };
    });
    const animations = lastFlipped.map(p => {
      const disc = board.querySelector<HTMLElement>(`[data-index="${indexOf(p)}"] .rv-disc`);
      return disc?.animate?.(frames, { duration: 340, delay: flipDelay(lastMove, p), fill: 'backwards' });
    });
    // Retire the old score and landing layers as soon as the last flap settles.
    const done = window.setTimeout(() => setPosition({ current: state }), delay + 365);
    return () => {
      window.clearTimeout(done);
      for (const animation of animations) animation?.cancel();
    };
  }, [state, previous, lastMove, lastFlipped, blackPlayer, delay]);
  return { grid, previous, delay };
}

function outcome(state: ReversiState, mySeat: Player, opponent: string) {
  if (state.result?.type !== 'win') return '平局';
  const { reason, winner } = state.result;
  if (reason === 'resign') return winner === mySeat ? '对方认输' : '你已认输';
  if (reason === 'leave') return '对方离开';
  if (reason === 'disconnect') return '断线超时';
  return winner === mySeat ? '你赢了' : `${opponent}获胜`;
}

export function ReversiGame({ state, mySeat, active, onAction, opponentLabel = '好友', hintCell = null,
  availability, actionPending, myName, opponentName, opponentDetail, statusRef, actions, error }: ReversiProps) {
  const [focusIndex, setFocusIndex] = useState(19);
  const [aim, setAim] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const gesture = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const { grid, previous, delay } = useReversiMotion(state);
  const finished = state.phase === 'finished';
  const white = state.blackPlayer !== mySeat;
  const rival = mySeat === 0 ? 1 : 0;
  const moving = previous && !availability && !actionPending && !error ? state.lastMove : null;
  const mine = active && !moving && !finished && state.turn === mySeat && !availability && !(actionPending ?? pending);
  const legal = new Set(mine ? legalReversiMoves(state.board, mySeat).map(indexOf) : []);
  const suggestion = hintCell && legal.has(indexOf(hintCell)) ? indexOf(hintCell) : null;
  const target = suggestion ?? (aim !== null && legal.has(aim) ? aim : null);
  const flips = new Set(target === null ? [] : reversiFlips(state.board, mySeat, Math.floor(target / 8), target % 8).map(indexOf));
  const last = state.lastMove ? indexOf(state.lastMove) : -1;
  const pass = !finished && !availability && !actionPending ? state.lastPass : null;
  const turn = state.turn === mySeat ? '轮到你' : opponentLabel === '电脑' ? '电脑思考中' : '等待好友';
  const heading = moving ? `${moving.player === mySeat ? '你' : opponentLabel} ${columns[moving.col]}${moving.row + 1}`
    : onlineGameHeading(finished, outcome(state, mySeat, opponentLabel), availability, actionPending,
    error ? '等待重试' : suggestion !== null ? `建议 ${columns[suggestion % 8]}${Math.floor(suggestion / 8) + 1}`
      : pass !== null ? (pass === mySeat ? `${opponentLabel}连下` : '你继续下') : turn);
  const detail = moving ? `翻转 ${state.lastFlipped.length} 枚` : finished ? `${state.counts[mySeat]} : ${state.counts[rival]}` : suggestion !== null ? `可翻 ${flips.size} 枚`
    : pass !== null ? `${pass === mySeat ? '你' : opponentLabel}无处可下` : `已下 ${state.moveCount} 手`;

  async function place(index: number) {
    if (!legal.has(index) || pending) return;
    setAim(null);
    setPending(true);
    try { await onAction({ type: 'placeDisc', row: Math.floor(index / 8), col: index % 8 }); } finally { setPending(false); }
  }

  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    const row = Math.floor(index / 8), col = index % 8;
    let next = index;
    if (event.key === 'ArrowUp' && row > 0) next -= 8;
    else if (event.key === 'ArrowDown' && row < 7) next += 8;
    else if (event.key === 'ArrowLeft' && col > 0) next--;
    else if (event.key === 'ArrowRight' && col < 7) next++;
    else if (event.key === 'Home') next -= col;
    else if (event.key === 'End') next += 7 - col;
    else return;
    event.preventDefault();
    setAim(next);
    grid.current?.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)?.focus({ preventScroll: true });
  }

  return <section className="reversi-surface" aria-label="黑白棋对局">
    <div className={`rv-layout${finished ? ' is-finished' : ''}`}>
      <ReversiScore mine white={white} name={myName ?? '你'} detail={myName ? '你' : white ? '后手' : '先手'}
        score={state.counts[mySeat]} previous={previous?.counts[mySeat]} delay={delay} />
      <ReversiScore mine={false} white={!white} name={opponentName ?? opponentLabel}
        detail={opponentDetail ?? (white ? '先手' : '后手')} score={state.counts[rival]} previous={previous?.counts[rival]} delay={delay} />
      <div className="rv-machine">
        <div className="rv-frame">
          <Coordinates />
          <div ref={grid} className="reversi-board" role="grid" aria-label="8乘8黑白棋棋盘" aria-describedby="reversi-help"
            onPointerLeave={() => setAim(null)}
            onPointerDownCapture={event => {
              if (event.pointerType === 'mouse') { gesture.current = null; return; }
              setAim(null);
              gesture.current = { x: event.clientX, y: event.clientY, blocked: !event.isPrimary };
            }}
            onPointerMove={event => {
              const touch = gesture.current;
              if (touch && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 10) touch.blocked = true;
            }}
            onPointerCancel={() => { if (gesture.current) gesture.current.blocked = true; setAim(null); }}
            onClickCapture={event => { if (gesture.current?.blocked && event.detail) event.stopPropagation(); }}>
            {state.board.map((cell, i) => {
              const row = Math.floor(i / 8), col = i % 8;
              const legalMove = legal.has(i);
              const color = (cell ?? mySeat) === state.blackPlayer ? 'black' : 'white';
              const classes = ['reversi-cell', cell !== null && 'occupied', legalMove && 'is-legal', target === i && 'aim',
                suggestion === i && 'is-hint', last === i && 'is-last', flips.has(i) && 'target',
                previous && last === i && 'landing', previous && cell !== previous.board[i] && last !== i && 'turning'];
              return <button key={i} type="button" role="gridcell" className={classes.filter(Boolean).join(' ')} data-index={i}
                tabIndex={focusIndex === i ? 0 : -1} aria-disabled={!legalMove}
                aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${cell === null ? '空位' : color === 'black' ? '黑棋' : '白棋'}${legalMove ? '，可落子' : ''}${suggestion === i ? '，建议落点' : ''}`}
                aria-description={last === i ? '上一手' : flips.has(i) ? '将翻面' : undefined}
                onPointerEnter={event => { if (event.pointerType === 'mouse' && !event.buttons) setAim(legalMove ? i : null); }}
                onFocus={event => { setFocusIndex(i); if (event.currentTarget.matches(':focus-visible')) setAim(i); }}
                onBlur={() => setAim(null)} onKeyDown={event => key(event, i)} onClick={() => void place(i)}>
                {(cell !== null || target === i) && <i aria-hidden="true" className={`rv-disc ${color}`} />}
              </button>;
            })}
          </div>
        </div>
      </div>
      <div className="rv-readout">
        <h2 ref={statusRef} role="status" aria-live="polite" tabIndex={-1}>{heading}</h2>
        <span className="rv-count">{detail}</span>
      </div>
      {actions && <div className="rv-actions" role="group" aria-label="棋盘操作">{actions}</div>}
    </div>
    {pass !== null && <p className="sr-only" role="status">{pass === mySeat ? `你暂无合法步，已自动跳过；${opponentLabel}继续落子。` : `${opponentLabel}暂无合法步，轮到你继续落子。`}</p>}
    <p id="reversi-help" className="sr-only">方向键移动焦点，Home 到本行第 1 列，End 到第 8 列，Enter 或空格落子。</p>
  </section>;
}
