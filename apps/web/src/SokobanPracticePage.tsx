import { PracticeHeader } from './PracticeHeader';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { hasSokobanCornerTrap, isSokobanSolved, MAX_SOKOBAN_HISTORY, moveSokoban, replaySokobanHistory, sokobanLevels, type SokobanDirection, type SokobanLevel } from '@gamehall/game-core';
import { mergeSokobanBests, readSokobanAttempt, readSokobanBests, SOKOBAN_BEST_PREFIX, writeSokobanAttempt, writeSokobanBests, type SokobanAttempt, type SokobanBests } from './sokoban-progress';
import { oppositeSokobanDirection, traceSokobanVisuals } from './sokoban-visuals';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, Undo2, type LucideIcon } from 'lucide-react';
import { PuzzleLevelPicker } from './PuzzleLevelPicker';
import { GameAction } from './GameSurface';
import { DockWorker } from './DockWorker';
import './sokoban-practice.css';

type PendingChange = { kind: 'retry' } | { kind: 'select'; levelId: string };

const directions: ReadonlyArray<{ move: SokobanDirection; label: string; icon: LucideIcon }> = [
  { move: 'U', label: '向上移动', icon: ArrowUp },
  { move: 'L', label: '向左移动', icon: ArrowLeft },
  { move: 'D', label: '向下移动', icon: ArrowDown },
  { move: 'R', label: '向右移动', icon: ArrowRight },
];

function directionFromKey(key: string): SokobanDirection | null {
  if (key === 'ArrowUp' || key.toLowerCase() === 'w') return 'U';
  if (key === 'ArrowRight' || key.toLowerCase() === 'd') return 'R';
  if (key === 'ArrowDown' || key.toLowerCase() === 's') return 'D';
  if (key === 'ArrowLeft' || key.toLowerCase() === 'a') return 'L';
  return null;
}

function cellLabel(level: SokobanLevel, cell: number, player: number, boxes: readonly number[]): string {
  const position = `第 ${Math.floor(cell / level.width) + 1} 行第 ${cell % level.width + 1} 列`;
  if (level.walls.has(cell)) return `${position}，墙`;
  const target = level.goals.has(cell);
  if (player === cell) return `${position}，玩家${target ? '站在目标上' : ''}`;
  if (boxes.includes(cell)) return `${position}，${target ? '已归位的箱子' : '箱子'}`;
  return `${position}，${target ? '目标' : '地面'}`;
}

function pieceStyle(level: SokobanLevel, cell: number): CSSProperties {
  const y = Math.floor(cell / level.width);
  return { transform: `translate3d(${(cell % level.width) * 100}%, ${y * 100}%, 0)`, zIndex: 4 + y };
}

function tileName(level: SokobanLevel, x: number, y: number) {
  const { width, height } = level;
  const cell = y * width + x;
  if (!level.walls.has(cell)) return 'oak' + ((x * 2 + Math.floor(y * 1.5) + cell) % 3);
  const side = x === 0 || x === width - 1;
  if (side && (y === 0 || y === height - 1)) return 'bollard';
  if ((y === 0 && x === 2) || (y === height - 1 && x === width - 3)) return 'buoy';
  if ((y === 0 && x === width - 3) || (y === height - 1 && x === 2)) return 'warning';
  if (side ? y === Math.floor(height / 2) : y > 0 && y < height - 1) return 'vent';
  return 'block';
}

