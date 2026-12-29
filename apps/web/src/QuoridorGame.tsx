import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import { canPlaceQuoridorWall, type Player, type QuoridorAction, type QuoridorView, type WallOrientation } from '@gamehall/game-core';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import { GameAction } from './GameSurface';
import './quoridor.css';

type Mode = 'move' | WallOrientation;
type Props = {
  state: QuoridorView; mySeat: Player; active: boolean; onAction: (action: QuoridorAction) => Promise<unknown>;
  availability?: OnlineGameAvailability; actionPending?: boolean; opponentName?: string | undefined;
  myName?: string | undefined; actions?: ReactNode;
};
const choices = [
  { mode: 'move', name: '移动棋子', label: '走棋' },
  { mode: 'H', name: '放置横墙', label: '横墙' },
  { mode: 'V', name: '放置竖墙', label: '竖墙' },
] as const;

function wallPosition({ row, col }: { row: number; col: number }): CSSProperties {
  return { left: (col + 1) * 100 / 9 + '%', top: (row + 1) * 100 / 9 + '%' };
}

function Rack({ state, seat, name, mine }: { state: QuoridorView; seat: Player; name: string; mine?: boolean }) {
  const count = state.wallsRemaining[seat];
  const up = state.goalRows[seat] === 0;
  const Direction = up ? ArrowUp : ArrowDown;
  return <div className={`q-stand ${mine ? 'q-mine' : 'q-opponent'} ${up ? 'q-teal' : 'q-red'}`} role="group"
    aria-label={`${mine ? '你，' : '对手，'}${name}，目标：抵达棋盘${up ? '上边' : '下边'}，余墙 ${count}`}>
    <div className="q-wallname" title={name}>
      <i aria-hidden="true" /><span>{mine ? '你' : name}</span>
      <Direction aria-label={up ? '向上' : '向下'} strokeWidth={2.5} />
    </div>
    <span className="q-wallqty">余墙 <b>{count}</b></span>
    <div className="q-rack" aria-hidden="true">
      {Array.from({ length: 10 }, (_, index) => <i key={index} className={index < count ? 'q-filled' : undefined} />)}
    </div>
  </div>;
}

