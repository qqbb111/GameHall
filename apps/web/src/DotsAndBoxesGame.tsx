import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { Eye, Trophy } from 'lucide-react';
import { applyDotsAndBoxesAction, type DotsAndBoxesState, type EdgeOrientation, type Player } from '@gamehall/game-core';
import type { GameActionCommand } from '@gamehall/protocol';
import { DotsCord } from './DotsCord';
import { DotsFinish, DotsPrize } from './DotsFinish';
import cord from './assets/dots/cord.webp';
import { useBoardKeyboardContinuity } from './useBoardKeyboardContinuity';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import './dots.css';

type Edge = { orientation: EdgeOrientation; row: number; col: number };
const indexOf = ({ row, col, orientation }: Edge) => row * 14 + col * 2 + (orientation === 'H' ? 1 : 7);
const edgeAt = (index: number): Edge => ({
  orientation: Math.floor(index / 7) % 2 === 0 ? 'H' : 'V',
  row: Math.floor(index / 14), col: Math.floor(index % 7 / 2),
});

function scorePreview(state: DotsAndBoxesState, index: number | null) {
  if (index === null) return [];
  const result = applyDotsAndBoxesAction(state, state.turn, { type: 'drawEdge', ...edgeAt(index) });
  return result.ok ? result.state.lastBoxes : [];
}

// Animate only the edge just added, never a restore, undo or resynchronised snapshot.
function useLastPlay(state: DotsAndBoxesState) {
  const [play, setPlay] = useState<{ current: DotsAndBoxesState; before?: DotsAndBoxesState }>({ current: state });
  if (play.current !== state) {
    const before = play.current;
    const edge = state.lastEdge;
    const follows = edge && state.edgeCount === before.edgeCount + 1 && edge.player === before.turn &&
      before.horizontal.every((v, i) => v === state.horizontal[i] || (edge.orientation === 'H' && i === edge.row * 3 + edge.col)) &&
      before.vertical.every((v, i) => v === state.vertical[i] || (edge.orientation === 'V' && i === edge.row * 4 + edge.col));
    setPlay(follows && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? { current: state, before } : { current: state });
  }
  return play.before;
}

function ScorePad({ mine, name, detail, score, previous, winner }: {
  mine: boolean; name: string; detail: string; score: number; previous: number | undefined; winner: boolean;
}) {
  const flip = previous !== undefined && previous < score;
  const piece = mine ? '蓝圈' : '红叉';
  return <div className={`dots-player ${mine ? 'mine' : 'theirs'}`} role="group" aria-label={`${name}，${piece}，${detail}`}>
    <div className="dots-name">
      <i aria-hidden="true" /><div className="dots-label"><strong title={name}>{name}</strong><span>{detail}</span></div>
    </div>
    <div key={score} className={`dots-pad${flip ? ' turning' : ''}`} aria-hidden="true">
      <div className="dots-leaf"><b>{score}</b></div>
      {flip && <div className="dots-leaf previous"><b>{previous}</b></div>}
      {winner && <DotsPrize />}
    </div>
    <span className="sr-only">{score} 分</span>
  </div>;
}