export function SokobanPracticePage({ onExit }: { onExit: () => void }) {
  const [attemptLoad] = useState(readSokobanAttempt);
  const [bestLoad] = useState(readSokobanBests);
  const [attempt, setAttempt] = useState<SokobanAttempt>(attemptLoad.attempt);
  const [attemptWarning, setAttemptWarning] = useState(attemptLoad.warning);
  const [bestReadWarning, setBestReadWarning] = useState(bestLoad.warning);
  const [bestWriteWarning, setBestWriteWarning] = useState<string | null>(null);
  const [bests, setBests] = useState<SokobanBests>(bestLoad.bests);
  const [visualRun, setVisualRun] = useState(0);
  const [facing, setFacing] = useState<SokobanDirection>(() => {
    const last = attemptLoad.attempt.history.at(-1);
    return last === 'U' || last === 'R' || last === 'D' || last === 'L' ? last : 'D';
  });
  const bestsRef = useRef(bests);
  const [feedback, setFeedback] = useState('');
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null);
  const shellRef = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const boardWrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const changeOrigin = useRef<HTMLElement | null>(null);
  const restoreOrigin = useRef(false);
  const focusAfterChange = useRef<'board' | 'heading' | null>(null);
  const retryFocus = useRef<HTMLButtonElement | null>(null);
  const level = sokobanLevels.find((entry) => entry.id === attempt.levelId)!;
  const levelIndex = sokobanLevels.indexOf(level);
  const state = useMemo(() => replaySokobanHistory(level, attempt.history), [level, attempt.history]);
  const visuals = useMemo(() => traceSokobanVisuals(level, attempt.history), [level, attempt.history]);
  const solved = isSokobanSolved(level, state);
  const cornerTrap = !solved && hasSokobanCornerTrap(level, state);
  const best = bests[level.id] ? replaySokobanHistory(level, bests[level.id]) : null;
  const allLevelsCompleted = sokobanLevels.every((entry) => bests[entry.id] !== undefined);

  useEffect(() => {
    const board = boardRef.current;
    const wrap = boardWrapRef.current;
    if (!board || !wrap) return;
    let timer = 0;
    const suppressMotion = () => {
      board.classList.add('is-resizing');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => board.classList.remove('is-resizing'), 120);
    };
    const onResize = () => suppressMotion();
    window.addEventListener('resize', onResize);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      let width: number | null = null;
      observer = new ResizeObserver(([entry]) => {
        const nextWidth = entry?.contentRect.width;
        if (nextWidth === undefined) return;
        if (width !== null && Math.abs(nextWidth - width) > 0.5) suppressMotion();
        width = nextWidth;
      });
      observer.observe(wrap);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      window.clearTimeout(timer);
      board.classList.remove('is-resizing');
    };
  }, []);

  useEffect(() => {
    if (!solved) return;
    const known = mergeSokobanBests(bestsRef.current, { [level.id]: attempt.history });
    const saved = writeSokobanBests(known);
    bestsRef.current = saved.bests;
    setBests(saved.bests);
    setBestWriteWarning(saved.warning);
    if (!saved.warning) setBestReadWarning(null);
  }, [attempt.history, level, solved]);

  useEffect(() => {
    const refresh = (event?: StorageEvent) => {
      if (event && event.key !== null && !event.key.startsWith(SOKOBAN_BEST_PREFIX)) return;
      const loaded = readSokobanBests();
      const known = mergeSokobanBests(bestsRef.current, loaded.bests);
      const saved = writeSokobanBests(known);
      bestsRef.current = saved.bests;
      setBests(saved.bests);
      setBestReadWarning(saved.warning ? loaded.warning : null);
      setBestWriteWarning(saved.warning);
    };
    const onFocus = () => refresh();
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener('focus', onFocus); };
  }, []);

  function saveAttempt(next: SokobanAttempt) {
    setAttempt(next);
    setAttemptWarning(writeSokobanAttempt(next));
  }

  function retrySave(event: MouseEvent<HTMLButtonElement>) {
    const origin = document.activeElement === event.currentTarget ? event.currentTarget : null;
    const attemptIssue = writeSokobanAttempt(attempt);
    setAttemptWarning(attemptIssue);
    const saved = writeSokobanBests(bestsRef.current);
    retryFocus.current = origin && !attemptIssue && !saved.warning ? origin : null;
    bestsRef.current = saved.bests;
    setBests(saved.bests);
    setBestWriteWarning(saved.warning);
    if (!saved.warning) setBestReadWarning(null);
  }

  useLayoutEffect(() => {
    const origin = retryFocus.current;
    if (!origin) return;
    retryFocus.current = null;
    if (attemptWarning || bestReadWarning || bestWriteWarning) return;
    if (document.activeElement !== origin && document.activeElement !== document.body) return;
    boardRef.current?.focus({ preventScroll: true });
    boardRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, [attemptWarning, bestReadWarning, bestWriteWarning]);

  useEffect(() => {
    if (pendingChange) return;
    const target = focusAfterChange.current;
    focusAfterChange.current = null;
    if (target === 'heading') headingRef.current?.focus({ preventScroll: true });
    if (target === 'board') boardRef.current?.focus({ preventScroll: true });
  }, [attempt, pendingChange]);

  useEffect(() => {
    if (!pendingChange) return;
    const shell = shellRef.current;
    const hadInert = shell?.hasAttribute('inert') ?? false;
    const oldOverflow = document.body.style.overflow;
    shell?.setAttribute('inert', '');
    document.body.style.overflow = 'hidden';
    cancelRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setPendingChange(null); return; }
      if (event.key !== 'Tab') return;
      const buttons = [...(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (!hadInert) shell?.removeAttribute('inert');
      document.body.style.overflow = oldOverflow;
      if (restoreOrigin.current) changeOrigin.current?.focus({ preventScroll: true });
      restoreOrigin.current = false;
    };
  }, [pendingChange]);

  function move(direction: SokobanDirection) {
    if (attempt.history.length >= MAX_SOKOBAN_HISTORY) {
      setFeedback('已到上限，请悔棋');
      return;
    }
    const result = moveSokoban(level, state, direction);
    const worker = boardRef.current?.querySelector('.dock-keeper');
    if (worker?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const nudge = { U: '0 -8%', L: '-8% 0', D: '0 8%', R: '8% 0' };
      worker.getAnimations().forEach(animation => animation.cancel());
      worker.animate([{ translate: '0 0' }, { translate: result.ok ? '0 -6%' : nudge[direction] }, { translate: '0 0' }], 150);
    }
    if (!result.ok) {
      if (result.reason === 'BLOCKED') setFeedback('前方有阻挡');
      return;
    }
    saveAttempt({ ...attempt, history: attempt.history + direction });
    setFacing(direction);
    setFeedback('');
  }

  const onMoveKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || pendingChange || document.hidden) return;
    if (document.querySelector('dialog[open]')) return;
    const target = event.target instanceof Element ? event.target : document.activeElement;
    if (target?.closest('input, textarea, select, [role="textbox"]') || (target instanceof HTMLElement && target.isContentEditable)) return;
    const direction = directionFromKey(event.key);
    if (!direction) return;
    event.preventDefault();
    if (!solved) move(direction);
  });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => onMoveKey(event);
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  function undo() {
    if (!attempt.history) return;
    setFacing(oppositeSokobanDirection(attempt.history.at(-1) as SokobanDirection));
    saveAttempt({ ...attempt, history: attempt.history.slice(0, -1) });
    setFeedback('');
  }

  function change(next: PendingChange) {
    setFeedback('');
    drag.current = null;
    setVisualRun((current) => current + 1);
    setFacing('D');
    saveAttempt({ levelId: next.kind === 'select' ? next.levelId : level.id, history: '' });
    focusAfterChange.current = next.kind === 'select' ? 'heading' : 'board';
  }

  function requestChange(next: PendingChange, origin?: HTMLButtonElement) {
    if (next.kind === 'select' && next.levelId === level.id) return;
    if (!attempt.history || solved) { change(next); return; }
    changeOrigin.current = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    restoreOrigin.current = true;
    setPendingChange(next);
  }

  function confirmChange() {
    if (!pendingChange) return;
    restoreOrigin.current = false;
    change(pendingChange);
    setPendingChange(null);
  }

  const boardStyle = {
    '--cols': level.width, '--rows': level.height, '--aspect': level.width / (level.height * .906),
  } as CSSProperties;
  const stored = state.boxes.filter(box => level.goals.has(box)).length;
  const last = levelIndex === sokobanLevels.length - 1;
  return <>
    <main ref={shellRef} className="practice-shell solo-shell tabletop-shell game-table surface-dock">
      <PracticeHeader gameId="sokoban" title="推箱子 · 十关挑战" onBack={onExit} backLabel="返回大厅" />
      {(attemptWarning || bestReadWarning || bestWriteWarning) && <div className="practice-notice is-warning" role="status"><span>{[attemptWarning, bestReadWarning, bestWriteWarning].filter(Boolean).join(' ')}</span><button className="ui-button" type="button" onClick={retrySave}>重试保存</button></div>}
      <section className="play-stage" aria-label="推箱子" style={{ '--dock-progress': stored / level.goals.size } as CSSProperties}>
        <div className="dock-school dock-school1" aria-hidden="true" /><div className="dock-school dock-school2" aria-hidden="true" />
        <div className="dock-harbor" ref={boardWrapRef} style={boardStyle}>
          <div className="dock-harbor-info">
            <PuzzleLevelPicker game="推箱子" current={levelIndex} headingRef={headingRef} heading={level.title}
              levels={sokobanLevels.map(item => ({
                id: item.id, title: item.title, detail: `${item.initial.boxes.length} 个木箱`,
                best: bests[item.id] && `${bests[item.id]!.length} 步`,
              }))} onSelect={(levelId, origin) => requestChange({ kind: 'select', levelId }, origin)} />
            <div className="dock-harbor-stats">
              <span>步数 <b>{state.steps}</b></span><span>推箱 <b>{state.pushes}</b></span>
              <span>到位 <b>{stored}/{level.goals.size}</b></span>
            </div>
          </div>
          <div ref={boardRef} className="sokoban-board" role="grid" tabIndex={0}
            aria-label={`${level.title}棋盘，${state.steps}步，${state.pushes}次推箱，${stored}个箱子到位`}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0 || solved) { drag.current = null; return; }
              drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onLostPointerCapture={() => { drag.current = null; }}
            onPointerUp={event => {
              const start = drag.current;
              drag.current = null;
              if (!start || start.id !== event.pointerId || solved) return;
              const dx = event.clientX - start.x, dy = event.clientY - start.y;
              if (Math.max(Math.abs(dx), Math.abs(dy)) <= 13) return;
              move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U'));
            }}
            onPointerCancel={() => { drag.current = null; }}>
            {level.rows.map((row, y) => <div key={y} className="sokoban-row" role="row">{[...row].map((_, x) => {
              const cell = y * level.width + x;
              const wall = level.walls.has(cell);
              const goal = level.goals.has(cell);
              return <span key={cell} className={`dock-tile ${wall ? 'dock-steel' : 'dock-plank'}${goal ? ' dock-target' : ''}`}
                data-tile={tileName(level, x, y)} role="gridcell" aria-label={cellLabel(level, cell, state.player, state.boxes)}>
                {goal && <i aria-hidden="true" />}
              </span>;
            })}</div>)}
            <div key={`${level.id}:${visualRun}`} className="sokoban-pieces" aria-hidden="true">
              {visuals.boxes.map(({ id, cell }) => <span key={`box-${id}`}
                className={`sokoban-piece is-box${level.goals.has(cell) ? ' dock-stored' : ''}`}
                data-piece-id={`box-${id}`} data-cell={cell} style={pieceStyle(level, cell)}><i className="dock-crate" /></span>)}
              <span key="player" className="sokoban-piece is-player" data-piece-id="player" data-cell={visuals.player}
                data-facing={facing} style={pieceStyle(level, visuals.player)}>
                <DockWorker face={facing} step={state.steps % 2} />
              </span>
            </div>
          </div>
          <div className="dock-harbor-controls">
            <div className="dock-drive" role="group" aria-label="方向控制区">
              {directions.map(({ move: direction, label, icon: Icon }) =>
                <button key={direction} className={`dock-d-${direction}`} type="button" aria-label={label} title={label}
                  onClick={() => move(direction)} disabled={solved}><Icon aria-hidden="true" strokeWidth={2.6} /></button>)}
            </div>
            <div className="dock-port-actions">
              <div className={solved ? 'game-pactions game-cleared' : 'game-pactions'}>
                <div className="dock-port-message" role="status">
                  {solved ? <strong>{allLevelsCompleted ? '十关都已通关！' : '本关完成！'}</strong>
                    : cornerTrap ? '箱子卡在墙角，可悔棋' : feedback}
                </div>
                <GameAction icon={Undo2} onClick={undo} disabled={!attempt.history} aria-label="悔棋">撤销</GameAction>
                <GameAction icon={RotateCcw} onClick={() => requestChange({ kind: 'retry' })} aria-label="重试本关">
                  {solved ? '重玩' : '重来'}
                </GameAction>
                {solved && <GameAction className="game-solid" onClick={() => requestChange({
                  kind: 'select', levelId: sokobanLevels[levelIndex + 1]?.id ?? sokobanLevels[0]!.id,
                })} aria-label={last ? '从第一关再练' : '下一关'}>{last ? '第一关' : '下一关'}<ArrowRight aria-hidden="true" /></GameAction>}
              </div>
            </div>
            <div className="sr-only" role="status">
              {state.steps} 步，推动 {state.pushes} 次，{stored} 个箱子到位
              {best && <span>本关最佳：{best.steps} 步 · {best.pushes} 次推箱</span>}
            </div>
          </div>
        </div>
      </section>
    </main>
    {pendingChange && createPortal(<div className="ui-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingChange(null); }}>
      <div ref={dialogRef} className="ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby="sokoban-confirm-title" aria-describedby="sokoban-confirm-description">
        <h2 id="sokoban-confirm-title">{pendingChange.kind === 'retry' ? '重试这一关？' : '切换关卡？'}</h2>
        <p id="sokoban-confirm-description">本次已走的 {state.steps} 步会清空。你可以先悔棋，再决定下一步。</p>
        <div className="ui-dialog-actions"><button className="ui-button" ref={cancelRef} type="button" onClick={() => setPendingChange(null)}>继续当前尝试</button><button className="ui-button is-danger" type="button" onClick={confirmChange}>清空并继续</button></div>
      </div>
    </div>, document.body)}
  </>;
}
