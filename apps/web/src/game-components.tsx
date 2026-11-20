import { ArrowUpRight, ClipboardList } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type PointerEvent as ReactPointerEvent } from 'react';
import {
  canPlaceQuoridorWall,
  GOMOKU_SIZE,
  type GomokuState,
  type Player,
  type QuoridorView,
  type TwentyFourView,
  type TexasHoldemView,
  type PokerCard,
  type WallOrientation,
} from '@gamehall/game-core';
import type { GameActionCommand, RoomMemberView } from '@gamehall/protocol';
import { TwentyFourAnswer } from './TwentyFourAnswer';
import type { AnswerMode } from './twenty-four-combinations';
import { useBoardKeyboardContinuity } from './useBoardKeyboardContinuity';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import { useMediaQuery } from './useMediaQuery';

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

function playerName(player: Player): string {
  return player === 0 ? '玩家一' : '玩家二';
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

export function GomokuGame({ state, mySeat, active, onAction, opponentLabel = '对手', hintCell = null, availability, actionPending, roomTable, statusRef }: {
  statusRef?: Ref<HTMLDivElement>;
  roomTable?: {
    roomId: string; heading: ReactNode; actions: ReactNode; opponentName?: string | undefined;
    result: string | null; resultAction: ReactNode; desktop?: boolean; clock?: ReactNode;
    review?: { position: GomokuState; onReturn: () => void } | null;
  };
  state: GomokuState; mySeat: Player; active: boolean; onAction: ActionHandler; opponentLabel?: string; hintCell?: { row: number; col: number } | null; availability?: OnlineGameAvailability; actionPending?: boolean;
}) {
  const myTurn = active && state.phase === 'playing' && state.turn === mySeat;
  const roomId = roomTable?.roomId;
  const playing = state.phase === 'playing';
  const [observed, setObserved] = useState({ roomId, sawPlay: playing });
  if (roomId !== observed.roomId || (playing && !observed.sawPlay)) {
    setObserved({ roomId, sawPlay: playing });
  }
  const outcome = state.result?.type === 'win' ? (state.result.winner === mySeat ? 'win' : 'loss') : state.result?.type;
  const myColor = state.blackPlayer === mySeat ? '黑方' : '白方';
  const turnLabel = onlineGameHeading(state.phase === 'finished', '本局结束', availability, actionPending, state.turn === mySeat ? '轮到你落子' : `等待${opponentLabel}落子`);
  const review = roomTable?.review;
  const last = state.lastMove;
  const moves = <div className="gomoku-moves"><span>{roomTable?.desktop ? '' : '已落 '}<b>{state.moveCount}</b> 手</span>
    {last && <span>上一手 {roomTable?.desktop && <><i className={`turn-stone ${last.player === state.blackPlayer ? 'black' : 'white'}`} aria-hidden="true" />{last.player === state.blackPlayer ? '黑' : '白'} </>}<b>{gomokuFiles[last.col]}{GOMOKU_SIZE - last.row}</b></span>}</div>;
  const board = <GomokuBoard key={roomId} state={review?.position ?? state} myTurn={myTurn && !review} onAction={onAction} hintCell={hintCell} coordinates={!!roomTable} />;
  return (
    <section className="game-surface gomoku-surface" aria-label="五子棋对局" data-review={review ? true : undefined} data-outcome={roomTable && !review ? outcome : undefined} data-live-finish={roomTable && !review && outcome && observed.sawPlay || undefined}>
      {roomTable ? <>
        <div className="surface-title room-heading">
          {review ? <div className="gomoku-review-heading"><span>回看</span><h1>第 {review.position.moveCount} 手</h1>
            {review.position.lastMove && <span>{review.position.lastMove.player === state.blackPlayer ? '黑' : '白'} {gomokuFiles[review.position.lastMove.col]}{GOMOKU_SIZE - review.position.lastMove.row}</span>}
          </div> : roomTable.heading}
          {review ? <button type="button" className="gomoku-live-link" onClick={review.onReturn}>返回实战 <ArrowUpRight size={15} /></button>
            : roomTable.desktop ? moves : null}
          <small className="gomoku-identity">你执{state.blackPlayer === mySeat ? '黑' : '白'}{roomTable.opponentName && ' · 对手 ' + roomTable.opponentName}</small>
        </div>
        <div className="gomoku-board-space">
          <div className={review || (roomTable.desktop && !outcome) ? 'sr-only' : outcome ? 'gomoku-verdict' : 'gomoku-turn-slot'} ref={statusRef} role="status" tabIndex={outcome ? -1 : undefined}>
            {review ? <span>正在回看第 {review.position.moveCount} 手</span> : outcome ? <>
              <h2 className="gomoku-verdict-title">
                {outcome === 'win' && <VictoryLaurel />}
                {outcome === 'win' ? '你赢了' : outcome === 'loss' ? '对手获胜' : '和棋'}
                {outcome === 'win' && <VictoryLaurel />}
              </h2>
              <p>{roomTable.result}</p>
            </> : <><h2 className="gomoku-turn">{turnLabel}</h2>{roomTable.clock}</>}
          </div>
          {board}
        </div>
        {!roomTable.desktop && <footer className="gomoku-foot">
          {moves}
          <div className="gomoku-foot-actions">{roomTable.actions}{roomTable.resultAction}</div>
        </footer>}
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

export function QuoridorGame({ state, mySeat, active, onAction, availability, actionPending }: { state: QuoridorView; mySeat: Player; active: boolean; onAction: ActionHandler; availability?: OnlineGameAvailability; actionPending?: boolean }) {
  const [mode, setMode] = useState<'move' | WallOrientation>('move');
  const [cellFocusIndex, setCellFocusIndex] = useState(() => state.pawns[mySeat].row * 9 + state.pawns[mySeat].col);
  const [wallFocusIndex, setWallFocusIndex] = useState(0);
  const cellButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const wallButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const myTurn = active && state.phase === 'playing' && state.turn === mySeat;
  const legalMoveKeys = new Set(state.legalMoves.map((coord) => `${coord.row},${coord.col}`));
  const goal = state.goalRows[mySeat] === 0 ? '上边' : '下边';
  const track = 'repeat(8, minmax(0, 1fr) minmax(0, .16fr)) minmax(0, 1fr)';

  const wallCandidates = useMemo(() => {
    const items: Array<{ row: number; col: number; orientation: WallOrientation; legal: boolean }> = [];
    const orientation = mode === 'move' ? 'H' : mode;
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const legal = state.wallsRemaining[mySeat] > 0 && canPlaceQuoridorWall(state, { row, col, orientation }).ok;
        items.push({ row, col, orientation, legal });
      }
    }
    return items;
  }, [mode, mySeat, state]);
  const firstLegalWallIndex = wallCandidates.findIndex((wall) => wall.legal);
  const rovingWallIndex = wallCandidates[wallFocusIndex]?.legal ? wallFocusIndex : firstLegalWallIndex;
  const wallDescription = state.walls.length === 0
    ? '当前尚未放置墙。'
    : `已放置 ${state.walls.length} 面墙：${state.walls.map((wall) => `${wall.orientation === 'H' ? '横墙' : '竖墙'}锚点第 ${wall.row + 1} 行第 ${wall.col + 1} 列`).join('；')}。`;

  function moveCellFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const row = Math.floor(index / 9);
    const col = index % 9;
    let next = index;
    if (event.key === 'ArrowUp' && row > 0) next -= 9;
    else if (event.key === 'ArrowDown' && row < 8) next += 9;
    else if (event.key === 'ArrowLeft' && col > 0) next -= 1;
    else if (event.key === 'ArrowRight' && col < 8) next += 1;
    else if ((event.key === 'Enter' || event.key === ' ') && legalMoveKeys.has(`${row},${col}`) && myTurn) {
      event.preventDefault();
      void onAction({ type: 'move', row, col });
      return;
    } else return;
    event.preventDefault();
    setCellFocusIndex(next);
    cellButtons.current[next]?.focus();
  }

  function moveWallFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let rowStep = 0;
    let colStep = 0;
    if (event.key === 'ArrowUp') rowStep = -1;
    else if (event.key === 'ArrowDown') rowStep = 1;
    else if (event.key === 'ArrowLeft') colStep = -1;
    else if (event.key === 'ArrowRight') colStep = 1;
    else if (event.key === 'Home') {
      event.preventDefault();
      if (firstLegalWallIndex >= 0) {
        setWallFocusIndex(firstLegalWallIndex);
        wallButtons.current[firstLegalWallIndex]?.focus();
      }
      return;
    } else if (event.key === 'End') {
      event.preventDefault();
      const last = wallCandidates.findLastIndex((wall) => wall.legal);
      if (last >= 0) {
        setWallFocusIndex(last);
        wallButtons.current[last]?.focus();
      }
      return;
    } else return;
    event.preventDefault();
    let row = Math.floor(index / 8) + rowStep;
    let col = index % 8 + colStep;
    while (row >= 0 && row < 8 && col >= 0 && col < 8) {
      const next = row * 8 + col;
      if (wallCandidates[next]?.legal) {
        setWallFocusIndex(next);
        wallButtons.current[next]?.focus();
        return;
      }
      row += rowStep;
      col += colStep;
    }
  }

  return (
    <section className="game-surface quoridor-surface" aria-label="路墙棋对局">
      <div className="surface-title">
        <div><span>目标：抵达棋盘{goal}</span><h2 aria-live="polite">{onlineGameHeading(state.phase === 'finished', '本局结束', availability, actionPending, state.turn === mySeat ? '轮到你行动' : '等待对手行动')}</h2></div>
        <div className="wall-counts"><b>你 {state.wallsRemaining[mySeat]}</b><span>墙</span><b>对手 {state.wallsRemaining[mySeat === 0 ? 1 : 0]}</b></div>
      </div>
      <div className="ui-choice-grid quoridor-tools" role="toolbar" aria-label="行动方式">
        <button className="ui-button" type="button" aria-pressed={mode === 'move'} onClick={() => setMode('move')}>移动棋子</button>
        <button className="ui-button" type="button" aria-pressed={mode === 'H'} disabled={state.wallsRemaining[mySeat] === 0} onClick={() => setMode('H')}>放置横墙</button>
        <button className="ui-button" type="button" aria-pressed={mode === 'V'} disabled={state.wallsRemaining[mySeat] === 0} onClick={() => setMode('V')}>放置竖墙</button>
      </div>
      <div className="quoridor-wrap">
        <p className="sr-only" id="quoridor-wall-state">{wallDescription}</p>
        <div className={`quoridor-board mode-${mode}`} style={{ gridTemplateColumns: track, gridTemplateRows: track }} role="grid" aria-label="9乘9路墙棋棋盘" aria-describedby="quoridor-wall-state">
          {Array.from({ length: 81 }, (_, index) => {
            const row = Math.floor(index / 9);
            const col = index % 9;
            const player = state.pawns.findIndex((pawn) => pawn.row === row && pawn.col === col);
            const legal = mode === 'move' && myTurn && legalMoveKeys.has(`${row},${col}`);
            return (
              <button
                ref={(element) => { cellButtons.current[index] = element; }}
                className={`quoridor-cell ${legal ? 'is-legal' : ''}`}
                style={{ gridColumn: 2 * col + 1, gridRow: 2 * row + 1 }}
                key={`cell-${row}-${col}`}
                type="button"
                role="gridcell"
                tabIndex={mode === 'move' && index === cellFocusIndex ? 0 : -1}
                aria-label={`第 ${row + 1} 行第 ${col + 1} 列${player >= 0 ? `，${player === mySeat ? '你的棋子' : '对手棋子'}` : ''}${legal ? '，可移动' : ''}`}
                aria-disabled={!legal}
                onFocus={() => setCellFocusIndex(index)}
                onKeyDown={(event) => moveCellFocus(event, index)}
                onClick={() => { if (legal) void onAction({ type: 'move', row, col }); }}
              >
                {player >= 0 && <span className={`pawn player-${player} ${player === mySeat ? 'mine' : ''}`}><i>{player === mySeat ? '你' : '友'}</i></span>}
              </button>
            );
          })}
          {state.walls.map((wall, index) => (
            <span
              aria-hidden="true"
              className={`placed-wall ${wall.orientation === 'H' ? 'horizontal' : 'vertical'}`}
              key={`wall-${index}`}
              style={wall.orientation === 'H'
                ? { gridColumn: `${2 * wall.col + 1} / span 3`, gridRow: 2 * wall.row + 2 }
                : { gridColumn: 2 * wall.col + 2, gridRow: `${2 * wall.row + 1} / span 3` }}
            />
          ))}
          {mode !== 'move' && wallCandidates.map((wall, index) => (
            <button
              ref={(element) => { wallButtons.current[index] = element; }}
              className={`wall-slot ${wall.orientation === 'H' ? 'horizontal' : 'vertical'} ${wall.legal ? 'is-legal' : ''}`}
              key={`slot-${wall.orientation}-${wall.row}-${wall.col}`}
              style={{ gridColumn: 2 * wall.col + 2, gridRow: 2 * wall.row + 2 }}
              type="button"
              disabled={!myTurn || !wall.legal}
              tabIndex={myTurn && index === rovingWallIndex ? 0 : -1}
              aria-label={`${wall.orientation === 'H' ? '横墙' : '竖墙'}，锚点第 ${wall.row + 1} 行第 ${wall.col + 1} 列${wall.legal ? '，可放置' : '，不可放置'}`}
              onFocus={() => setWallFocusIndex(index)}
              onKeyDown={(event) => moveWallFocus(event, index)}
              onClick={() => { if (myTurn && wall.legal) void onAction({ type: 'placeWall', row: wall.row, col: wall.col, orientation: wall.orientation }); }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

export function TwentyFourGame({ state, mySeat, active, serverNowMs, onAction }: { state: TwentyFourView; mySeat: Player; active: boolean; serverNowMs: number; onAction: ActionHandler }) {
  const [answerMode, setAnswerMode] = useState<AnswerMode>('cards');
  const remainingMs = Math.max(0, state.deadlineAtMs - serverNowMs);
  const cooldownMs = Math.max(0, state.cooldownUntilMs[mySeat] - serverNowMs);
  const canEdit = active && state.phase === 'answering' && remainingMs > 0;
  return (
    <section className="game-surface twenty-four-surface" aria-label="24点速度对决">
      <div className="surface-title score-title">
        <div><span>第 {state.round} 题 · 先得 5 分</span><h2 aria-live="polite">{state.phase === 'answering' ? '抢先算出 24' : state.phase === 'revealing' ? '本题揭晓' : '比赛结束'}</h2></div>
        <div className="score-board" key={`${state.scores[0]}-${state.scores[1]}`} aria-label={`比分，你 ${state.scores[mySeat]} 分，对手 ${state.scores[mySeat === 0 ? 1 : 0]} 分`}><b aria-hidden="true" className={mySeat === 0 ? 'mine' : ''}>{state.scores[0]}</b><span aria-hidden="true">:</span><b aria-hidden="true" className={mySeat === 1 ? 'mine' : ''}>{state.scores[1]}</b></div>
      </div>
      <div className="round-clock" role="timer" aria-label={`本题剩余 ${Math.ceil(remainingMs / 1000)} 秒`}>
        <div><span style={{ width: `${Math.min(100, remainingMs / 300)}%` }} /></div><strong>{(remainingMs / 1000).toFixed(1)}s</strong>
      </div>
      <TwentyFourAnswer key={state.round} cards={state.cards} canEdit={canEdit} canSubmit={cooldownMs <= 0} defaultMode={answerMode} onModeChange={setAnswerMode}
        showPanel={state.phase === 'answering'} onSubmit={(expression) => { void onAction({ type: 'submit', expression }); }}
        noteAlert={cooldownMs > 0}
        note={cooldownMs > 0 ? `答案不正确，${Math.ceil(cooldownMs / 1000)} 秒后可再次提交` : undefined} />
      {state.phase !== 'answering' && <div className="solution-card" aria-live="polite">
        <span>{state.roundOutcome?.type === 'correct' ? `${playerName(state.roundOutcome.winner!)} 抢答成功` : '本题无人答出'}</span>
        <strong>{state.solution ?? '正在计算答案'}</strong>
        {state.phase === 'revealing' && <p>下一题即将开始…</p>}
      </div>}
    </section>
  );
}

const pokerRankLabels: Record<number, string> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J' };
const pokerSuitSymbols: Record<PokerCard['suit'], string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

function pokerCardLabel(card: PokerCard): string {
  return `${pokerRankLabels[card.rank] ?? card.rank}${pokerSuitSymbols[card.suit]}`;
}

function PokerCardView({ card, hidden = false, placeholder = false, highlighted = false, dealing = false }: { card: PokerCard | null; hidden?: boolean; placeholder?: boolean; highlighted?: boolean; dealing?: boolean }) {
  if (placeholder) return <span className="poker-card is-placeholder" aria-hidden="true" />;
  if (hidden || !card) return <span className="poker-card is-hidden" aria-label="盖牌"><i className="poker-card-back" /></span>;
  const rank = pokerRankLabels[card.rank] ?? card.rank;
  const suit = pokerSuitSymbols[card.suit];
  return <span className={`poker-card ${card.suit === 'H' || card.suit === 'D' ? 'is-red' : ''} ${highlighted ? 'is-highlighted' : ''} ${dealing ? 'is-dealing' : ''}`} aria-label={`${pokerCardLabel(card)}${highlighted ? '，最佳五张牌' : ''}`}>
    <span className="poker-card-corner"><b>{rank}</b><i>{suit}</i></span><strong>{suit}</strong><span className="poker-card-corner is-bottom"><b>{rank}</b><i>{suit}</i></span>
  </span>;
}

const chipValues = [1, 5, 10, 25, 100, 500] as const;

function chipsFor(amount: number): number[] {
  const chips: number[] = [];
  let remaining = amount;
  for (const value of [...chipValues].reverse()) while (remaining >= value) { chips.push(value); remaining -= value; }
  return chips;
}

function Chip({ value, small = false }: { value: number; small?: boolean }) {
  return <span className={`poker-chip chip-${value} ${small ? 'is-small' : ''}`} data-chip-value={value} aria-hidden="true"><i>{value}</i></span>;
}

function PokerChipStack({ amount, payingOut = false }: { amount: number; payingOut?: boolean }) {
  const chips = chipsFor(amount);
  return (
    <div className={`poker-pot-stack ${payingOut ? 'is-paying-out' : ''}`} data-pot-amount={amount} aria-label={`底池筹码 ${amount}`}>
      <div className="poker-pot-chips" key={amount}>{chips.map((value, index) => <Chip key={`${value}-${index}`} value={value} small />)}</div>
      <strong>{amount}</strong>
    </div>
  );
}

function pokerSeatName(seat: number, mySeat: number, members: RoomMemberView[]): string {
  if (seat === mySeat) return '你';
  return members.find((member) => member.seat === seat)?.nickname ?? `玩家 ${seat + 1}`;
}

type PokerPresentationStage = 'stable' | 'dealing' | 'runout' | 'showdown' | 'payout';

function pokerStreetForCount(count: number): 'flop' | 'turn' | 'river' | null {
  if (count >= 5) return 'river';
  if (count >= 4) return 'turn';
  if (count >= 3) return 'flop';
  return null;
}

function pokerStreetLabel(street: 'flop' | 'turn' | 'river' | null): string {
  if (street === 'flop') return '翻牌';
  if (street === 'turn') return '转牌';
  if (street === 'river') return '河牌';
  return '发牌';
}

export function TexasHoldemGame({ state, snapshotVersion = 0, mySeat, active, members = [], onAction, onPresentationLockChange, availability, actionPending }: { state: TexasHoldemView; snapshotVersion?: number; mySeat: number; active: boolean; members?: RoomMemberView[]; onAction: ActionHandler; onPresentationLockChange?: (locked: boolean) => void; availability?: OnlineGameAvailability; actionPending?: boolean }) {
  const settlementId = useId();
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const me = state.players.find((player) => player.seat === mySeat);
  const communityCount = state.communityCards.length;
  const communityCardIds = state.communityCards.map((card) => card.id).join(',');
  const [selectedWager, setSelectedWager] = useState<{ snapshotVersion: number; chips: number[] }>({ snapshotVersion, chips: [] });
  const [displayedCommunityCount, setDisplayedCommunityCount] = useState(state.communityCards.length);
  const [presentationStage, setPresentationStage] = useState<PokerPresentationStage>('stable');
  const [presentationStreet, setPresentationStreet] = useState(pokerStreetForCount(state.communityCards.length));
  const [animatedCommunityCardIds, setAnimatedCommunityCardIds] = useState<Set<number>>(() => new Set());
  const [burning, setBurning] = useState(false);
  const [showdownVisible, setShowdownVisible] = useState(state.phase === 'hand-complete' || state.phase === 'finished');
  const [payoutActive, setPayoutActive] = useState(false);
  const previousSnapshotRef = useRef({ version: snapshotVersion, handNumber: state.handNumber, phase: state.phase, communityCount: state.communityCards.length });
  const timersRef = useRef<number[]>([]);
  // The ref is only the transition baseline; it is updated by the presentation effect below.
  /* eslint-disable react-hooks/refs */
  const previousSnapshot = previousSnapshotRef.current;
  const selectedChips = selectedWager.snapshotVersion === snapshotVersion ? selectedWager.chips : [];
  const selectedAmount = selectedChips.reduce((sum, value) => sum + value, 0);
  const isNewSnapshot = snapshotVersion !== previousSnapshot.version;
  const sameHandHasNewCards = state.handNumber === previousSnapshot.handNumber && state.communityCards.length > previousSnapshot.communityCount;
  const reachesSettlement = ['hand-complete', 'finished'].includes(state.phase) && !['hand-complete', 'finished'].includes(previousSnapshot.phase);
  const pendingSnapshotPresentation = isNewSnapshot && (sameHandHasNewCards || reachesSettlement);
  const presentationLocked = !reducedMotion && (presentationStage !== 'stable' || pendingSnapshotPresentation);
  /* eslint-enable react-hooks/refs */
  const canAct = Boolean(!presentationLocked && active && me?.seat === state.turn && me.availableActions.some((action) => action !== 'readyNextHand'));
  const wagerMin = me?.minimumWager ?? 0;
  const wagerMax = me?.maximumWager ?? 0;
  const wagerType = me?.availableActions.includes('bet') ? 'bet' : 'raise';
  const minimumAdditional = Math.max(0, wagerMin - (me?.streetCommitted ?? 0));
  const maximumAdditional = Math.max(0, wagerMax - (me?.streetCommitted ?? 0));
  const selectedTarget = (me?.streetCommitted ?? 0) + selectedAmount;
  const wagerValid = selectedAmount >= minimumAdditional && selectedAmount <= maximumAdditional;

  function submitWager() {
    if (!me || !canAct || !me.availableActions.includes(wagerType) || !wagerValid) return;
    void onAction({ type: wagerType, amount: selectedTarget });
  }

  useLayoutEffect(() => {
    onPresentationLockChange?.(presentationLocked);
  }, [onPresentationLockChange, presentationLocked]);

  useEffect(() => {
    const clearTimers = () => {
      for (const timer of timersRef.current) window.clearTimeout(timer);
      timersRef.current = [];
    };
    const schedule = (delay: number, callback: () => void) => {
      const timer = window.setTimeout(callback, delay);
      timersRef.current.push(timer);
    };
    const previous = previousSnapshotRef.current;
    if (snapshotVersion === previous.version && !reducedMotion) return clearTimers;
    previousSnapshotRef.current = { version: snapshotVersion, handNumber: state.handNumber, phase: state.phase, communityCount };
    clearTimers();
    const addedFrom = previous.communityCount;
    const addedTo = communityCount;
    const addedCards = addedTo > addedFrom;
    const settled = state.phase === 'hand-complete' || state.phase === 'finished';
    const showdown = state.lastHandResult?.reason === 'showdown' && settled;
    const runout = showdown && addedCards;
    const settlementArrived = settled && !['hand-complete', 'finished'].includes(previous.phase);
    if (reducedMotion || state.handNumber !== previous.handNumber || (!addedCards && !settlementArrived)) {
      setDisplayedCommunityCount(communityCount);
      setPresentationStreet(pokerStreetForCount(communityCount));
      setPresentationStage('stable');
      setShowdownVisible(settled);
      setPayoutActive(false);
      setBurning(false);
      setAnimatedCommunityCardIds(new Set());
      return clearTimers;
    }
    setShowdownVisible(!showdown);
    setPayoutActive(false);
    setDisplayedCommunityCount(Math.min(addedFrom, addedTo));
    setPresentationStage(addedCards ? (runout ? 'runout' : 'dealing') : showdown ? 'showdown' : 'payout');
    setAnimatedCommunityCardIds(new Set());
    const cardIds = communityCardIds.split(',').map(Number);
    let cursor = 0;
    let lastRevealAt = 0;
    for (let index = addedFrom; index < addedTo; index += 1) {
      const newStreet = index === 0 || index === 3 || index === 4;
      if (newStreet) {
        schedule(cursor, () => { setBurning(true); setPresentationStreet(pokerStreetForCount(index + 1)); });
        cursor += 100;
        schedule(cursor, () => setBurning(false));
      }
      const revealAt = cursor;
      lastRevealAt = revealAt;
      const cardId = cardIds[index]!;
      schedule(revealAt, () => {
        setDisplayedCommunityCount(index + 1);
        setAnimatedCommunityCardIds((ids) => new Set(ids).add(cardId));
      });
      schedule(revealAt + 230, () => {
        setAnimatedCommunityCardIds((ids) => {
          const next = new Set(ids);
          next.delete(cardId);
          return next;
        });
      });
      cursor += 260;
      if (runout && (index === 2 || index === 3)) cursor += 80;
    }
    const boardFinishAt = addedCards ? lastRevealAt + 240 : 0;
    if (showdown) {
      schedule(boardFinishAt, () => { setShowdownVisible(true); setPresentationStage('showdown'); });
      schedule(boardFinishAt + 200, () => { setPayoutActive(true); setPresentationStage('payout'); });
      schedule(boardFinishAt + 460, () => { setPayoutActive(false); setPresentationStage('stable'); });
    } else if (settlementArrived) {
      schedule(boardFinishAt, () => { setPayoutActive(true); setPresentationStage('payout'); });
      schedule(boardFinishAt + 260, () => { setPayoutActive(false); setPresentationStage('stable'); });
    } else {
      schedule(boardFinishAt, () => setPresentationStage('stable'));
    }
    return clearTimers;
  }, [communityCardIds, communityCount, reducedMotion, snapshotVersion, state.handNumber, state.lastHandResult?.reason, state.phase]);

  useEffect(() => () => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
  }, []);

  const settlement = state.lastHandResult;
  const winningCardIds = new Set(!presentationLocked && showdownVisible ? settlement?.hands.flatMap((hand) => hand.value.bestFive.map((card) => card.id)) ?? [] : []);
  const readyCount = state.players.filter((player) => !player.eliminated && player.readyForNextHand).length;
  const liveCount = state.players.filter((player) => !player.eliminated).length;
  const showSettlement = Boolean(settlement && ['hand-complete', 'finished'].includes(state.phase) && !presentationLocked && showdownVisible);
  const inferredRunout = pendingSnapshotPresentation && state.lastHandResult?.reason === 'showdown' && sameHandHasNewCards;
  const runoutActive = presentationStage === 'runout' || inferredRunout;
  const concealShowdownOutcome = Boolean(settlement?.reason === 'showdown' && presentationLocked);
  const showPotChips = state.pot > 0 && !showSettlement;
  const stageLabel = presentationLocked
    ? `${runoutActive ? 'ALL-IN · ' : ''}${presentationStage === 'payout' ? '筹码结算中' : presentationStage === 'showdown' ? '摊牌揭晓' : `${pokerStreetLabel(presentationStreet ?? pokerStreetForCount(Math.max(3, displayedCommunityCount + 1)))}发牌中`}`
    : state.phase === 'hand-complete' ? onlineGameHeading(false, '', availability, actionPending, '本手结算')
      : onlineGameHeading(state.phase === 'finished', '整局结束', availability, actionPending, state.turn === mySeat ? '轮到你行动' : '等待好友行动');

  return (
    <section className={`game-surface texas-holdem-surface ${presentationLocked ? 'is-presenting' : ''} ${runoutActive ? 'is-runout' : ''} ${payoutActive ? 'is-payout-active' : ''}`} aria-label="德州扑克牌桌">
      <div className="surface-title poker-title">
        <div className="poker-table-heading">
          <span>第 {state.handNumber} 手<span className="poker-blinds"> · 无限注 · 固定盲注 10 / 20</span></span>
          <h2 className={showSettlement ? 'sr-only' : undefined} aria-live="polite">{stageLabel}</h2>
          {showSettlement && <div className="poker-hand-tools">
            <button type="button" className="ui-button poker-settlement-toggle" aria-label="结算明细" aria-haspopup="dialog" popoverTarget={settlementId}><ClipboardList size={17} aria-hidden="true" /><span>结算明细</span></button>
            {state.phase === 'hand-complete' && (me?.availableActions.includes('readyNextHand')
              ? <button type="button" className="ui-button is-primary poker-ready-hand" aria-label="准备下一手" aria-description={`下一手确认 ${readyCount}/${liveCount}`} disabled={!active} onClick={() => void onAction({ type: 'readyNextHand' })}>准备下一手 <small>{readyCount}/{liveCount}</small></button>
              : <span className="poker-ready-count" role="status">{me?.readyForNextHand ? '已确认' : '下一手确认'} {readyCount}/{liveCount}</span>)}
          </div>}
        </div>
        <div className="poker-pot-summary"><small>{showSettlement ? '本手总池' : '底池'}</small><strong>{state.pot}</strong></div>
      </div>
      {showSettlement && settlement && (
        <section id={settlementId} className="poker-settlement" popover="auto" role="dialog" aria-label={`第 ${settlement.handNumber} 手结算`}>
          <div className="poker-settlement-heading">
            <div><span>第 {settlement.handNumber} 手结算</span><h3>{settlement.reason === 'fold' ? `${pokerSeatName(settlement.winners[0]!, mySeat, members)} 收下底池` : `${settlement.winners.map((seat) => pokerSeatName(seat, mySeat, members)).join('、')} 摊牌获胜`}</h3></div>
            <button className="ui-button" type="button" popoverTarget={settlementId} popoverTargetAction="hide">关闭</button>
          </div>
          <p className="poker-payout-summary">{settlement.payouts.map((payout) => `${pokerSeatName(payout.seat, mySeat, members)} +${payout.amount}`).join(' · ')}</p>
          {settlement.reason === 'fold' ? <p className="poker-fold-result">其他玩家均已弃牌，未弃牌玩家直接获得底池；未摊牌的手牌继续保密。</p> : (
            <div className="poker-showdown-list">
              {settlement.hands.map((hand) => {
                const player = state.players.find((item) => item.seat === hand.seat);
                const winner = settlement.winners.includes(hand.seat);
                return <article className={winner ? 'is-winner' : ''} key={hand.seat}>
                  <div><strong>{pokerSeatName(hand.seat, mySeat, members)}</strong><span>{hand.value.label}</span><small>比较值 {hand.value.tiebreakers.map((rank) => pokerRankLabels[rank] ?? rank).join(' · ')}</small></div>
                  <div className="poker-result-cards">{player?.holeCards?.map((card) => <PokerCardView key={card.id} card={card} highlighted={winningCardIds.has(card.id)} />)}</div>
                </article>;
              })}
            </div>
          )}
          <div className="poker-pot-results">{settlement.pots.map((pot, index) => <span key={`${pot.amount}-${index}`}><small>{index === 0 ? '主池' : `边池 ${index}`}</small><b>{pot.amount}</b><em>→ {pot.winners.map((seat) => pokerSeatName(seat, mySeat, members)).join('、')}</em></span>)}</div>
          {state.phase === 'hand-complete' && <div className="poker-next-hand">
            <span>下一手确认 <b>{readyCount}/{liveCount}</b></span>
            {state.players.filter((player) => !player.eliminated).map((player) => <small className={player.readyForNextHand ? 'is-ready' : ''} key={player.seat}>{pokerSeatName(player.seat, mySeat, members)} · {player.readyForNextHand ? '已确认' : '等待确认'}</small>)}
            {me?.readyForNextHand && <strong>已确认，等待其他玩家</strong>}
          </div>}
        </section>
      )}
      <div className="poker-felt">
        <div className="poker-community" aria-label={`公共牌，共 ${displayedCommunityCount} 张`}>
          <div className="poker-deck" aria-hidden="true"><span className="poker-deck-card" /><small>牌堆</small></div>
          {burning && <span className="poker-burn-card" aria-hidden="true"><i className="poker-card-back" /></span>}
          {state.communityCards.slice(0, displayedCommunityCount).map((card) => <PokerCardView key={card.id} card={card} dealing={animatedCommunityCardIds.has(card.id)} highlighted={winningCardIds.has(card.id)} />)}
          {Array.from({ length: 5 - displayedCommunityCount }, (_, index) => <PokerCardView key={`empty-${index}`} card={null} placeholder />)}
        </div>
        <div className={`poker-pot-tray ${payoutActive ? 'is-paying-out' : ''} ${showPotChips ? '' : 'is-settled'}`} aria-label={showPotChips ? `当前底池 ${state.pot}` : '底池筹码已结算'}>
          {showPotChips && <PokerChipStack amount={state.pot} payingOut={payoutActive} />}
        </div>
      </div>
      <div className="poker-seats" aria-label="玩家座位">
        {state.players.map((player) => {
          const isMine = player.seat === mySeat;
          const isTurn = player.seat === state.turn;
          const isShowdownParticipant = settlement?.reason === 'showdown' && settlement.hands.some((hand) => hand.seat === player.seat);
          const visuallyEliminated = player.eliminated && !concealShowdownOutcome;
          const revealHoleCards = isMine || !['hand-complete', 'finished'].includes(state.phase) || (showdownVisible && settlement?.reason === 'showdown');
          return (
            <article className={`poker-seat ${isMine ? 'is-mine' : ''} ${isTurn ? 'is-turn' : ''} ${player.folded ? 'is-folded' : ''} ${visuallyEliminated ? 'is-eliminated' : ''} ${payoutActive && settlement?.winners.includes(player.seat) ? 'is-payout-target' : ''}`} key={player.seat}>
              <div className="poker-seat-heading"><strong>{pokerSeatName(player.seat, mySeat, members)}</strong><span>{concealShowdownOutcome && isShowdownParticipant ? 'All-in' : player.eliminated ? '已淘汰' : player.allIn ? 'All-in' : player.folded ? '已弃牌' : `筹码 ${player.stack}`}</span></div>
              <div className="poker-hole-cards" aria-label={isMine ? '你的手牌' : '对手手牌'}>
                {player.holeCards && revealHoleCards ? player.holeCards.map((card) => <PokerCardView key={card.id} card={card} highlighted={winningCardIds.has(card.id)} />) : player.eliminated && !player.holeCards ? <span className="poker-eliminated-mark">OUT</span> : <><PokerCardView card={null} hidden /><PokerCardView card={null} hidden /></>}
              </div>
              <small>投入 {player.totalCommitted}{player.seat === state.dealerSeat ? ' · 庄' : ''}{player.seat === state.smallBlindSeat ? ' · 小盲' : ''}{player.seat === state.bigBlindSeat ? ' · 大盲' : ''}</small>
            </article>
          );
        })}
      </div>
      {canAct && me && (
        <div className="poker-actions" role="toolbar" aria-label="德州扑克操作">
          <div className="ui-choice-grid poker-decisions">
            {me.availableActions.includes('fold') && <button type="button" className="ui-button" onClick={() => void onAction({ type: 'fold' })}>弃牌</button>}
            {me.availableActions.includes('check') && <button type="button" className="ui-button is-primary" onClick={() => void onAction({ type: 'check' })}>过牌</button>}
            {me.availableActions.includes('call') && <button type="button" className="ui-button is-primary" onClick={() => void onAction({ type: 'call' })}>跟注 {me.toCall}</button>}
            {me.availableActions.includes('allIn') && <button type="button" className="ui-button is-danger" onClick={() => void onAction({ type: 'allIn' })}>All-in</button>}
          </div>
          {(me.availableActions.includes('bet') || me.availableActions.includes('raise')) && (
            <div className="poker-wager-control">
              <div className="poker-wager-summary" aria-live="polite"><span>本次投入 <b>{selectedAmount}</b></span><span>本轮下注至 <b>{selectedTarget}</b></span></div>
              <div className="poker-chip-tray" aria-label="选择筹码">
                {chipValues.map((value) => <button type="button" key={value} aria-label={`添加 ${value} 筹码`} disabled={selectedAmount + value > maximumAdditional} onClick={() => setSelectedWager({ snapshotVersion, chips: [...selectedChips, value] })}><Chip value={value} /></button>)}
              </div>
              <div className="poker-selected-stack" aria-label={`已选择 ${selectedAmount} 筹码`}>{selectedChips.slice(-9).map((value, index) => <Chip key={`${value}-${index}`} value={value} small />)}</div>
              <div className="poker-wager-buttons">
                <button type="button" className="ui-button" disabled={selectedChips.length === 0} onClick={() => setSelectedWager({ snapshotVersion, chips: selectedChips.slice(0, -1) })}>撤回一枚</button>
                <button type="button" className="ui-button" disabled={selectedChips.length === 0} onClick={() => setSelectedWager({ snapshotVersion, chips: [] })}>清空</button>
                <button type="button" className="ui-button" onClick={() => setSelectedWager({ snapshotVersion, chips: chipsFor(minimumAdditional) })}>最小{wagerType === 'bet' ? '下注' : '加注'}</button>
                <button type="button" className="ui-button is-primary" disabled={!wagerValid} onClick={submitWager}>{wagerType === 'bet' ? '推入下注' : '推入加注'} {selectedTarget}</button>
              </div>
              {!wagerValid && <small className="poker-wager-hint">至少再投入 {minimumAdditional}，最多 {maximumAdditional}</small>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
