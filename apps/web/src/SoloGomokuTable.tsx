import { BrandMark } from './BrandMark';
import { ArrowLeft, ChevronLeft, SlidersHorizontal, X } from 'lucide-react';
import { useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { otherPlayer, type GomokuState, type Player } from '@gamehall/game-core';
import stoneBowls from './assets/gomoku/stone-bowls.webp';
import { GameGuide } from './GameGuide';
import { GomokuGame } from './game-components';
import { ThemeToggle } from './Theme';
import { useMediaQuery } from './useMediaQuery';
import { useGameLayoutAttribute } from './useMobileGameViewport';
import type { GameActionCommand } from '@gamehall/protocol';

function PracticeSeat({ state, seat, onTable, turnStatus, focusRef }: {
  state: GomokuState; seat: Player; onTable: boolean; turnStatus: string; focusRef?: Ref<HTMLElement>;
}) {
  const current = state.phase === 'playing' && state.turn === seat;
  const black = state.blackPlayer === seat;
  return <div className="gomoku-player practice-seat" data-active={current || undefined}>
    {onTable ? <img className="practice-bowl" src={stoneBowls} data-color={black ? 'black' : 'white'} width={320} height={320} alt="" draggable={false} />
      : <span className="gomoku-player-stone" aria-hidden="true"><i className={`turn-stone ${black ? 'black' : 'white'}`} /></span>}
    <span className="gomoku-player-name"><strong>{seat === 0 ? '你' : '电脑'}</strong><small>{black ? '黑方' : '白方'}</small></span>
    {focusRef && <strong className="practice-turn" role="status" tabIndex={current ? -1 : undefined} ref={current ? focusRef : undefined}>{current && turnStatus}</strong>}
  </div>;
}

export function SoloGomokuTable({ shellRef, state, round, booted, active, difficulty, turnStatus, playStatusRef, hintCell, odds,
  onAction, actions, feedback, settings, settingsChanged, startAction, notices, saveNotice, recoveredRoom, onExit }: {
  shellRef: Ref<HTMLElement>; state: GomokuState | null; round: number; booted: boolean; active: boolean; difficulty: string;
  turnStatus: string; playStatusRef: RefObject<HTMLElement | null>; hintCell: { row: number; col: number } | null;
  odds: ReactNode;
  onAction: (action: GameActionCommand['action']) => Promise<boolean>;
  actions: ReactNode; feedback: ReactNode; settings: ReactNode; settingsChanged: boolean; startAction: ReactNode; notices: ReactNode; saveNotice: string | null;
  recoveredRoom: boolean; onExit: () => void;
}) {
  const narrow = useMediaQuery('(max-width: 700px)');
  const shortPhone = useMediaQuery('(max-width: 700px) and (max-height: 340px)');
  const shortDesktop = useMediaQuery('(min-width: 701px) and (max-height: 640px)');
  const landscape = useMediaQuery('(orientation: landscape) and (max-height: 440px)');
  useGameLayoutAttribute(!!state && (narrow || landscape), 'data-gomoku-practice-viewport');
  const railOnLandscape = landscape && !!state;
  const separateSettings = narrow || shortDesktop || landscape;
  const [settingsRound, setSettingsRound] = useState<number | null>(null);
  const options = settingsRound === round;
  const [noticesOpen, setNoticesOpen] = useState(true);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const showSettings = !state || !separateSettings || options;
  const settingsCoverBoard = narrow && !landscape && showSettings;
  const utilitiesInHeader = !railOnLandscape && (!narrow || !state || (shortPhone && showSettings));
  const back = recoveredRoom ? '返回对局' : '返回大厅';
  const seat = (player: Player) => state && <PracticeSeat state={state} seat={player} onTable={!narrow && !landscape} turnStatus={turnStatus}
    {...(narrow && !landscape && { focusRef: playStatusRef })} />;
  const last = state?.lastMove;
  const hintFeedback = feedback && <div className="practice-board-feedback">{feedback}</div>;
  const result = state?.result?.type === 'win' ? `${state.result.winner === state.blackPlayer ? '黑' : '白'}方连成五子` : '棋盘已满';
  function closeOptions() {
    setSettingsRound(null);
    settingsButton.current?.focus({ preventScroll: true });
  }
  const header = <header className="practice-table-header">
      <div className="practice-table-brand"><BrandMark />
        <h1 tabIndex={-1}>五子棋</h1><span className="practice-kind">{narrow && state ? difficulty + '练习' : '电脑练习'}</span>
      </div>
      <nav aria-label="练习操作">
        {separateSettings && state && <button className="ui-button is-quiet" type="button" ref={settingsButton} aria-controls="practice-table-options" aria-expanded={options} aria-label={options ? '返回棋盘' : '设置'}
          onClick={() => options ? closeOptions() : setSettingsRound(round)}>{options ? <ChevronLeft /> : <SlidersHorizontal />}{options ? '棋盘' : '设置'}</button>}
        {utilitiesInHeader && <><GameGuide gameId="gomoku" practice /><ThemeToggle /></>}
        <button type="button" className="ui-button is-quiet practice-table-exit" aria-label={back} title={back} onClick={onExit}><ArrowLeft /><span>{railOnLandscape ? '返回' : back}</span></button>
      </nav>
    </header>;
  return <main className="gomoku-room solo-gomoku" data-mobile={narrow || undefined} data-landscape={landscape || undefined} ref={shellRef} onKeyDown={event => {
    if (event.key === 'Escape' && separateSettings && options && !(event.target as HTMLElement).closest('dialog')) {
      event.stopPropagation();
      closeOptions();
    }
  }}>
    {!railOnLandscape && header}
    {recoveredRoom && <span className="sr-only" role="status">已恢复你的好友房。</span>}
    <div className="room-layout practice-table-layout" data-opening={!state || undefined}>
      {state && <div className="room-main" inert={settingsCoverBoard} aria-hidden={settingsCoverBoard || undefined}>
        <GomokuGame key={round} state={state} mySeat={0} active={active} opponentLabel="电脑" onAction={onAction} hintCell={hintCell}
          statusRef={!railOnLandscape && state.phase === 'finished' ? node => { playStatusRef.current = node; } : null}
          table={{ heading: <span className="practice-board-mode">{difficulty}练习</span>, result, railStatus: railOnLandscape,
            ...(narrow && !landscape && { mobile: {
              opponent: <>{seat(1)}<span className="practice-move-note">{state.moveCount} 手{last && <> · {last.player === state.blackPlayer ? '黑' : '白'} {String.fromCharCode(65 + last.col)}{15 - last.row}</>}</span></>,
              self: <>{seat(0)}{hintFeedback}</>, actions: <>{odds}{actions}</>,
            } }) }} />
      </div>}
      <aside className="practice-table-rail" hidden={narrow && !landscape && !showSettings}>
        {railOnLandscape && header}
        {railOnLandscape && <section className="practice-landscape-controls" aria-label="对局操作" hidden={options}>
          <div className="practice-landscape-meta"><span>{difficulty}</span><span>{state.moveCount} 手</span></div>
          <div className="practice-landscape-seats" aria-label="对局双方" role="group">{seat(state.blackPlayer)}{seat(otherPlayer(state.blackPlayer))}</div>
          <div className="practice-landscape-status" ref={node => { playStatusRef.current = node; }} tabIndex={-1}>
            {hintFeedback ?? <div className="practice-landscape-status-text" role="status">
              <strong className="practice-turn">{turnStatus}</strong>
              {state.phase === 'finished' ? <small>{result}</small> : saveNotice && <small>{saveNotice}</small>}
            </div>}
          </div>
          {odds}
          {actions}
        </section>}
        {state && !narrow && !landscape && <section className="practice-players" aria-label="对局双方" hidden={shortDesktop && options}>
          <div className="practice-duel-heading"><h2>对局双方</h2>
            {state.phase === 'playing' && <strong className="practice-turn" role="status" tabIndex={-1} ref={playStatusRef}>{turnStatus}</strong>}
          </div>
          <div className="practice-seats">{seat(state.blackPlayer)}{seat(otherPlayer(state.blackPlayer))}</div>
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
        {saveNotice && !railOnLandscape && <p className="practice-save-status" role="status">{saveNotice}</p>}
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
