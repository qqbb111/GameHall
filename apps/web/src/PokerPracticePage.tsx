import { BrandMark } from './BrandMark';
import { ArrowLeft, SlidersHorizontal } from 'lucide-react';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applyTexasHoldemAction, fallbackPokerAction, observePokerTurn, texasHoldemDefinition, type PokerDecision, type TexasHoldemAction } from '@gamehall/game-core';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';
import type { PracticeControls } from './solo-navigation';
import { PokerAdvice } from './PokerAdvice';
import { TexasHoldemGame } from './TexasHoldemGame';
import { pokerDifficultyNames, type PokerDifficulty } from './poker-labels';
import { createPokerPractice, pokerPracticeCounts, practiceBotLevel, readPokerPractice, samePracticeBots, savePokerPractice, type PokerPracticeConfig } from './poker-practice';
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
  const [settings, setSettings] = useState(initialConfig ?? match.config);
  const [storageFailed, setStorageFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const options = useRef<HTMLButtonElement>(null);
  const narrow = useMediaQuery('(max-width: 959px), (max-height: 430px)');
  const evaluate = usePokerWorker();
  const [retry, retryAdvice] = useState(0);
  const [advice, setAdvice] = useState<{ revision: number; table: number; retry: number; decision: PokerDecision | undefined }>();
  const { state: matchState, revision: matchRevision, config } = match;
  const stopBot = useRef<(() => void) | null>(null);
  const stopAdvice = useRef<AbortController | null>(null);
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

  const canRequest = match.config.advice && view.turn === 0;
  useEffect(() => {
    if (!canRequest || returning) return;
    const observation = observePokerTurn(view);
    if (!observation) return;
    const controller = new AbortController();
    stopAdvice.current = controller;
    void evaluate(observation, 'hard', controller.signal).then((decision) => {
      if (!controller.signal.aborted) setAdvice({ decision, revision: latest.version, retry, table });
    });
    return () => { controller.abort(); stopAdvice.current = null; };
  }, [canRequest, evaluate, latest.version, retry, returning, table, view]);

  useImperativeHandle(prepareExitRef, () => () => {
    stopBot.current?.();
    stopAdvice.current?.abort();
  }, []);

  function start(config: PokerPracticeConfig) {
    setObserving(false);
    setMatch(createPokerPractice(config));
    setTable((value) => value + 1);
    if (dialog.current?.open) dialog.current.close();
  }

  async function submit(action: TexasHoldemAction) {
    if (eliminated || (presentation.locked && !(action.type === 'readyNextHand' && presentation.finishPayout))) return;
    setMatch((current) => {
      if (current.state !== match.state) return current;
      const result = applyTexasHoldemAction(current.state, 0, action);
      return result.ok ? { ...current, revision: current.revision + 1, state: result.state } : current;
    });
  }

  const currentAdvice = advice && advice.revision === latest.version && advice.table === table && advice.retry === retry ? advice : undefined;
  const optionsButton = <button ref={options} className="ui-button is-quiet" type="button" aria-label="新一局设置" title="新一局设置" aria-haspopup="dialog"
    onClick={() => dialog.current?.showModal()}><SlidersHorizontal size={19} aria-hidden="true" /></button>;
  const advicePanel = <>
    {match.config.advice && <PokerAdvice key={`${table}:${latest.version}`}
      canRequest={canRequest} failed={Boolean(currentAdvice && !currentAdvice.decision)} decision={presentation.locked ? undefined : currentAdvice?.decision}
      toCall={view.players[0]?.toCall ?? 0} onRetry={() => retryAdvice((attempt) => attempt + 1)} />}
    {storageFailed && <p className="poker-practice-save" role="status">本机存档不可用</p>}
  </>;
  const settled = view.phase === 'hand-complete' || finished;
  const endedActions = <>
    <button className="ui-button is-primary" type="button" onClick={() => start(settings)}>再开一局</button>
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
        {optionsButton}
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
            title={<h1 tabIndex={-1}>德州扑克</h1>} handTools={advicePanel}
            actionStatus={eliminated ? observing && !finished ? '观战中' : '已出局' : undefined}
            resultControls={endedControls} />
        </div>
      </section>
    </main>
    <dialog ref={dialog} className="ui-dialog poker-practice-settings" aria-label="新一局设置" onClose={() => options.current?.focus({ preventScroll: true })}>
      <h2>新一局设置</h2>
      <label>电脑玩家<select className="ui-input" value={settings.count} onChange={(event) => {
        const count = Number(event.target.value) as PokerPracticeConfig['count'];
        setSettings({ ...settings, count, botLevels: settings.botLevels ? Array.from({ length: count }, (_, index) =>
          practiceBotLevel(settings, pokerPracticeCounts[index]!)) : undefined });
      }}>
        {pokerPracticeCounts.map((count) => <option key={count} value={count}>{count} 位</option>)}
      </select></label>
      <label>难度<select className="ui-input" value={settings.botLevels ? 'configured' : settings.difficulty}
        onChange={(event) => setSettings({ ...settings, difficulty: event.target.value as PokerDifficulty, botLevels: undefined })}>
        {settings.botLevels && <option value="configured" disabled>等待房难度</option>}
        {Object.entries(pokerDifficultyNames).map(([difficulty, name]) => <option key={difficulty} value={difficulty}>{name}</option>)}
      </select></label>
      <label>显示建议<input type="checkbox" checked={settings.advice} onChange={(event) => {
        const enabled = event.target.checked;
        setSettings({ ...settings, advice: enabled });
        setMatch((current) => ({ ...current, config: { ...current.config, advice: enabled } }));
      }} /></label>
      <div className="ui-dialog-actions">
        <button className="ui-button" type="button" onClick={() => dialog.current?.close()}>关闭</button>
        <button className="ui-button is-primary" type="button" onClick={() => start(settings)}>另开一局</button>
      </div>
    </dialog>
  </div>;
}
