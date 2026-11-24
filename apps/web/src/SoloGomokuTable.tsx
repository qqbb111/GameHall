import { ArrowLeft, Check, ChevronLeft, SlidersHorizontal, X } from 'lucide-react';
import { useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import type { GomokuState, Player } from '@gamehall/game-core';
import stoneBowls from './assets/gomoku/stone-bowls.webp';
import { GameGuide } from './GameGuide';
import { GomokuGame } from './game-components';
import { ThemeToggle } from './Theme';
import { useMediaQuery } from './useMediaQuery';
import { difficultyNames, type PracticeDifficulty } from './practice-difficulty';
import type { SoloStarter } from './solo-progress';
import type { GameActionCommand } from '@gamehall/protocol';

export function GomokuOpeningChoices({ starter, difficulty, onStarter, onDifficulty }: {
  starter: SoloStarter; difficulty: PracticeDifficulty; onStarter: (value: SoloStarter) => void; onDifficulty: (value: PracticeDifficulty) => void;
}) {
  return <>
    <fieldset className="practice-color-choices">
      <legend className="solo-preview-accessible">你的执子</legend>
      <div className="practice-color-pair">
        {(['human', 'computer'] as const).map(side => <label key={side}>
          <input type="radio" name="practice-starter" checked={starter === side} onChange={() => onStarter(side)} />
          <span className="practice-stone-sample" aria-hidden="true"><i className={`turn-stone ${side === 'human' ? 'black' : 'white'}`}><Check size={13} strokeWidth={2.6} /></i></span>
          <span className="practice-color-caption"><strong>{side === 'human' ? '执黑' : '执白'}</strong> <small>{side === 'human' ? '先手' : '后手'}</small></span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="practice-difficulty">
      <legend>难度</legend>
      <div className="practice-difficulty-options">
        {(['easy', 'thoughtful', 'hell'] as const).map(level => <label key={level}>
          <input type="radio" name="practice-difficulty" checked={difficulty === level} onChange={() => onDifficulty(level)} />
          <span className="practice-level-name"><Check size={15} strokeWidth={2.4} aria-hidden="true" />{difficultyNames[level]}</span>
        </label>)}
      </div>
    </fieldset>
  </>;
}

function PracticeSeat({ state, seat, onTable, turnStatus, focusRef }: {
  state: GomokuState; seat: Player; onTable: boolean; turnStatus: string; focusRef: Ref<HTMLElement>;
}) {
  const current = state.phase === 'playing' && state.turn === seat;
  const black = state.blackPlayer === seat;
  return <div className="gomoku-player practice-seat" data-active={current || undefined}>
    {onTable ? <img className="practice-bowl" src={stoneBowls} data-color={black ? 'black' : 'white'} width={320} height={320} alt="" draggable={false} />
      : <span className="gomoku-player-stone" aria-hidden="true"><i className={`turn-stone ${black ? 'black' : 'white'}`} /></span>}
    <span className="gomoku-player-name"><strong>{seat === 0 ? '你' : '电脑'}</strong><small>{black ? '黑方' : '白方'}</small></span>
    {!onTable && <strong className="practice-turn" role="status" tabIndex={current ? -1 : undefined} ref={current ? focusRef : undefined}>{current && turnStatus}</strong>}
  </div>;
}

export function SoloGomokuTable({ shellRef, state, round, booted, active, difficulty, turnStatus, playStatusRef, hintCell, winRate,
  onAction, actions, feedback, settings, settingsChanged, startAction, notices, saveNotice, recoveredRoom, onExit }: {
  shellRef: Ref<HTMLElement>; state: GomokuState | null; round: number; booted: boolean; active: boolean; difficulty: string;
  turnStatus: string; playStatusRef: RefObject<HTMLElement | null>; hintCell: { row: number; col: number } | null;
  winRate: { label: string; retry: () => void };
  onAction: (action: GameActionCommand['action']) => Promise<boolean>;
  actions: ReactNode; feedback: ReactNode; settings: ReactNode; settingsChanged: boolean; startAction: ReactNode; notices: ReactNode; saveNotice: string | null;
  recoveredRoom: boolean; onExit: () => void;
}) {
  const narrow = useMediaQuery('(max-width: 700px)');
  const shortPhone = useMediaQuery('(max-width: 700px) and (max-height: 340px)');
  const shortDesktop = useMediaQuery('(min-width: 701px) and (max-height: 640px)');
  const separateSettings = narrow || shortDesktop;
  const [settingsRound, setSettingsRound] = useState<number | null>(null);
  const options = settingsRound === round;
  const [noticesOpen, setNoticesOpen] = useState(true);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const showSettings = !state || !separateSettings || options;
  const settingsCoverBoard = narrow && showSettings;
  const utilitiesInHeader = !narrow || !state || (shortPhone && showSettings);
  const back = recoveredRoom ? '返回对局' : '返回大厅';
  const seat = (player: Player) => state && <PracticeSeat state={state} seat={player} onTable={!narrow} turnStatus={turnStatus} focusRef={playStatusRef} />;
  const last = state?.lastMove;
  const odds = <div className="practice-win-rate" title="Rapfi 对当前局面的估计，和棋单独计算">
    <span>我方预计胜率</span>
    {winRate.label === '重试'
      ? <button type="button" aria-label="重试胜率评估" onClick={winRate.retry}>重试</button>
      : <strong aria-label={winRate.label === '…' ? '正在评估' : undefined}>{winRate.label}</strong>}
  </div>;
  const hintFeedback = feedback && <div className="practice-board-feedback">{feedback}</div>;
  const result = state?.result?.type === 'win' ? `${state.result.winner === state.blackPlayer ? '黑' : '白'}方连成五子` : '棋盘已满';
  function closeOptions() {
    setSettingsRound(null);
    settingsButton.current?.focus({ preventScroll: true });
  }
  return <main className="gomoku-room solo-gomoku" ref={shellRef} onKeyDown={event => {
    if (event.key === 'Escape' && separateSettings && options && !(event.target as HTMLElement).closest('dialog')) {
      event.stopPropagation();
      closeOptions();
    }
  }}>
    <header className="practice-table-header">
      <div className="practice-table-brand"><span className="brand-mark" aria-hidden="true"><span /></span>
        <h1 tabIndex={-1}>五子棋</h1><span className="practice-kind">{narrow && state ? difficulty + '练习' : '电脑练习'}</span>
      </div>
      <nav aria-label="练习操作">
        {separateSettings && state && <button className="ui-button is-quiet" type="button" ref={settingsButton} aria-controls="practice-table-options" aria-expanded={options} aria-label={options ? '返回棋盘' : '设置'}
          onClick={() => options ? closeOptions() : setSettingsRound(round)}>{options ? <ChevronLeft /> : <SlidersHorizontal />}{options ? '棋盘' : '设置'}</button>}
        {utilitiesInHeader && <><GameGuide gameId="gomoku" practice /><ThemeToggle /></>}
        <button type="button" className="ui-button is-quiet practice-table-exit" aria-label={back} title={back} onClick={onExit}><ArrowLeft /><span>{back}</span></button>
      </nav>
    </header>
    {recoveredRoom && <span className="sr-only" role="status">已恢复你的好友房。</span>}
    <div className="room-layout practice-table-layout" data-opening={!state || undefined}>
      {state && <div className="room-main" inert={settingsCoverBoard} aria-hidden={settingsCoverBoard || undefined}>
        <GomokuGame key={round} state={state} mySeat={0} active={active} opponentLabel="电脑" onAction={onAction} hintCell={hintCell}
          statusRef={state.phase === 'finished' ? node => { playStatusRef.current = node; } : null}
          table={{ heading: <span className="practice-board-mode">{difficulty}练习</span>, result,
            ...(narrow && { mobile: {
              opponent: <>{seat(1)}<div className="practice-board-meta">{odds}<span className="practice-move-note">{state.moveCount} 手{last && <> · {last.player === state.blackPlayer ? '黑' : '白'} {String.fromCharCode(65 + last.col)}{15 - last.row}</>}</span></div></>,
              self: <>{seat(0)}{hintFeedback}</>, actions,
            } }) }} />
      </div>}
      <aside className="practice-table-rail" hidden={narrow && !showSettings}>
        {state && !narrow && <section className="practice-players" aria-label="对局双方" hidden={shortDesktop && options}>
          <div className="practice-duel-heading"><h2>对局双方</h2>
            {state.phase === 'playing' && <strong className="practice-turn" role="status" tabIndex={-1} ref={playStatusRef}>{turnStatus}</strong>}
          </div>
          <div className="practice-seats">{seat(0)}{seat(1)}</div>
          {odds}
          {actions}<div className="practice-hint-space">{hintFeedback}</div>
        </section>}
        <section id="practice-table-options" className="practice-preferences" hidden={!showSettings}>
          <div className="practice-opening-heading"><h2>{state ? '新一局设置' : '练习设置'}</h2>
            <span role="status">{settingsChanged && '下一局应用'}</span>
          </div>
          {booted ? <>{settings}<div className="practice-settings-footer">
            {startAction}
            {!utilitiesInHeader && <div className="practice-settings-tools"><GameGuide gameId="gomoku" practice showLabel /><ThemeToggle showLabel /></div>}
          </div></> : <p role="status">正在读取上次练习…</p>}
        </section>
        {saveNotice && <p className="practice-save-status" role="status">{saveNotice}</p>}
      </aside>
      {notices && <section className="practice-storage" aria-label="练习存档状态">
        <button type="button" aria-expanded={noticesOpen} onClick={() => setNoticesOpen(!noticesOpen)}>
          存档状态{noticesOpen ? <X size={17} /> : <SlidersHorizontal size={17} />}
        </button>
        {noticesOpen && <div>{notices}</div>}
      </section>}
    </div>
  </main>;
}
