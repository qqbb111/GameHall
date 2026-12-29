import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type PointerEvent as ReactPointerEvent } from 'react';
import {
  GOMOKU_SIZE,
  type GomokuState,
  type Player,
  type TwentyFourView,
} from '@gamehall/game-core';
import type { GameActionCommand } from '@gamehall/protocol';
import { TwentyFourAnswer } from './TwentyFourAnswer';
import type { AnswerMode } from './twenty-four-combinations';
import { useBoardKeyboardContinuity } from './useBoardKeyboardContinuity';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';

type ActionHandler = (action: GameActionCommand['action']) => Promise<unknown>;
const GOMOKU_STAR_POINTS = new Set(['3,3', '3,11', '7,7', '11,3', '11,11']);
const gomokuFiles = 'ABCDEFGHIJKLMNO';
const GOMOKU_GRID_PATH = Array.from({ length: GOMOKU_SIZE }, (_, index) => (
  `M 0 ${index} H ${GOMOKU_SIZE - 1} M ${index} 0 V ${GOMOKU_SIZE - 1}`
)).join(' ');

function VictoryLaurel() {
  return <svg className="gomoku-laurel" viewBox="0 0 34 36" aria-hidden="true" focusable="false">
    <path d="M31 32C15 29 7 19 6 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path fill="currentColor" d="M7 13Q1 10 3 2Q9 5 7 13ZM10 20Q3 20 1 12Q9 13 10 20ZM15 26Q7 28 3 21Q11 19 15 26ZM23 30Q16 35 9 29Q16 25 23 30ZM9 17Q7 10 12 6Q15 13 9 17ZM14 24Q11 17 16 12Q19 19 14 24ZM22 30Q17 24 21 18Q26 24 22 30Z" />
  </svg>;
}