export function DotsAndBoxesGame({ state, mySeat, active, onAction, opponentLabel = '好友', hintEdge = null, availability, actionPending,
  myName, opponentName, opponentDetail, actions, statusRef, error }: {
  state: DotsAndBoxesState; mySeat: Player; active: boolean; availability?: OnlineGameAvailability; actionPending?: boolean;
  myName?: string | undefined; opponentName?: string | undefined; opponentDetail?: string | undefined;
  opponentLabel?: string; hintEdge?: Edge | null; actions?: ReactNode; statusRef?: Ref<HTMLHeadingElement>; error?: boolean;
  onAction: (action: GameActionCommand['action']) => Promise<unknown>;
}) {
  const before = useLastPlay(state);
  const texture = useRef<HTMLImageElement>(null);
  const rival = mySeat === 0 ? 1 : 0;
  const first = state.firstPlayer === mySeat;
  const [hover, setHover] = useState<number | null>(null);
  const touch = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const busy = actionPending ?? pending;
  const [focusIndex, setFocusIndex] = useState(0);
  const mine = active && state.phase === 'playing' && state.turn === mySeat;
  const open = Array.from({ length: 49 }, (_, index) => index).filter((index) => {
    const gridRow = Math.floor(index / 7), gridCol = index % 7;
    if (gridRow % 2 === gridCol % 2) return false;
    return gridRow % 2 === 0 ? state.horizontal[Math.floor(gridRow / 2) * 3 + Math.floor(gridCol / 2)] === null
      : state.vertical[Math.floor(gridRow / 2) * 4 + Math.floor(gridCol / 2)] === null;
  });
  const currentFocus = open.includes(focusIndex) ? focusIndex : open.toSorted((a, b) => {
    const distance = (index: number) => Math.abs(Math.floor(index / 7) - Math.floor(focusIndex / 7)) + Math.abs(index % 7 - focusIndex % 7);
    return distance(a) - distance(b) || a - b;
  })[0];
  const { boardRef, onKeyDownCapture, onPointerDownCapture } = useBoardKeyboardContinuity(
    mine && !busy, currentFocus === undefined ? null : `[data-grid-index="${currentFocus}"]`,
  );
  async function draw(orientation: EdgeOrientation, row: number, col: number) {
    const taken = orientation === 'H' ? state.horizontal[row * 3 + col] !== null : state.vertical[row * 4 + col] !== null;
    if (!mine || busy || taken) return;
    setHover(null);
    setPending(true);
    try { await onAction({ type: 'drawEdge', orientation, row, col }); } finally { setPending(false); }
  }
  function arrow(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? open[0] : open.at(-1);
      boardRef.current?.querySelector<HTMLButtonElement>(`button[data-grid-index="${target}"]`)?.focus();
      return;
    }
    const direction = event.key === 'ArrowRight' ? [0, 1] : event.key === 'ArrowLeft' ? [0, -1]
      : event.key === 'ArrowDown' ? [1, 0] : event.key === 'ArrowUp' ? [-1, 0] : null;
    if (!direction) return;
    event.preventDefault();
    const fromRow = Math.floor(index / 7), fromCol = index % 7;
    const options = open.filter((candidate) => {
      const dr = Math.floor(candidate / 7) - fromRow, dc = candidate % 7 - fromCol;
      return dr * direction[0]! + dc * direction[1]! > 0;
    }).sort((a, b) => {
      const metric = (candidate: number) => {
        const dr = Math.floor(candidate / 7) - fromRow, dc = candidate % 7 - fromCol;
        return (dr * direction[0]! + dc * direction[1]!) * 10 + Math.abs(dr * direction[1]! + dc * direction[0]!);
      };
      return metric(a) - metric(b);
    });
    const next = options[0];
    if (next === undefined) return;
    setFocusIndex(next);
    boardRef.current?.querySelector<HTMLButtonElement>(`button[data-grid-index="${next}"]`)?.focus();
  }
  const hinted = hintEdge && mine && open.includes(indexOf(hintEdge)) ? indexOf(hintEdge) : null;
  const target = mine && !busy && hover !== null && open.includes(hover) ? hover : hinted;
  const predicted = scorePreview(state, target);
  const gain = state.lastBoxes.length;
  const finished = state.phase === 'finished';
  const resultId = useId();
  const resultToggle = useRef<HTMLButtonElement>(null);
  const [resultView, setResultView] = useState<'initial' | 'review' | 'result'>('initial');
  if (!finished && resultView !== 'initial') setResultView('initial');
  const reviewing = resultView === 'review';
  const reveal = finished && !!before && resultView === 'initial';
  const winner = state.result?.type === 'win' ? state.result.winner === mySeat ? 'mine' : 'theirs' : 'draw';
  function reviewBoard() {
    setResultView('review');
    resultToggle.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!finished || reviewing) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      if (event.target instanceof Element && event.target !== document.body && !event.target.closest('.dots-surface')) return;
      reviewBoard();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [finished, reviewing]);
  const outcome = state.result?.type === 'win' ? state.result.winner === mySeat ? '你赢了' : opponentLabel + '获胜' : '平局';
  const turn = error ? '等待重试' : hinted !== null ? '试试这条边'
    : state.turn === mySeat ? gain ? '继续连线' : '轮到你'
      : opponentLabel === '电脑' ? gain ? '电脑继续' : '电脑思考中' : '等待好友连线';
  const heading = onlineGameHeading(finished, outcome, availability, actionPending, turn);
  const count = finished ? `最终比分 ${state.scores[mySeat]} 比 ${state.scores[rival]}`
    : hinted !== null ? predicted.length ? `可得 ${predicted.length} 分` : '选择空边'
      : gain ? `刚得 ${gain} 分` : `还剩 ${24 - state.edgeCount} 条边`;

  return <section className="dots-surface" aria-label="点格棋对局">
    <div className={`dots-layout${finished ? ' is-finished' : ''}${reveal ? ' is-revealing' : ''}`}>
      <div className="dots-scores">
        <ScorePad mine name={myName ?? '你'} detail={myName ? '你' : first ? '先手' : '后手'}
          score={state.scores[mySeat]} previous={before?.scores[mySeat]} winner={finished && winner === 'mine'} />
        <ScorePad mine={false} name={opponentName ?? opponentLabel} detail={opponentDetail ?? (first ? '后手' : '先手')}
          score={state.scores[rival]} previous={before?.scores[rival]} winner={finished && winner === 'theirs'} />
      </div>
      <div className="dots-plate">
        <img hidden ref={texture} src={cord} alt="" />
        <div ref={boardRef} className="dots-board" role="group" aria-label="4乘4点、3乘3格子的点格棋棋盘"
          onKeyDownCapture={onKeyDownCapture} onPointerLeave={() => setHover(null)}
          onPointerDownCapture={event => {
            onPointerDownCapture();
            touch.current = event.pointerType === 'mouse' ? null : { x: event.clientX, y: event.clientY, blocked: !event.isPrimary };
          }}
          onPointerMove={event => {
            const start = touch.current;
            if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 15) {
              start.blocked = true;
              setHover(null);
            }
          }}
          onPointerCancel={() => { if (touch.current) touch.current.blocked = true; setHover(null); }}
          onPointerUp={() => setHover(null)}>
          {Array.from({ length: 49 }, (_, index) => {
            const gridRow = Math.floor(index / 7), gridCol = index % 7;
            const style = { left: `${11 + gridCol * 13}%`, top: `${11 + gridRow * 13}%` };
            if (gridRow % 2 === 0 && gridCol % 2 === 0) return <span key={index} style={style} className="dots-point" aria-hidden="true" />;
            if (gridRow % 2 === 1 && gridCol % 2 === 1) {
              const box = Math.floor(gridRow / 2) * 3 + Math.floor(gridCol / 2);
              const owner = state.boxes[box];
              const fresh = before ? state.lastBoxes.indexOf(box) : -1;
              const marker = owner === null ? predicted.includes(box) ? 'mine preview' : '' : owner === mySeat ? 'mine' : 'theirs';
              return <span key={index} style={style} className={`dots-box ${marker} ${fresh >= 0 ? 'is-new' : ''} ${fresh === 1 ? 'second' : ''}`}
                aria-label={`第 ${Math.floor(gridRow / 2) + 1} 行第 ${Math.floor(gridCol / 2) + 1} 格${owner === null ? '，未封闭' : owner === mySeat ? '，你获得' : `，${opponentLabel}获得`}`} />;
            }
            const { orientation, row, col } = edgeAt(index);
            const vertical = orientation === 'V';
            const owner = vertical ? state.vertical[row * 4 + col] : state.horizontal[row * 3 + col];
            const last = !!state.lastEdge && indexOf(state.lastEdge) === index;
            const advice = hinted === index;
            const team = owner === null ? 'is-open' : owner === mySeat ? 'mine' : 'theirs';
            return <div key={index} style={style} className={`dots-slot ${vertical ? 'vertical' : 'horizontal'}`}>
              <button className={`dots-edge ${team} ${last ? 'is-last' : ''} ${advice ? 'is-hint' : ''}`}
                type="button" disabled={!mine || busy || owner !== null} aria-label={`${vertical ? '竖边' : '横边'}，第 ${row + 1} 行第 ${col + 1} 列${owner === null ? '，可画' : '，已画'}`}
                data-grid-index={index} tabIndex={mine && !busy && index === currentFocus ? 0 : -1}
                onFocus={() => { setFocusIndex(index); if (!document.documentElement.hasAttribute('data-pointer-input')) setHover(index); }}
                onBlur={() => setHover(null)} onKeyDown={event => arrow(event, index)}
                onPointerEnter={event => { if (event.pointerType === 'mouse' && !event.buttons) setHover(index); }}
                onPointerDown={event => { if (event.isPrimary) setHover(index); }} onPointerLeave={() => setHover(null)}
                onClick={event => { if (event.detail === 0 || !touch.current?.blocked) void draw(orientation, row, col); }} />
              {(owner !== null || target === index) &&
                <DotsCord texture={texture} mine={owner === mySeat || owner === null} vertical={vertical} moving={last && !!before} />}
            </div>;
          })}
        </div>
        {finished && <DotsFinish id={resultId} outcome={outcome} mine={state.scores[mySeat]} theirs={state.scores[rival]}
          winner={winner} reveal={reveal} reviewing={reviewing} onReview={reviewBoard} />}
      </div>
      <div className="dots-readout">
        <h2 ref={statusRef} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true">
          {finished ? <>本局结束<span className="sr-only">，{heading}，{count}</span></> : heading}
        </h2>
        {finished ? <span aria-hidden="true">{outcome}</span> : !actionPending && !availability && <span>{count}</span>}
      </div>
      {(actions || finished) && <div className="dots-actions" role="group" aria-label="棋盘操作">
        {finished && <button type="button" className="dots-toggle" ref={resultToggle} aria-controls={resultId} aria-expanded={!reviewing}
          onClick={() => setResultView(reviewing ? 'result' : 'review')}>
          {reviewing ? <><Trophy aria-hidden="true" />查看结果</> : <><Eye aria-hidden="true" />查看棋盘</>}
        </button>}
        {actions}
      </div>}
    </div>
  </section>;
}
