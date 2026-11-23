import { ArrowLeft, ChevronLeft, SlidersHorizontal, X } from 'lucide-react';
import { useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { createGomokuState, type GomokuState, type Player } from '@gamehall/game-core';
import { GameGuide } from './GameGuide';
import { GomokuGame } from './game-components';
import { ThemeToggle } from './Theme';
import { useMediaQuery } from './useMediaQuery';
import type { GameActionCommand } from '@gamehall/protocol';

const emptyBoard = createGomokuState(0);

function PracticeSeat({ state, seat, turnStatus, focusRef }: {
  state: GomokuState; seat: Player; turnStatus: string; focusRef: Ref<HTMLElement>;
}) {
  const current = state.phase === 'playing' && state.turn === seat;
  return <div className="gomoku-player practice-seat" data-active={current || undefined}>
    <span className="gomoku-player-stone" aria-hidden="true"><i className={`turn-stone ${state.blackPlayer === seat ? 'black' : 'white'}`} /></span>
    <span className="gomoku-player-name"><strong>{seat === 0 ? '你' : '电脑'}</strong><small>{state.blackPlayer === seat ? '黑方' : '白方'}</small></span>
    <strong className="practice-turn" role="status" tabIndex={current ? -1 : undefined} ref={current ? focusRef : undefined}>{current && turnStatus}</strong>
  </div>;
}

export function SoloGomokuTable({ shellRef, state, round, booted, active, difficulty, turnStatus, playStatusRef, hintCell,
  onAction, actions, feedback, settings, startAction, notices, saveNotice, recoveredRoom, onExit }: {
  shellRef: Ref<HTMLElement>; state: GomokuState | null; round: number; booted: boolean; active: boolean; difficulty: string;
  turnStatus: string; playStatusRef: RefObject<HTMLElement | null>; hintCell: { row: number; col: number } | null;
  onAction: (action: GameActionCommand['action']) => Promise<boolean>;
  actions: ReactNode; feedback: ReactNode; settings: ReactNode; startAction: ReactNode; notices: ReactNode; saveNotice: string | null;
  recoveredRoom: boolean; onExit: () => void;
}) {
  const narrow = useMediaQuery('(max-width: 700px)');
  const shortDesktop = useMediaQuery('(min-width: 701px) and (max-height: 640px)');
  const separateSettings = narrow || shortDesktop;
  const [settingsRound, setSettingsRound] = useState<number | null>(null);
  const options = settingsRound === round;
  const [noticesOpen, setNoticesOpen] = useState(true);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const showSettings = !state || !separateSettings || options;
  const settingsCoverBoard = narrow && showSettings;
  const back = recoveredRoom ? '返回对局' : '返回大厅';
  const seat = (player: Player) => state && <PracticeSeat state={state} seat={player} turnStatus={turnStatus} focusRef={playStatusRef} />;
  const last = state?.lastMove;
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
        {(!narrow || !state) && <><GameGuide gameId="gomoku" practice /><ThemeToggle /></>}
        <button type="button" className="ui-button is-quiet practice-table-exit" aria-label={back} title={back} onClick={onExit}><ArrowLeft /><span>{back}</span></button>
      </nav>
    </header>
    {recoveredRoom && <span className="sr-only" role="status">已恢复你的好友房。</span>}
    <div className="room-layout practice-table-layout">
      <div className="room-main" inert={settingsCoverBoard || !state} aria-hidden={settingsCoverBoard || !state || undefined}>
        <GomokuGame key={state ? round : 'setup'} state={state ?? emptyBoard} mySeat={0} active={!!state && active} opponentLabel="电脑" onAction={onAction} hintCell={hintCell}
          statusRef={state?.phase === 'finished' ? node => { playStatusRef.current = node; } : null}
          table={{ heading: <span className="practice-board-mode">{state ? difficulty + '练习' : '练习棋盘'}</span>, result,
            ...(narrow && { mobile: {
              opponent: <>{seat(1)}{state && <span className="practice-move-note">{state.moveCount} 手{last && <> · {last.player === state.blackPlayer ? '黑' : '白'} {String.fromCharCode(65 + last.col)}{15 - last.row}</>}</span>}</>,
              self: <>{seat(0)}{hintFeedback}</>, actions,
            } }) }} />
      </div>
      <aside className="practice-table-rail" hidden={narrow && !showSettings}>
        {state && !narrow && <section className="practice-players" aria-label="对局双方" hidden={shortDesktop && options}>
          <h2>对局双方</h2>{seat(0)}{seat(1)}
          {actions}<div className="practice-hint-space">{hintFeedback}</div>
        </section>}
        <section id="practice-table-options" className="practice-preferences" hidden={!showSettings}>
          <h2>{state ? '新一局设置' : '练习设置'}</h2>
          {booted ? <>{settings}<div className="practice-settings-footer">
            {(separateSettings || state?.phase !== 'finished') && startAction}
            {narrow && state && <div className="practice-settings-tools"><GameGuide gameId="gomoku" practice showLabel /><ThemeToggle showLabel /></div>}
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
