import { PracticeHeader } from './PracticeHeader';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { lightsOutNeighborMask, clickLightsOut, lightsOutLevels, MAX_LIGHTS_OUT_HISTORY, replayLightsOutHistory, solveLightsOut } from '@gamehall/game-core';
import { LIGHTS_OUT_BEST_PREFIX, mergeLightsOutBests, readLightsOutAttempt, readLightsOutBests, writeLightsOutAttempt, writeLightsOutBests, type LightsOutAttempt, type LightsOutBests } from './lights-out-progress';
import { ArrowRight, Lightbulb, RotateCcw, Undo2 } from 'lucide-react';
import { PuzzleLevelPicker } from './PuzzleLevelPicker';
import { GameAction } from './GameSurface';
import './lights-out-practice.css';

type PendingChange = { kind: 'retry' } | { kind: 'select'; levelId: string };
const levelTitles = ['初点星灯', '对角回声', '交叉微光', '新灯框', '双岸灯路', '断环之夜', '四角回望', '宽阔灯海', '夜桥余晖', '散落星辰', '第二道光', '最后一盏'] as const;

function countLights(state: number): number {
  let count = 0;
  while (state) { state &= state - 1; count++; }
  return count;
}

function positionLabel(index: number, size: number): string {
  return `第 ${Math.floor(index / size) + 1} 行第 ${index % size + 1} 列`;
}

