import { BrandMark } from './BrandMark';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applyTexasHoldemAction, fallbackPokerAction, observePokerTurn, texasHoldemDefinition, type PokerDecision, type TexasHoldemAction } from '@gamehall/game-core';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';
import type { PracticeControls } from './solo-navigation';
import { TexasHoldemGame } from './TexasHoldemGame';
import { createPokerPractice, practiceBotLevel, readPokerPractice, samePracticeBots, savePokerPractice, type PokerPracticeConfig } from './poker-practice';
import type { PokerSnapshot } from './poker-presentation';
import { useMediaQuery } from './useMediaQuery';
import { usePokerPresentation } from './usePokerPresentation';
import { usePokerWorker } from './usePokerWorker';

const noSnapshots: PokerSnapshot[] = [];

export function PokerPracticePage({ onExit, inviteCode, returning, prepareExitRef, initialConfig, resumeUnfinishedOnly }: PracticeControls & { initialConfig?: PokerPracticeConfig | undefined }) {
  const [match, setMatch] = useState(() => {
    const saved = readPokerPractice();
    if (!saved) return createPokerPractice(initialConfig);
    if (!resumeUnfinishedOnly) return saved;
    if (saved.state.phase === 'finished' || (initialConfig && !samePracticeBots(saved.config, initialConfig))) {
      return createPokerPractice(initialConfig);
    }
    return saved;
  });
  const [table, setTable] = useState(1);
  const [observing, setObserving] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const narrow = useMediaQuery('(max-width: 959px), (max-height: 430px)');
  const evaluate = usePokerWorker();
  const { state: matchState, revision: matchRevision, config } = match;
  const stopBot = useRef<(() => void) | null>(null);
  const latest = useMemo(() => ({ view: texasHoldemDefinition.viewFor(match.state, 0, 0), version: match.revision }), [match.revision, match.state]);
  const presentation = usePokerPresentation(latest, noSnapshots, String(table), true, match.revision === 1);
  const { view } = latest;
  const eliminated = Boolean(view.players.find(({ seat }) => seat === 0)?.eliminated);
  const finished = view.phase === 'finished';
  const paused = eliminated && !observing;

  useLayoutEffect(() => {
    let active = true;
    let failed = false;
    try { savePokerPractice(match); }
    catch { failed = true; }
    queueMicrotask(() => { if (active) setStorageFailed(failed); });
    return () => { active = false; };
  }, [match]);

  useEffect(() => {
    if (presentation.locked || paused || returning) return;
    const state = matchState;
    const revision = matchRevision;
    const actor = state.phase === 'hand-complete' ? state.players.find(({ seat, eliminated }) =>
      seat !== 0 && !eliminated && !state.nextHandReadySeats.includes(seat))?.seat : state.turn;
    if (actor == null || actor === 0) return;
    const observation = observePokerTurn(texasHoldemDefinition.viewFor(state, actor, 0));
    const controller = new AbortController();
    let decision: PokerDecision | undefined;
    if (observation) void evaluate(observation, practiceBotLevel(config, actor), controller.signal).then((value) => {
      if (!controller.signal.aborted) decision = value;
    });
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      const fallback: TexasHoldemAction = observation ? fallbackPokerAction(observation) : { type: 'readyNextHand' };
      setMatch((current) => {
        if (current.revision !== revision || current.state !== state) return current;
        const proposed = applyTexasHoldemAction(state, actor, decision?.action ?? fallback);
        const result = proposed.ok ? proposed : applyTexasHoldemAction(state, actor, fallback);
        return result.ok ? { ...current, revision: revision + 1, state: result.state } : current;
      });
      controller.abort();
    }, 600 + Math.floor(Math.random() * 401));
    const cancel = () => { window.clearTimeout(timer); controller.abort(); };
    stopBot.current = cancel;
    return () => { cancel(); stopBot.current = null; };
  }, [config, evaluate, matchRevision, matchState, paused, presentation.locked, returning]);

  useImperativeHandle(prepareExitRef, () => () => {
    stopBot.current?.();
  }, []);

  function restart() {
    setObserving(false);
    setMatch(createPokerPractice(config));
    setTable((value) => value + 1);
  }

  async function submit(action: TexasHoldemAction) {
    if (eliminated || (presentation.locked && !(action.type === 'readyNextHand' && presentation.finishPayout))) return;
    setMatch((current) => {
      if (current.state !== match.state) return current;
      const result = applyTexasHoldemAction(current.state, 0, action);
      return result.ok ? { ...current, revision: current.revision + 1, state: result.state } : current;
    });
  }

  const settled = view.phase === 'hand-complete' || finished;
  const endedActions = <>
    <button className="ui-button is-primary" type="button" onClick={restart}>再开一局</button>
    {eliminated && !finished && <button className={settled ? 'ui-button' : 'poker-text-button'} type="button" onClick={() => setObserving(!observing)}>
      {observing ? '暂停观战' : '继续观战'}
    </button>}
  </>;
  const endedControls = !presentation.locked && (eliminated || finished)
    ? settled ? endedActions : <div className="poker-practice-result-actions">{endedActions}</div>
    : observing && !finished ? <button className="poker-text-button" type="button" onClick={() => setObserving(false)}>暂停观战</button> : undefined;
  return <div className="room-shell friend-room poker-room poker-practice" data-compact={narrow || undefined} data-mobile={narrow || undefined} data-desktop-chat-closed="true" inert={returning}>
    <RoomHeader className="room-topbar friend-room-topbar" titleClass="room-topbar-left" actionsClass="room-utilities" title={
        <span className="brand">
          <BrandMark /><strong>GameHall</strong>
        </span>
      } actions={<>
        <RoomOptions gameId="texas-holdem" practice inviteCode={inviteCode} />
        <button className="ui-button is-quiet room-return-trigger" type="button" onClick={onExit} disabled={returning}
          aria-label="返回等待房" title="返回等待房"><ArrowLeft size={17} aria-hidden="true" /></button>
      </>} />
    <main className="room-layout">
      <section className="room-main">
        <div className="game-stage">
          <TexasHoldemGame key={table} state={presentation.frame?.view ?? view} snapshotVersion={presentation.frame?.version ?? latest.version}
            mySeat={0} active={!presentation.locked || Boolean(presentation.finishPayout)} botSeats={view.players.filter(({ seat }) => seat !== 0)}
            onAction={(action) => submit(action as TexasHoldemAction)} onFinishPayout={presentation.finishPayout} sequencePresentation={presentation.frame ?? presentation.stable}
            title={<h1 tabIndex={-1}>德州扑克</h1>}
            handTools={storageFailed && <p className="poker-practice-save" role="status">本机存档不可用</p>}
            actionStatus={eliminated ? observing && !finished ? '观战中' : '已出局' : undefined}
            resultControls={endedControls} />
        </div>
      </section>
    </main>
  </div>;
}