export function QuoridorGame({ state, mySeat, active, onAction, availability, actionPending, myName, opponentName, actions }: Props) {
  const [mode, setMode] = useState<Mode>('move');
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [cellFocusIndex, setCellFocusIndex] = useState(() => state.pawns[mySeat].row * 9 + state.pawns[mySeat].col);
  const [wallFocusIndex, setWallFocusIndex] = useState(0);
  const cellButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const wallButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const confirm = useRef<HTMLButtonElement>(null);
  const moveControl = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'wall' | 'confirm' | 'move' | 'cell' | null>(null);
  const finished = state.phase === 'finished';
  const myTurn = active && !finished && !availability && !actionPending && state.turn === mySeat;
  const legalMoveKeys = new Set(state.legalMoves.map(({ row, col }) => row * 9 + col));
  const opponent = mySeat === 0 ? 1 : 0;

  // Reconnecting or yielding the turn must discard the local placement before input resumes.
  if (!myTurn && mode !== 'move') {
    setMode('move');
    setSelected(null);
    setPreview(null);
  }

  const wallCandidates = useMemo(() => {
    if (mode === 'move' || !myTurn || !state.wallsRemaining[mySeat]) return [];
    return Array.from({ length: 64 }, (_, index) => {
      const wall = { row: Math.floor(index / 8), col: index % 8, orientation: mode };
      return { ...wall, legal: canPlaceQuoridorWall(state, wall).ok };
    });
  }, [mode, mySeat, myTurn, state]);
  const firstLegalWallIndex = wallCandidates.findIndex(wall => wall.legal);
  const rovingWallIndex = wallCandidates[wallFocusIndex]?.legal ? wallFocusIndex : firstLegalWallIndex;
  const pinned = selected === null ? undefined : wallCandidates[selected];
  const ghost = pinned ?? (preview === null ? undefined : wallCandidates[preview]);
  const wallDescription = state.walls.length === 0 ? '当前尚未放置墙。'
    : `已放置 ${state.walls.length} 面墙：${state.walls.map(wall => `${wall.orientation === 'H' ? '横墙' : '竖墙'}锚点第 ${wall.row + 1} 行第 ${wall.col + 1} 列`).join('；')}。`;
  const outcome = state.result?.type !== 'win' ? '和局' : state.result.winner === mySeat
    ? (state.result.reason === 'resign' ? '对方认输' : '你赢了')
    : (state.result.reason === 'resign' ? '你已认输' : '对方获胜');
  const status = onlineGameHeading(finished, outcome, availability, actionPending,
    !myTurn ? '等待对手' : pinned ? '确认墙位' : mode === 'move' ? '轮到你' : mode === 'H' ? '选择横墙' : '选择竖墙');

  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === 'cell') cellButtons.current[cellFocusIndex]?.focus({ preventScroll: true });
    if (next === 'wall') wallButtons.current[rovingWallIndex]?.focus({ preventScroll: true });
    if (next === 'confirm') confirm.current?.focus({ preventScroll: true });
    if (next === 'move') moveControl.current?.focus({ preventScroll: true });
  });

  function pickMode(next: Mode) {
    setMode(next);
    setPreview(null);
    setSelected(null);
  }

  function confirmWall() {
    if (!myTurn || !pinned?.legal) return;
    const { row, col, orientation } = pinned;
    if (document.activeElement === confirm.current) focusNext.current = 'cell';
    pickMode('move');
    void onAction({ type: 'placeWall', row, col, orientation });
  }

  function moveCellFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const row = Math.floor(index / 9);
    const col = index % 9;
    let next = index;
    if (event.key === 'ArrowUp' && row > 0) next -= 9;
    else if (event.key === 'ArrowDown' && row < 8) next += 9;
    else if (event.key === 'ArrowLeft' && col > 0) next -= 1;
    else if (event.key === 'ArrowRight' && col < 8) next += 1;
    else if ((event.key === 'Enter' || event.key === ' ') && legalMoveKeys.has(index) && myTurn && mode === 'move') {
      event.preventDefault();
      void onAction({ type: 'move', row, col });
      return;
    } else return;
    event.preventDefault();
    setCellFocusIndex(next);
    cellButtons.current[next]?.focus();
  }

  function moveWallFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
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

  return <section className="play-stage" aria-label="路墙棋对局" onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || mode === 'move') return;
    event.preventDefault();
    event.stopPropagation();
    if (pinned) {
      focusNext.current = 'wall';
      setSelected(null);
      setPreview(null);
    } else {
      focusNext.current = 'move';
      pickMode('move');
    }
  }}>
    <div className={`q-wallgame ${state.goalRows[state.turn] === 0 ? 'q-teal' : 'q-red'}`}>
      <div className="q-seats">
        <Rack state={state} seat={mySeat} name={myName || '你'} mine />
        <Rack state={state} seat={opponent} name={opponentName || '对手'} />
      </div>
      <div className="q-boardrim">
        <div className="q-endline q-top" aria-hidden="true"><i /></div>
        <div className="q-endline q-bottom" aria-hidden="true"><i /></div>
        <p className="sr-only" id="quoridor-wall-state">{wallDescription}</p>
        <div className="q-island" role="grid" aria-label="9乘9路墙棋棋盘" aria-describedby="quoridor-wall-state">
          {Array.from({ length: 81 }, (_, index) => {
            const row = Math.floor(index / 9), col = index % 9;
            const pawn = state.pawns.findIndex(pos => pos.row === row && pos.col === col);
            const legal = mode === 'move' && myTurn && legalMoveKeys.has(index);
            return <button ref={node => { cellButtons.current[index] = node; }} key={index} type="button" role="gridcell"
              className={legal ? 'q-square q-live' : 'q-square'}
              style={{ '--ox': index % 3 * 50 + '%', '--oy': (index * 3 + row * 4 + Math.floor(index / 3)) % 7 % 3 * 50 + '%' } as CSSProperties}
              tabIndex={mode === 'move' && index === cellFocusIndex ? 0 : -1} disabled={mode !== 'move'}
              aria-label={`第 ${row + 1} 行第 ${col + 1} 列${pawn >= 0 ? pawn === mySeat ? '，你的棋子' : '，对手棋子' : ''}${legal ? '，可移动' : ''}`}
              aria-disabled={!legal} onFocus={() => setCellFocusIndex(index)}
              onKeyDown={event => moveCellFocus(event, index)}
              onClick={() => { if (legal) void onAction({ type: 'move', row, col }); }}>
              <i aria-hidden="true" />
            </button>;
          })}
          {state.walls.map(wall => <i key={`${wall.row}-${wall.col}-${wall.orientation}`} aria-hidden="true"
            className={`q-bar q-${wall.orientation}`} style={wallPosition(wall)} />)}
          {wallCandidates.map((wall, index) =>
            <button ref={node => { wallButtons.current[index] = node; }} key={`${mode}-${index}`} type="button"
              className={`q-anchor-key q-${mode}`} style={wallPosition(wall)}
              disabled={!wall.legal} tabIndex={index === rovingWallIndex ? 0 : -1} aria-pressed={selected === index}
              aria-label={`${mode === 'H' ? '横墙' : '竖墙'}，锚点第 ${wall.row + 1} 行第 ${wall.col + 1} 列${wall.legal ? '，可放置' : '，不可放置'}`}
              onFocus={() => {
                setWallFocusIndex(index);
                if (!document.documentElement.hasAttribute('data-pointer-input')) setPreview(index);
              }}
              onBlur={() => setPreview(null)}
              onPointerEnter={event => { if (event.pointerType === 'mouse' && wall.legal) setPreview(index); }}
              onPointerLeave={() => setPreview(null)}
              onKeyDown={event => moveWallFocus(event, index)}
              onClick={event => {
                if (!myTurn || !wall.legal) return;
                if (event.detail === 0 && selected !== index) focusNext.current = 'confirm';
                setWallFocusIndex(index);
                setPreview(null);
                setSelected(selected === index ? null : index);
              }}><i aria-hidden="true" /></button>)}
          {ghost?.legal && <i aria-hidden="true" style={wallPosition(ghost)}
            className={`q-bar q-${mode} q-ghost${pinned ? ' q-locked' : ''}`} />}
          {state.pawns.map(({ row, col }, index) =>
            <i key={index} aria-hidden="true" className={`q-pawn ${state.goalRows[index] === 0 ? 'q-teal' : 'q-red'}`}
              style={{ transform: `translate(${col * 100}%, ${row * 100}%)` }} />)}
        </div>
      </div>
      <div className="q-walltools" data-finished={finished || undefined}>
        <h2 className="q-turn" role="status">
          {availability && !finished ? <><span className="sr-only">{status}</span>
            <span aria-hidden="true">{availability === 'reconnecting' ? '连接中' : '已暂停'}</span></>
            : actionPending && !finished ? <><span className="sr-only">{status}</span><span aria-hidden="true">确认中</span></> : status}
        </h2>
        {!finished && <div className="q-toolstrip" role="group" aria-label="行动方式">
          {choices.map(choice => <button key={choice.mode} ref={choice.mode === 'move' ? moveControl : undefined}
            type="button" className={`q-wallmode q-${choice.mode === 'move' ? 'go' : choice.mode}`}
            aria-pressed={mode === choice.mode} aria-label={choice.name}
            disabled={!myTurn || (choice.mode !== 'move' && !state.wallsRemaining[mySeat])}
            onClick={event => {
              if (event.detail === 0 && choice.mode !== 'move') focusNext.current = 'wall';
              pickMode(choice.mode);
            }}><i aria-hidden="true" />{choice.label}</button>)}
        </div>}
        {mode !== 'move'
          ? <GameAction ref={confirm} icon={Check} className="q-lockwall game-solid" disabled={!pinned?.legal || !myTurn}
              onClick={confirmWall}>落墙</GameAction>
          : actions}
      </div>
    </div>
  </section>;
}