export function LightsOutPracticePage({ onExit }: { onExit: () => void }) {
  const [attemptLoad] = useState(readLightsOutAttempt);
  const [bestLoad] = useState(readLightsOutBests);
  const [attempt, setAttempt] = useState<LightsOutAttempt>(attemptLoad.attempt);
  const attemptRef = useRef(attemptLoad.attempt);
  const [bests, setBests] = useState<LightsOutBests>(bestLoad.bests);
  const bestsRef = useRef(bestLoad.bests);
  const [attemptWarning, setAttemptWarning] = useState(attemptLoad.warning);
  const [bestReadWarning, setBestReadWarning] = useState(bestLoad.warning);
  const [bestReadable, setBestReadable] = useState(bestLoad.readable);
  const [bestWriteWarning, setBestWriteWarning] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [hintCell, setHintCell] = useState<number | null>(null);
  const [selectedCell, setSelectedCell] = useState(0);
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null);
  const shellRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [over, setOver] = useState<number | null>(null);
  const [hintCount, setHintCount] = useState(0);
  const cellsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const changeOrigin = useRef<HTMLElement | null>(null);
  const restoreOrigin = useRef(false);
  const focusAfterChange = useRef<'heading' | 'board' | null>(null);
  const retryFocus = useRef<{ origin: HTMLButtonElement; cell: number } | null>(null);
  const level = lightsOutLevels.find((item) => item.id === attempt.levelId)!;
  const levelIndex = lightsOutLevels.indexOf(level);
  const state = useMemo(() => replayLightsOutHistory(level, attempt.history), [level, attempt.history]);
  const solved = state === 0;
  const mask = over !== null && !solved ? lightsOutNeighborMask(level.size, over) : 0;
  const remaining = countLights(state);
  const best = bests[level.id];
  const allCompleted = lightsOutLevels.every((item) => bests[item.id] !== undefined);

  function commitAttempt(next: LightsOutAttempt) {
    attemptRef.current = next;
    setAttempt(next);
    setAttemptWarning(writeLightsOutAttempt(next));
  }

  useEffect(() => {
    if (!solved) return;
    const known = mergeLightsOutBests(bestsRef.current, { [level.id]: attempt.history });
    const saved = writeLightsOutBests(known);
    bestsRef.current = saved.bests;
    setBests(saved.bests);
    setBestReadable(saved.readable);
    setBestWriteWarning(saved.warning);
    if (!saved.warning) setBestReadWarning(null);
  }, [attempt.history, level, solved]);

  useEffect(() => {
    const refresh = (event?: StorageEvent) => {
      if (event) {
        if (event.key !== null && !event.key.startsWith(LIGHTS_OUT_BEST_PREFIX)) return;
        try { if (event.storageArea && event.storageArea !== window.localStorage) return; } catch { /* report unreadable storage below */ }
      }
      const loaded = readLightsOutBests();
      const known = mergeLightsOutBests(bestsRef.current, loaded.bests);
      const saved = writeLightsOutBests(known);
      bestsRef.current = saved.bests;
      setBests(saved.bests);
      setBestReadable(saved.readable);
      setBestReadWarning(loaded.warning);
      setBestWriteWarning(saved.warning);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (pendingChange) return;
    const target = focusAfterChange.current;
    focusAfterChange.current = null;
    const element = target === 'heading' ? headingRef.current : target === 'board' ? cellsRef.current[0] : null;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, [attempt, pendingChange]);

  useLayoutEffect(() => {
    const request = retryFocus.current;
    if (!request) return;
    retryFocus.current = null;
    if (attemptWarning || bestReadWarning || bestWriteWarning) return;
    if (document.activeElement !== request.origin && document.activeElement !== document.body) return;
    const cell = cellsRef.current[request.cell];
    cell?.focus({ preventScroll: true });
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, [attemptWarning, bestReadWarning, bestWriteWarning]);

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
      const first = buttons[0], last = buttons[buttons.length - 1];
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

  function flip(index: number) {
    const current = attemptRef.current;
    const currentLevel = lightsOutLevels.find((item) => item.id === current.levelId)!;
    if (replayLightsOutHistory(currentLevel, current.history) === 0) return;
    if (current.history.length >= MAX_LIGHTS_OUT_HISTORY) {
      setHintCell(null);
      setFeedback('本次点击已到上限，请撤销或重新开始本关。');
      return;
    }
    clickLightsOut(currentLevel, 0, index); // Validate the requested cell before saving.
    const bulb = cellsRef.current[index]?.firstElementChild;
    if (bulb?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      bulb.getAnimations().forEach(animation => animation.cancel());
      bulb.animate([{ transform: 'scale(1)' }, { transform: 'scale(.91)' }, { transform: 'scale(1.023)' },
        { transform: 'scale(1)' }], { duration: 205, easing: 'ease-out' });
    }
    setSelectedCell(index);
    commitAttempt({ ...current, history: [...current.history, index] });
    setHintCell(null);
    setFeedback('');
  }

  function onCellKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const row = Math.floor(index / level.size), col = index % level.size;
    const next = event.key === 'ArrowUp' && row > 0 ? index - level.size
      : event.key === 'ArrowDown' && row + 1 < level.size ? index + level.size
        : event.key === 'ArrowLeft' && col > 0 ? index - 1
          : event.key === 'ArrowRight' && col + 1 < level.size ? index + 1 : null;
    if (next !== null) {
      event.preventDefault();
      setSelectedCell(next);
      cellsRef.current[next]?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      flip(index);
    } else if (event.key.startsWith('Arrow')) event.preventDefault();
  }

  function undo() {
    const current = attemptRef.current;
    if (!current.history.length) return;
    commitAttempt({ ...current, history: current.history.slice(0, -1) });
    setHintCell(null);
    setFeedback('');
  }

  function hint() {
    const solution = solveLightsOut(level, replayLightsOutHistory(level, attemptRef.current.history));
    if (!solution) { setFeedback('当前灯面无解；可撤销或重新开始本关。'); return; }
    if (!solution.length) return;
    setHintCell(solution[0]!);
    setHintCount(solution.length);
    setSelectedCell(solution[0]!);
    cellsRef.current[solution[0]!]?.focus({ preventScroll: true });
    setOver(null);
    setFeedback(`建议翻动${positionLabel(solution[0]!, level.size)}；从当前灯面至少还需 ${solution.length} 次翻转。提示不会自动点击。`);
  }

  function change(next: PendingChange) {
    setHintCell(null);
    setFeedback('');
    setOver(null);
    setSelectedCell(0);
    commitAttempt({ levelId: next.kind === 'select' ? next.levelId : level.id, history: [] });
    focusAfterChange.current = next.kind === 'select' ? 'heading' : 'board';
  }

  function requestChange(next: PendingChange, origin?: HTMLButtonElement) {
    if (next.kind === 'select' && next.levelId === level.id) return;
    const current = attemptRef.current;
    if (!current.history.length || replayLightsOutHistory(level, current.history) === 0) { change(next); return; }
    changeOrigin.current = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    restoreOrigin.current = true;
    setPendingChange(next);
  }

  function retrySave(event: MouseEvent<HTMLButtonElement>) {
    const origin = document.activeElement === event.currentTarget ? event.currentTarget : null;
    const attemptIssue = writeLightsOutAttempt(attemptRef.current);
    setAttemptWarning(attemptIssue);
    const saved = writeLightsOutBests(bestsRef.current);
    retryFocus.current = origin && !attemptIssue && !saved.warning ? { origin, cell: selectedCell } : null;
    bestsRef.current = saved.bests;
    setBests(saved.bests);
    setBestReadable(saved.readable);
    setBestWriteWarning(saved.warning);
    if (!saved.warning) setBestReadWarning(null);
  }

  return <>
    <main ref={shellRef} className="practice-shell solo-shell tabletop-shell game-table surface-lights">
      <PracticeHeader gameId="lights-out" title="连灯解谜 · 十二关挑战" onBack={onExit} backLabel="返回大厅" />
      {(attemptWarning || bestReadWarning || bestWriteWarning) && <div className="practice-notice is-warning" role="status"><span>{[attemptWarning, bestReadWarning, bestWriteWarning].filter(Boolean).join(' ')}</span><button className="ui-button" type="button" onClick={retrySave}>重试保存</button></div>}
      {feedback && hintCell === null && <p className="lights-error" role="alert">{feedback}</p>}
      <section className="play-stage" aria-label="连灯解谜">
        <div className={solved ? 'lights-nightgame lights-completed' : 'lights-nightgame'} style={{ '--n': level.size } as CSSProperties}>
          <div className="lights-night-info">
            <PuzzleLevelPicker current={levelIndex} game="连灯解谜" headingRef={headingRef}
              heading={`${levelTitles[levelIndex]} · 第 ${levelIndex + 1} 关`}
              levels={lightsOutLevels.map((item, index) => ({
                id: item.id, title: levelTitles[index]!, detail: `${item.size} × ${item.size}`,
                best: bests[item.id] && `${bests[item.id]!.length} 次`,
              }))} onSelect={(levelId, origin) => requestChange({ kind: 'select', levelId }, origin)} />
            <div className="lights-lit-score">
              {solved ? <span className="lights-success">{allCompleted ? '全部通关' : '已通关'}</span>
                : <span>亮灯 <b>{remaining}</b></span>}
              <span>点击 <b>{attempt.history.length}</b></span>
            </div>
          </div>
          <div className="lights-instrument">
            <div className="lights-goldframe" aria-hidden="true">
              {[0, 1, 2, 3].map(i => <i className={`lights-rivet lights-r${i}`} key={i} />)}
            </div>
            <div className="lights-lightgrid" role="grid"
              aria-label={`第 ${levelIndex + 1} 关灯阵，亮灯 ${remaining} 盏，点击 ${attempt.history.length} 次`}
              onPointerLeave={() => setOver(null)} onBlur={() => setOver(null)}>
              {Array.from({ length: level.size }, (_, row) =>
                <div key={row} role="row" className="lights-row">
                  {Array.from({ length: level.size }, (_, col) => {
                    const index = row * level.size + col;
                    const lit = Boolean(state >>> index & 1);
                    const classes = ['lights-cell', lit && 'is-lit', hintCell === index && 'is-hint',
                      (mask & 1 << index) !== 0 && 'lights-affected', over === index && !solved && 'lights-anchor'];
                    return <button key={index} ref={node => { cellsRef.current[index] = node; }}
                      role="gridcell" type="button" className={classes.filter(Boolean).join(' ')}
                      tabIndex={selectedCell === index ? 0 : -1} aria-disabled={solved}
                      style={{ '--x1': col === 0 ? '50%' : 0, '--x2': col === level.size - 1 ? '50%' : 0,
                        '--y1': row === 0 ? '50%' : 0, '--y2': row === level.size - 1 ? '50%' : 0 } as CSSProperties}
                      aria-label={`${positionLabel(index, level.size)}，${lit ? '亮灯' : '熄灭'}${solved ? '' : '，点击翻转'}${hintCell === index ? '，提示' : ''}`}
                      onFocus={() => {
                        setSelectedCell(index);
                        if (!document.documentElement.hasAttribute('data-pointer-input')) setOver(index);
                      }}
                      onPointerEnter={event => { if (event.pointerType === 'mouse') setOver(index); }}
                      onKeyDown={event => onCellKey(event, index)} onClick={() => flip(index)}>
                      <i className="lights-bulb" aria-hidden="true" /><i className="lights-aim" aria-hidden="true" />
                    </button>;
                  })}
                </div>)}
            </div>
            {solved && <svg className="lights-constellation" aria-hidden="true" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="43" fill="#0c224a" stroke="#b9965f" strokeWidth=".8" />
              <path d="M56 19A32 32 0 1 0 81 63 31 31 0 0 1 56 19M64 29Q65 40 74 41Q65 42 64 53Q63 42 54 41Q63 40 64 29" fill="#ffe5ac" />
            </svg>}
          </div>
          <div className="game-pactions">
            {!solved && <GameAction icon={Lightbulb} onClick={hint} aria-label="提示一步">
              {hintCell !== null ? `还需 ${hintCount} 次` : '提示一步'}
            </GameAction>}
            <GameAction icon={Undo2} onClick={undo} disabled={!attempt.history.length} aria-label="撤销一步">撤销</GameAction>
            <GameAction icon={RotateCcw} onClick={() => requestChange({ kind: 'retry' })} aria-label="重新开始">
              {solved ? '重玩' : '重来'}
            </GameAction>
            {solved && <GameAction className="game-solid" onClick={() => requestChange({
              kind: 'select', levelId: lightsOutLevels[levelIndex + 1]?.id ?? lightsOutLevels[0]!.id,
            })}>{levelIndex === lightsOutLevels.length - 1 ? '从第一关再玩' : '下一关'}<ArrowRight aria-hidden="true" /></GameAction>}
          </div>
          <div className="sr-only"><span>本关最佳</span> {best ? `${best.length} 次` : bestReadable ? '尚未通关' : '暂不可读'}</div>
          <div className="sr-only" role="status">
            {solved ? (allCompleted ? '十二关都已通关！' : '本关灯光已熄灭！') : hintCell !== null ? feedback : `亮灯 ${remaining} 盏，点击 ${attempt.history.length} 次`}
          </div>
        </div>
      </section>
    </main>
    {pendingChange && createPortal(<div className="ui-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingChange(null); }}><div ref={dialogRef} className="ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby="lights-confirm-title" aria-describedby="lights-confirm-description"><h2 id="lights-confirm-title">{pendingChange.kind === 'retry' ? '重新开始本关？' : '切换关卡？'}</h2><p id="lights-confirm-description">本次 {attempt.history.length} 次点击会清空，已通关的最好成绩仍会保留。</p><div className="ui-dialog-actions"><button className="ui-button" ref={cancelRef} type="button" onClick={() => setPendingChange(null)}>继续当前尝试</button><button type="button" className="ui-button is-danger" onClick={() => { restoreOrigin.current = false; change(pendingChange); setPendingChange(null); }}>清空并继续</button></div></div></div>, document.body)}
  </>;
}