function GomokuBoard({ state, myTurn, onAction, hintCell, coordinates }: {
  state: GomokuState; myTurn: boolean; onAction: ActionHandler;
  hintCell: { row: number; col: number } | null; coordinates: boolean;
}) {
  const [focusIndex, setFocusIndex] = useState(7 * GOMOKU_SIZE + 7);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const gestureEpoch = useRef(0);
  const gesture = useRef<{ pointerId: number; x: number; y: number; epoch: number; scrollY: number; moved: boolean } | null>(null);
  const suppressPointerClick = useRef(false);
  const nearestEmpty = state.board[focusIndex] === null ? focusIndex : state.board.findIndex((cell, index) => cell === null && index >= focusIndex);
  const focusTarget = nearestEmpty >= 0 ? nearestEmpty : state.board.findIndex((cell) => cell === null);
  const { boardRef, onKeyDownCapture, onPointerDownCapture } = useBoardKeyboardContinuity(myTurn, focusTarget >= 0 ? `[data-cell-index="${focusTarget}"]` : null);
  const showLine = coordinates && state.phase === 'finished' && state.result?.type === 'win' && state.result.reason === 'line';
  const lineStart = state.winningLine[0];
  const lineEnd = state.winningLine.at(-1);

  useLayoutEffect(() => { gestureEpoch.current++; }, [state, myTurn]);
  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    onPointerDownCapture();
    if (!(event.target instanceof HTMLElement) || !event.target.closest('.gomoku-cell')) return;
    suppressPointerClick.current = false;
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, epoch: gestureEpoch.current, scrollY: window.scrollY, moved: false };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (current?.pointerId === event.pointerId && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 9) current.moved = true;
  }

  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    if (cancelled || current.moved || current.scrollY !== window.scrollY || current.epoch !== gestureEpoch.current) suppressPointerClick.current = true;
  }

  function moveFocus(next: number) {
    const bounded = Math.max(0, Math.min(GOMOKU_SIZE * GOMOKU_SIZE - 1, next));
    setFocusIndex(bounded);
    buttons.current[bounded]?.focus();
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const row = Math.floor(index / GOMOKU_SIZE);
    const col = index % GOMOKU_SIZE;
    if (event.key === 'ArrowUp' && row > 0) { event.preventDefault(); moveFocus(index - GOMOKU_SIZE); }
    if (event.key === 'ArrowDown' && row < GOMOKU_SIZE - 1) { event.preventDefault(); moveFocus(index + GOMOKU_SIZE); }
    if (event.key === 'ArrowLeft' && col > 0) { event.preventDefault(); moveFocus(index - 1); }
    if (event.key === 'ArrowRight' && col < GOMOKU_SIZE - 1) { event.preventDefault(); moveFocus(index + 1); }
    if ((event.key === 'Enter' || event.key === ' ') && myTurn && state.board[index] === null) {
      event.preventDefault();
      void onAction({ type: 'place', row, col });
    }
  }

  return (
    <div ref={boardRef} onKeyDownCapture={onKeyDownCapture} onPointerDownCapture={handlePointerDown} onPointerMoveCapture={handlePointerMove} onPointerUpCapture={(event) => handlePointerEnd(event, false)} onPointerCancelCapture={(event) => handlePointerEnd(event, true)} className="gomoku-board" role="grid" aria-label="15乘15五子棋棋盘" aria-describedby="gomoku-keyboard-help">
      <span className="gomoku-grid-lines" aria-hidden="true">
        <svg viewBox="-0.5 -0.5 15 15" preserveAspectRatio="none" focusable="false">
          <path d={GOMOKU_GRID_PATH} />
          <rect x="0" y="0" width="14" height="14" />
        </svg>
      </span>
      {showLine && lineStart && lineEnd && <span className="gomoku-winning-trace" aria-hidden="true">
        <svg viewBox="-0.5 -0.5 15 15" focusable="false">
          <line pathLength="1" x1={lineStart.col} y1={lineStart.row} x2={lineEnd.col} y2={lineEnd.row} />
        </svg>
      </span>}
      {state.board.map((cell, index) => {
        const row = Math.floor(index / GOMOKU_SIZE);
        const col = index % GOMOKU_SIZE;
        const isLast = state.lastMove?.row === row && state.lastMove.col === col;
        const isWin = state.winningLine.some((coord) => coord.row === row && coord.col === col);
        const isStar = GOMOKU_STAR_POINTS.has(`${row},${col}`);
        const color = cell === null ? '空位' : cell === state.blackPlayer ? '黑子' : '白子';
        return (
          <button
            ref={(element) => { buttons.current[index] = element; }}
            className={`gomoku-cell ${isStar ? 'is-star' : ''} ${myTurn && cell === null ? 'is-playable' : ''} ${isLast ? 'is-last' : ''} ${isWin ? 'is-winning' : ''} ${hintCell?.row === row && hintCell.col === col ? 'is-hint' : ''}`}
            data-cell-index={index}
            data-row={row}
            data-col={col}
            key={index}
            type="button"
            role="gridcell"
            tabIndex={index === focusIndex ? 0 : -1}
            aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${color}${isLast ? '，最近一步' : ''}${isWin ? '，获胜连线' : ''}${hintCell?.row === row && hintCell.col === col ? '，建议落点' : ''}${coordinates ? '，' + gomokuFiles[col] + (GOMOKU_SIZE - row) : ''}`}
            aria-disabled={!myTurn || cell !== null}
            onFocus={() => setFocusIndex(index)}
            onKeyDown={(event) => handleKey(event, index)}
            onClick={(event) => {
              const blocked = event.detail > 0 && (suppressPointerClick.current || gesture.current?.moved || gesture.current?.epoch !== undefined && gesture.current.epoch !== gestureEpoch.current);
              gesture.current = null;
              suppressPointerClick.current = false;
              if (!blocked && myTurn && cell === null) void onAction({ type: 'place', row, col });
            }}
          >
            {coordinates && row === 0 && <span className="gomoku-file" aria-hidden="true">{gomokuFiles[col]}</span>}
            {coordinates && col === 0 && <span className="gomoku-rank" aria-hidden="true">{GOMOKU_SIZE - row}</span>}
            {isStar && <span className="board-star" aria-hidden="true" />}
            {cell !== null && <span className={`stone ${cell === state.blackPlayer ? 'black' : 'white'}`}><i /></span>}
          </button>
        );
      })}
    </div>
  );
}

export function GomokuGame({ state, mySeat, active, onAction, opponentLabel = '对手', hintCell = null, availability, actionPending, table, statusRef }: {
  statusRef?: Ref<HTMLDivElement>;
  table?: {
    matchId?: string; heading: ReactNode; result: string | null;
    railStatus?: boolean;
    mobile?: { opponent: ReactNode; self: ReactNode; actions: ReactNode };
    layout?: { players: ReactNode; actions: ReactNode; reviewSteps?: ReactNode; recordControl?: ReactNode; recordPanel?: ReactNode };
    review?: { position: GomokuState; onReturn: () => void } | null;
  };
  state: GomokuState; mySeat: Player; active: boolean; onAction: ActionHandler; opponentLabel?: string; hintCell?: { row: number; col: number } | null; availability?: OnlineGameAvailability; actionPending?: boolean;
}) {
  const myTurn = active && state.phase === 'playing' && state.turn === mySeat;
  const matchId = table?.matchId;
  const playing = state.phase === 'playing';
  const [observed, setObserved] = useState({ matchId, sawPlay: playing });
  if (matchId !== observed.matchId || (playing && !observed.sawPlay)) {
    setObserved({ matchId, sawPlay: playing });
  }
  const outcome = state.result?.type === 'win' ? (state.result.winner === mySeat ? 'win' : 'loss') : state.result?.type;
  const verdict = outcome === 'win' ? '你赢了' : outcome === 'loss' ? `${opponentLabel}获胜` : '和棋';
  const myColor = state.blackPlayer === mySeat ? '黑方' : '白方';
  const turnLabel = onlineGameHeading(state.phase === 'finished', '本局结束', availability, actionPending, state.turn === mySeat ? '轮到你落子' : `等待${opponentLabel}落子`);
  const review = table?.review;
  const mobile = table?.mobile;
  const last = state.lastMove;
  const moves = <div className="gomoku-moves">{!table?.layout?.recordControl && <span><b>{state.moveCount}</b> 手</span>}
    {last && <span>上一手 <i className={`turn-stone ${last.player === state.blackPlayer ? 'black' : 'white'}`} aria-hidden="true" />
      {last.player === state.blackPlayer ? '黑' : '白'} <b>{gomokuFiles[last.col]}{GOMOKU_SIZE - last.row}</b></span>}</div>;
  const board = <GomokuBoard key={matchId} state={review?.position ?? state} myTurn={myTurn && !review} onAction={onAction} hintCell={hintCell} coordinates={!!table} />;
  const status = <div className={outcome && !review ? 'gomoku-verdict' : 'sr-only'} ref={statusRef} role="status" tabIndex={outcome ? -1 : undefined}>
    {review ? <span>正在回看第 {review.position.moveCount} 手</span> : outcome ? <>
      <h2 className="gomoku-verdict-title">
        {outcome === 'win' && <VictoryLaurel />}
        {verdict}
        {outcome === 'win' && <VictoryLaurel />}
      </h2>
      <p>{table?.result}</p>
    </> : <h2 className="gomoku-turn">{turnLabel}</h2>}
  </div>;
  const reviewHeading = review && <>
    <div className="gomoku-review-heading"><span>回看</span><h1>第 {review.position.moveCount} 手</h1>
      {review.position.lastMove && <span>{review.position.lastMove.player === state.blackPlayer ? '黑' : '白'} {gomokuFiles[review.position.lastMove.col]}{GOMOKU_SIZE - review.position.lastMove.row}</span>}
    </div>
    <div className="gomoku-review-controls" role="group" aria-label="回看操作">
      {table?.layout?.reviewSteps}
      <button type="button" className="gomoku-live-link gomoku-review-exit" onClick={review.onReturn}>退出回看</button>
    </div>
  </>;
  return (
    <section className="game-surface gomoku-surface" aria-label="五子棋对局" data-review={review ? true : undefined} data-outcome={table && !review ? outcome : undefined} data-live-finish={table && !review && outcome && observed.sawPlay || undefined}>
      {table ? <>
        {!mobile && <div className="surface-title room-heading">
          {reviewHeading ?? <>{table.heading}{moves}</>}
          {table.layout?.recordControl}
        </div>}
        {mobile && table.matchId && <div className="gomoku-space-notice">
          <strong>{review ? `回看第 ${review.position.moveCount} 手` : outcome ? verdict : turnLabel}</strong>
          <span>放大窗口或还原页面比例，即可查看棋盘</span>
        </div>}
        {table.layout?.players}
        <div className="gomoku-board-space">
          {mobile ? <div className="gomoku-mobile-band">{mobile.opponent}</div> : !table.railStatus && status}
          {board}
          {mobile && <div className="gomoku-mobile-band">{mobile.self}{status}</div>}
        </div>
        {table.layout?.actions}
        {table.layout?.recordPanel}
        {mobile && <footer className="gomoku-mobile-actions">{mobile.actions}</footer>}
      </> : <>
        <div className="surface-title">
          <div><span>你执 {myColor}</span><h2 aria-live="polite">{turnLabel}</h2></div>
          <div className={`turn-stone ${state.turn === state.blackPlayer ? 'black' : 'white'}`} aria-label={state.turn === state.blackPlayer ? '当前黑方回合' : '当前白方回合'} />
        </div>
        {board}
      </>}
      <p className="sr-only" id="gomoku-keyboard-help">方向键移动焦点，Enter 或空格落子。最近一步以金色圆点标记。</p>
    </section>
  );
}

export { QuoridorGame } from './QuoridorGame';

export function TwentyFourGame({ state, mySeat, active, serverNowMs, onAction, availability, actionPending, opponentName, actions, result, statusRef }: {
  state: TwentyFourView; mySeat: Player; active: boolean; serverNowMs: number; onAction: ActionHandler;
  opponentName?: string | undefined; availability?: OnlineGameAvailability; actions?: ReactNode; actionPending?: boolean;
  result?: string | null; statusRef?: Ref<HTMLDivElement>;
}) {
  const [answerMode, setAnswerMode] = useState<AnswerMode>('cards');
  const remainingMs = Math.max(0, state.deadlineAtMs - serverNowMs);
  const cooldownMs = Math.max(0, state.cooldownUntilMs[mySeat] - serverNowMs);
  const answering = state.phase === 'answering';
  const finished = state.phase === 'finished';
  const canEdit = active && answering && remainingMs > 0;
  const mine = state.scores[mySeat];
  const theirs = state.scores[mySeat === 0 ? 1 : 0];
  const status = onlineGameHeading(finished, state.winner === null ? '和局' : state.winner === mySeat ? '你赢了' : '对手获胜',
    availability, actionPending, answering ? '抢先算出 24' : '本题揭晓');
  const header = <div className="tf-roundbar tf-duel">
    <div className="tf-round"><strong>第 {state.round} 题</strong><span>先得 5 分</span></div>
    <div className="tf-track24">
      <div className="tf-score" aria-label={`比分，你 ${mine} 分，对手 ${theirs} 分`}>
        <span>你</span><b>{mine}</b><span>:</span><b>{theirs}</b><span title={opponentName}>{opponentName ?? '好友'}</span>
      </div>
      <h2 role="status">{status}</h2>
    </div>
    <div className="tf-side24">
      {answering && <span className={remainingMs <= 10_000 ? 'tf-danger' : ''} role="timer"
        aria-label={`本题剩余 ${Math.ceil(remainingMs / 1000)} 秒`}>{(remainingMs / 1000).toFixed(1)}s</span>}
      {!finished && actions}
    </div>
  </div>;
  return <section className="play-stage tf-cards-view" aria-label="24点速度对决">
    <TwentyFourAnswer key={state.round} cards={state.cards} canEdit={canEdit} canSubmit={cooldownMs <= 0} defaultMode={answerMode} onModeChange={setAnswerMode}
      showPanel={answering} onSubmit={expression => { void onAction({ type: 'submit', expression }); }}
      noteAlert={cooldownMs > 0} note={cooldownMs > 0 ? `答案不正确，${Math.ceil(cooldownMs / 1000)} 秒后可再次提交` : undefined}
      header={header} resolution={<>
        <div className="tf-console24">
          <div ref={statusRef} role="status" tabIndex={-1} className="tf-line24 tf-correct">{finished ? result ?? status
            : state.roundOutcome?.type === 'correct' ? (state.roundOutcome.winner === mySeat ? '你抢答成功' : '对手抢答成功') : '本题无人答出'}</div>
          <strong className="tf-answer24 tf-result-expression" tabIndex={0}>{state.solution ? state.solution + ' = 24' : '正在计算答案'}</strong>
        </div>
        <div className="tf-calcfoot tf-duel-end">{finished ? actions : <p>下一题即将开始…</p>}</div>
      </>} />
  </section>;
}

export { TexasHoldemGame } from './TexasHoldemGame';
