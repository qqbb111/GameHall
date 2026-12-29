import { ArrowRight, ChevronDown, Infinity as InfinityIcon, Lightbulb, Pause, Play, Timer } from 'lucide-react';
import { GameAction, GameSheet } from './GameSurface';
import { PracticeHeader } from './PracticeHeader';
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { PracticeControls } from './solo-navigation';
import { validateTwentyFourExpression } from '@gamehall/game-core';
import { TwentyFourAnswer } from './TwentyFourAnswer';
import { decodeAnswerDraft, formatOperand, replayCombinations, twentyFourCardLabel, type AnswerMode } from './twenty-four-combinations';
import { PackGenerator } from './twenty-four-pack';
import { solutionSteps } from './twenty-four-hints';
import { answerSummary, newTwentyFourProgress, tickChallenge, type TwentyFourMode, type TwentyFourProgress } from './twenty-four-practice';
import { clearTwentyFourDraft, readTwentyFourDraft, readTwentyFourSnapshot, subscribeTwentyFourStore, writeTwentyFourDraft, writeTwentyFourProgress, type Snapshot } from './twenty-four-store';
import './solo-practice.css';
import './twenty-four-practice.css';

function summary(progress: TwentyFourProgress): string {
  const result = answerSummary(progress);
  return `${progress.mode === 'practice' ? '不限时练习' : '60 秒挑战'} · ${progress.answers.length}/10 题 · 独立解出 ${result.independent} 题 · 参考解出 ${result.assisted} 题`;
}

function ConflictPreview({ title, progress }: { title: string; progress: TwentyFourProgress }) {
  const hand = progress.phase === 'finished' ? null : progress.pack[progress.index];
  const draft = hand ? decodeAnswerDraft(hand.cards, progress.draft) : null;
  const remaining = hand && draft?.combinations.length ? replayCombinations(hand.cards, draft.combinations)?.map(formatOperand).join('、') : null;
  const phase = progress.phase === 'playing' ? '作答中' : progress.phase === 'answered' ? '已作答，待下一题'
    : progress.finishReason === 'time' ? '时间到，已结算' : '十题完成，已结算';
  return <section className="twenty-four-conflict-preview" aria-label={`${title}预览`}>
    <strong>{title}</strong><p>{summary(progress)}</p>
    <dl><div><dt>阶段</dt><dd>{phase}</dd></div>
      {hand && <div><dt>当前题与牌</dt><dd>第 {progress.index + 1} 题 · {hand.cards.map(twentyFourCardLabel).join('、')}</dd></div>}
      {remaining && <div><dt>点牌草稿</dt><dd>{remaining}</dd></div>}
      {hand && <div><dt>草稿</dt><dd className="twenty-four-conflict-draft">{draft?.expression || '（空）'}</dd></div>}
      {hand && <div><dt>提示</dt><dd>{progress.phase === 'playing' ? `已看 ${progress.hints}/3 步` : '本题已作答'}</dd></div>}
      {progress.mode === 'challenge' && <div><dt>剩余时间</dt><dd>{(progress.remainingMs / 1000).toFixed(1)} 秒</dd></div>}
    </dl>
  </section>;
}

export function TwentyFourPracticePage({ onExit, inviteCode, returning, prepareExitRef, resumeUnfinishedOnly }: PracticeControls) {
  const [booted, setBooted] = useState(false);
  const [unfinishedOnly] = useState(resumeUnfinishedOnly);
  const [mode, setMode] = useState<TwentyFourMode>('practice');
  const [progress, setProgress] = useState<TwentyFourProgress | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [answerMode, setAnswerMode] = useState<AnswerMode>('cards');
  const progressRef = useRef<TwentyFourProgress | null>(null);
  const mounted = useRef(true);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const deadlineMono = useRef(0);
  const [generating, setGenerating] = useState(false);
  const generator = useRef(new PackGenerator());
  const generation = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [conflict, setConflict] = useState<Snapshot | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const conflictRef = useRef<Snapshot | null>(null);
  const knownToken = useRef<string | null>(null);
  const pendingToken = useRef<string | null>(null);
  const epoch = useRef(0);
  const sharedReadGeneration = useRef(0);
  const choiceGeneration = useRef(0);
  const sequence = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const writing = useRef(false);
  const queuedWrites = useRef(0);
  const [sheet, setSheet] = useState<'hint' | 'settings' | null>(null);
  const [restartOpen, setRestartOpen] = useState(false);
  const restartButton = useRef<HTMLButtonElement>(null);
  const cancelRestart = useRef<HTMLButtonElement>(null);
  const restartDialog = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const answerSurface = useRef<HTMLElement>(null);
  const moveFocusToNext = useRef(false);
  const moveFocusToInput = useRef(false);

  useEffect(() => {
    let active = true;
    const packGenerator = generator.current;
    void (async () => {
      const shared = await readTwentyFourSnapshot();
      if (!active) return;
      const draft = readTwentyFourDraft();
      knownToken.current = draft?.baseToken ?? (shared.kind === 'valid' || shared.kind === 'invalid' ? shared.token : null);
      pendingToken.current = draft?.pendingToken ?? null;
      const sharedToken = shared.kind === 'valid' || shared.kind === 'invalid' ? shared.token : null;
      if (draft && pendingToken.current && sharedToken === pendingToken.current) {
        knownToken.current = sharedToken;
        pendingToken.current = null;
        if (shared.kind === 'valid' && JSON.stringify(draft.progress) === JSON.stringify(shared.progress)) clearTwentyFourDraft();
        else writeTwentyFourDraft({ progress: draft.progress, baseToken: sharedToken });
      }
      else if (draft && shared.kind === 'valid' && JSON.stringify(draft.progress) === JSON.stringify(shared.progress)) {
        knownToken.current = shared.token;
        pendingToken.current = null;
        clearTwentyFourDraft();
      }
      else if (draft && shared.kind !== 'unavailable' && draft.baseToken !== sharedToken) {
        conflictRef.current = shared; setConflict(shared);
      }
      const loaded = draft?.progress ?? (shared.kind === 'valid' ? shared.progress : null);
      if (loaded) {
        if (!unfinishedOnly || loaded.phase !== 'finished') { progressRef.current = loaded; setProgress(loaded); setMode(loaded.mode); }
      }
      else if (shared.kind === 'invalid') { conflictRef.current = shared; setConflict(shared); setSaveNotice('共享存档无法通过校验，请开始新题组或选择覆盖。'); }
      else if (shared.kind === 'unavailable') setSaveNotice('共享存档暂不可用；练习会尝试保存在当前标签。');
      setBooted(true);
    })();
    return () => { active = false; packGenerator.cancel(); };
  }, [unfinishedOnly]);

  const markConflict = useCallback((snapshot: Snapshot) => {
    if (conflictRef.current) return;
    const current = progressRef.current;
    if (current) {
      const local = runningRef.current && current.mode === 'challenge' && current.phase !== 'finished'
        ? tickChallenge(current, Math.max(0, current.remainingMs - (deadlineMono.current - performance.now()))) : current;
      if (local !== current) { progressRef.current = local; setProgress(local); }
      setUnsaved(!writeTwentyFourDraft({ progress: local, baseToken: knownToken.current, pendingToken: pendingToken.current }));
    }
    runningRef.current = false;
    setRunning(false); setSheet(null);
    sharedReadGeneration.current++;
    conflictRef.current = snapshot;
    setConflict(snapshot);
    setConflictNotice(null);
  }, []);

  const persist = useCallback((next: TwentyFourProgress, forceShared = false) => {
    progressRef.current = next;
    setProgress(next);
    const draftSaved = writeTwentyFourDraft({ progress: next, baseToken: knownToken.current, pendingToken: pendingToken.current });
    setUnsaved(!draftSaved);
    const seq = ++sequence.current;
    const thisEpoch = epoch.current;
    if (conflictRef.current || !forceShared && next.mode === 'challenge' && runningRef.current && (seq % 4 !== 0 || queuedWrites.current > 0)) return;
    queuedWrites.current++;
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        if (thisEpoch !== epoch.current || conflictRef.current) return;
        writing.current = true;
        if (pendingToken.current) {
          const shared = await readTwentyFourSnapshot();
          if (shared.kind === 'unavailable') { setSaveNotice('共享保存结果尚待确认；当前标签草稿已保留。'); return; }
          const sharedToken = shared.kind === 'valid' || shared.kind === 'invalid' ? shared.token : null;
          if (sharedToken === pendingToken.current) { knownToken.current = sharedToken; pendingToken.current = null; }
          else if (sharedToken === knownToken.current) { pendingToken.current = null; }
          else { if (mounted.current && thisEpoch === epoch.current) markConflict(shared); return; }
        }
        const snapshot = forceShared ? next : progressRef.current ?? next;
        const result = await writeTwentyFourProgress(snapshot, knownToken.current,
          () => thisEpoch === epoch.current && !conflictRef.current,
          (token) => {
            if (!mounted.current || thisEpoch !== epoch.current || conflictRef.current) return;
            pendingToken.current = token;
            if (progressRef.current) setUnsaved(!writeTwentyFourDraft({ progress: progressRef.current, baseToken: knownToken.current, pendingToken: token }));
          });
        if (!mounted.current || thisEpoch !== epoch.current) return;
        if (result.kind === 'conflict') { markConflict(result.snapshot); return; }
        if (result.kind === 'saved') {
          knownToken.current = result.token;
          pendingToken.current = null;
          if (seq === sequence.current) { clearTwentyFourDraft(); setUnsaved(false); setSaveNotice('进度已保存'); }
          else if (progressRef.current) setUnsaved(!writeTwentyFourDraft({ progress: progressRef.current, baseToken: result.token }));
        } else if (result.kind === 'uncertain') {
          pendingToken.current = result.token;
          if (progressRef.current) setUnsaved(!writeTwentyFourDraft({ progress: progressRef.current, baseToken: knownToken.current, pendingToken: result.token }));
          setSaveNotice('共享保存结果尚待确认；当前标签草稿已保留。');
        } else if (seq === sequence.current) setSaveNotice('共享保存暂不可用；仅当前标签的草稿可恢复。');
      } finally { writing.current = false; queuedWrites.current--; }
    });
  }, [markConflict]);

  const advanceClock = useCallback(() => {
    if (!runningRef.current) return;
    const now = performance.now();
    const current = progressRef.current;
    if (!current || current.mode !== 'challenge' || current.phase === 'finished') return;
    const next = tickChallenge(current, Math.max(0, current.remainingMs - (deadlineMono.current - now)));
    if (next.remainingMs !== current.remainingMs) persist(next, next.phase === 'finished');
    if (next.phase === 'finished') { runningRef.current = false; setRunning(false); setSheet(null); setError(null); }
  }, [persist]);
  const pause = useCallback(() => {
    if (!runningRef.current) return;
    const current = progressRef.current;
    runningRef.current = false;
    setRunning(false); setSheet(null);
    if (!current || current.phase === 'finished') return;
    const next = current.mode === 'challenge'
      ? tickChallenge(current, Math.max(0, current.remainingMs - (deadlineMono.current - performance.now())))
      : current;
    persist(next, true);
    if (next.phase === 'finished') setError(null);
  }, [persist]);
  function resume() {
    if (!progressRef.current || progressRef.current.phase === 'finished' || conflictRef.current || document.visibilityState === 'hidden') return;
    if (progressRef.current.phase === 'answered') moveFocusToNext.current = true;
    else moveFocusToInput.current = true;
    if (progressRef.current.mode === 'challenge') deadlineMono.current = performance.now() + progressRef.current.remainingMs;
    runningRef.current = true;
    setRunning(true);
    setSaveNotice(null);
    persist(progressRef.current, true);
  }
  useEffect(() => {
    const interval = window.setInterval(advanceClock, 250);
    const onHidden = () => { if (document.visibilityState === 'hidden') pause(); };
    const onPageHide = () => pause();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', onHidden); window.removeEventListener('pagehide', onPageHide); };
  }, [advanceClock, pause]);
  useEffect(() => {
    mounted.current = true;
    const saveEpoch = epoch;
    const packGenerator = generator.current;
    return () => {
      mounted.current = false;
      saveEpoch.current++;
      if (runningRef.current && progressRef.current) {
        const current = progressRef.current;
        const next = current.mode === 'challenge' ? tickChallenge(current, Math.max(0, current.remainingMs - (deadlineMono.current - performance.now()))) : current;
        writeTwentyFourDraft({ progress: next, baseToken: knownToken.current, pendingToken: pendingToken.current });
      }
      packGenerator.cancel();
    };
  }, []);
  useEffect(() => {
    if (!booted) return;
    let active = true;
    const check = async () => {
      if (!conflictRef.current && (writing.current || queuedWrites.current)) return;
      const readGeneration = ++sharedReadGeneration.current;
      const seq = sequence.current, thisEpoch = epoch.current, token = knownToken.current;
      const shared = await readTwentyFourSnapshot();
      if (!active || !mounted.current || readGeneration !== sharedReadGeneration.current || seq !== sequence.current
          || thisEpoch !== epoch.current || token !== knownToken.current || shared.kind === 'unavailable') return;
      const latest = shared.kind === 'valid' || shared.kind === 'invalid' ? shared.token : null;
      const observed = conflictRef.current;
      if (observed) {
        const observedToken = observed.kind === 'valid' || observed.kind === 'invalid' ? observed.token : null;
        if (latest !== observedToken) {
          conflictRef.current = shared; setConflict(shared);
          setConflictNotice('共享进度又有更新，请按新预览选择。');
        }
        return;
      }
      if (pendingToken.current && latest === pendingToken.current) {
        knownToken.current = latest;
        pendingToken.current = null;
        if (progressRef.current) persist(progressRef.current, true);
      } else if (latest !== token) markConflict(shared);
    };
    const unsubscribe = subscribeTwentyFourStore(() => { void check(); });
    const onFocus = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { active = false; unsubscribe(); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [booted, markConflict, persist]);

  async function start(nextMode = mode, trigger?: HTMLElement) {
    if (generating) return;
    choiceGeneration.current++;
    sharedReadGeneration.current++;
    let focusMoved = false;
    const onFocusMoved = (event: FocusEvent) => { if (event.target !== trigger) focusMoved = true; };
    const onPointerMoved = (event: PointerEvent) => { if (event.target !== trigger) focusMoved = true; };
    const onVisibilityChanged = () => { if (document.visibilityState === 'hidden') focusMoved = true; };
    if (trigger) {
      document.addEventListener('focusin', onFocusMoved);
      document.addEventListener('pointerdown', onPointerMoved);
      document.addEventListener('visibilitychange', onVisibilityChanged);
    }
    pause();
    const request = ++generation.current;
    generator.current.cancel();
    setSheet(null); setGenerating(true); setError(null); setRestartOpen(false);
    try {
      const pack = await generator.current.generate();
      if (request !== generation.current) return;
      const next = newTwentyFourProgress(nextMode, pack);
      await saveQueue.current;
      if (request !== generation.current) return;
      epoch.current++;
      conflictRef.current = null; setConflict(null);
      setMode(nextMode);
      setEditorRevision((revision) => revision + 1);
      const visible = document.visibilityState !== 'hidden';
      if (trigger && !focusMoved && visible) moveFocusToInput.current = true;
      persist(next, true);
      if (nextMode === 'challenge') deadlineMono.current = performance.now() + 60_000;
      runningRef.current = visible; setRunning(visible);
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error && cause.message !== '已取消生成' ? cause.message : '题组生成失败，请重试');
    } finally {
      document.removeEventListener('focusin', onFocusMoved);
      document.removeEventListener('pointerdown', onPointerMoved);
      document.removeEventListener('visibilitychange', onVisibilityChanged);
      if (request === generation.current) setGenerating(false);
    }
  }
  function submit(expression: string) {
    advanceClock();
    const current = progressRef.current;
    if (!runningRef.current || !current || current.phase !== 'playing' || conflictRef.current) return;
    const validation = validateTwentyFourExpression(expression, current.pack[current.index]!.cards.map((card) => card.rank));
    if (!validation.ok) { setError(validation.message); return; }
    const answered: TwentyFourProgress = { ...current, phase: 'answered', answers: [...current.answers,
      { kind: current.hints > 0 ? 'assisted' : 'independent', expression: validation.normalized, hints: current.hints }], hints: 0, draft: validation.normalized };
    moveFocusToNext.current = true;
    setAnswerMode(decodeAnswerDraft(current.pack[current.index]!.cards, current.draft, answerMode)?.mode ?? answerMode);
    setError(null); persist(answered, true);
  }
  function hint() {
    advanceClock();
    const current = progressRef.current;
    if (!runningRef.current || !current || current.phase !== 'playing' || current.hints >= 3 || conflictRef.current) return;
    persist({ ...current, hints: current.hints + 1 }, true);
  }
  function reveal() {
    advanceClock();
    const current = progressRef.current;
    if (!runningRef.current || !current || current.phase !== 'playing' || conflictRef.current) return;
    moveFocusToNext.current = true;
    setAnswerMode(decodeAnswerDraft(current.pack[current.index]!.cards, current.draft, answerMode)?.mode ?? answerMode);
    persist({ ...current, phase: 'answered', answers: [...current.answers, { kind: 'revealed', expression: null, hints: current.hints }], hints: 0 }, true);
    setError(null);
  }
  function next() {
    advanceClock();
    const current = progressRef.current;
    if (!runningRef.current || !current || current.phase !== 'answered' || conflictRef.current) return;
    moveFocusToInput.current = current.index < 9;
    const index = current.index + 1;
    const nextProgress: TwentyFourProgress = index === 10
      ? { ...current, index, phase: 'finished', finishReason: 'complete', draft: '', hints: 0 }
      : { ...current, index, phase: 'playing', draft: '', hints: 0 };
    if (index === 10) { runningRef.current = false; setRunning(false); setSheet(null); }
    persist(nextProgress, true);
  }
  useEffect(() => {
    if (moveFocusToNext.current && progress?.phase === 'answered') { moveFocusToNext.current = false; nextButton.current?.focus({ preventScroll: true }); }
    if (moveFocusToInput.current && progress?.phase === 'playing') { moveFocusToInput.current = false; answerSurface.current?.querySelector<HTMLElement>('[data-answer-entry]:not(:disabled)')?.focus({ preventScroll: true }); }
  }, [progress?.phase, progress?.index, running]);

  function requestRestart(trigger: HTMLElement) {
    const draft = progress?.phase === 'playing' ? decodeAnswerDraft(progress.pack[progress.index]!.cards, progress.draft) : null;
    if (!progress || progress.phase === 'finished' || progress.index === 0 && !draft?.expression && !draft?.combinations.length && progress.hints === 0 && progress.answers.length === 0) { void start(mode, trigger); return; }
    pause(); setRestartOpen(true);
  }
  useEffect(() => {
    if (!restartOpen) return;
    cancelRestart.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setRestartOpen(false); restartButton.current?.focus(); }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(restartDialog.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [restartOpen]);
  function prepareExit() {
    choiceGeneration.current++;
    sharedReadGeneration.current++;
    pause();
    generator.current.cancel();
    generation.current++;
    setGenerating(false);
  }
  useImperativeHandle(prepareExitRef, () => prepareExit);
  function exit() { if (!prepareExitRef) prepareExit(); onExit(); }
  async function adoptShared() {
    const observed = conflictRef.current;
    if (!observed || observed.kind !== 'valid') return;
    const choice = ++choiceGeneration.current;
    sharedReadGeneration.current++;
    pause(); epoch.current++; await saveQueue.current;
    if (!mounted.current || choice !== choiceGeneration.current || conflictRef.current !== observed) return;
    const snapshot = await readTwentyFourSnapshot();
    if (!mounted.current || choice !== choiceGeneration.current || conflictRef.current !== observed) return;
    if (snapshot.kind === 'unavailable') { setConflictNotice('共享进度暂不可读取，请稍后重试。'); return; }
    if (snapshot.kind !== 'valid' || snapshot.token !== observed.token) {
      sharedReadGeneration.current++;
      conflictRef.current = snapshot; setConflict(snapshot);
      setConflictNotice('共享进度又有更新，请按新预览选择。');
      return;
    }
    sharedReadGeneration.current++;
    knownToken.current = snapshot.token;
    pendingToken.current = null;
    conflictRef.current = null; setConflict(null); setConflictNotice(null); clearTwentyFourDraft();
    progressRef.current = observed.progress; setProgress(observed.progress); setMode(observed.progress.mode);
    setEditorRevision((revision) => revision + 1);
    setError(null); setSaveNotice('已切换到另一窗口保存的题组，计时已暂停');
  }
  async function keepCurrent() {
    const observed = conflictRef.current;
    if (!observed) return;
    const choice = ++choiceGeneration.current;
    sharedReadGeneration.current++;
    pause(); await saveQueue.current;
    if (!mounted.current || choice !== choiceGeneration.current || conflictRef.current !== observed) return;
    const local = progressRef.current;
    if (!local) return;
    const latest = await readTwentyFourSnapshot();
    if (!mounted.current || choice !== choiceGeneration.current || conflictRef.current !== observed) return;
    if (latest.kind === 'unavailable') { setError('共享存档暂不可读取，当前进度仍在此标签。'); return; }
    const observedToken = observed?.kind === 'valid' || observed?.kind === 'invalid' ? observed.token : null;
    const latestToken = latest.kind === 'valid' || latest.kind === 'invalid' ? latest.token : null;
    if (pendingToken.current && latestToken === pendingToken.current) {
      sharedReadGeneration.current++;
      knownToken.current = latestToken;
      pendingToken.current = null;
      conflictRef.current = null; setConflict(null);
      persist(local, true);
      setError(null); setSaveNotice('已确认当前题组的保存，计时仍暂停');
      return;
    }
    if (latestToken !== observedToken) { sharedReadGeneration.current++; conflictRef.current = latest; setConflict(latest); setConflictNotice('另一窗口又更新了，请重新比较后选择。'); return; }
    const currentEpoch = ++epoch.current;
    const result = await writeTwentyFourProgress(local, latestToken, () => currentEpoch === epoch.current && choice === choiceGeneration.current,
      (token) => {
        if (!mounted.current || currentEpoch !== epoch.current || choice !== choiceGeneration.current) return;
        knownToken.current = latestToken;
        pendingToken.current = token;
        setUnsaved(!writeTwentyFourDraft({ progress: local, baseToken: latestToken, pendingToken: token }));
      });
    if (!mounted.current || currentEpoch !== epoch.current || choice !== choiceGeneration.current) return;
    if (result.kind === 'conflict') {
      sharedReadGeneration.current++;
      conflictRef.current = result.snapshot; setConflict(result.snapshot);
      setConflictNotice('另一窗口又更新了，请重新比较后选择。');
      return;
    }
    if (result.kind === 'uncertain') {
      knownToken.current = latestToken;
      pendingToken.current = result.token;
      setUnsaved(!writeTwentyFourDraft({ progress: local, baseToken: latestToken, pendingToken: result.token }));
      setError('共享保存结果尚待确认，当前进度仍在此标签。');
      return;
    }
    if (result.kind !== 'saved') { setError('保存失败，当前进度仍在此标签。'); return; }
    knownToken.current = result.token;
    pendingToken.current = null;
    sharedReadGeneration.current++;
    conflictRef.current = null; setConflict(null); setConflictNotice(null); clearTwentyFourDraft(); setUnsaved(false);
    setError(null); setSaveNotice('当前题组已保存，计时仍暂停');
  }

  const current = progress && progress.phase !== 'finished' ? progress.pack[progress.index] : null;
  const steps = current ? solutionSteps(current.solution) : [];
  const stats = progress ? answerSummary(progress) : null;
  const answer = progress?.answers[progress.index];
  const canOperate = !!progress && running && !conflict && progress.phase !== 'finished';
  const timed = progress?.mode === 'challenge';
  const modeChoices = <fieldset className="tabletop-choice">
    <legend>{progress ? '下组设置' : '题组模式'}</legend>
    <label><input type="radio" checked={mode === 'practice'} onChange={() => setMode('practice')} />
      <span><InfinityIcon size={19} />不限时练 10 题</span></label>
    <label><input type="radio" checked={mode === 'challenge'} onChange={() => setMode('challenge')} />
      <span><Timer size={17} />60 秒挑战</span></label>
  </fieldset>;
  const showProgress = progress && progress.phase !== 'finished';
  const challengeClock = timed && progress && <span className={progress.remainingMs <= 10_000 ? 'tf-danger' : ''}
    role="timer" aria-label={`剩余 ${(progress.remainingMs / 1000).toFixed(1)} 秒`}>{(progress.remainingMs / 1000).toFixed(1)}s</span>;
  const round = progress && <><div className="tf-roundbar">
    <button type="button" className="tf-pace" ref={restartButton} aria-haspopup="dialog" aria-label="题组设置" title="题组设置"
      onClick={() => setSheet('settings')} disabled={generating || !!conflict}>
      {timed ? <><Timer size={18} />{challengeClock}</> : <><InfinityIcon size={21} />不限时</>}<ChevronDown size={15} />
    </button>
    <div className="tf-track24">
      <h2>第 {progress.index + 1} / 10 题</h2>
      <div className="tf-trackdots" aria-hidden="true">{progress.pack.map((_, index) => {
        const kind = progress.answers[index]?.kind;
        return <i key={index} className={kind ? 'tf-' + kind : index === progress.index ? 'tf-now' : undefined} />;
      })}</div>
    </div>
    <div className="tf-side24">
      <GameAction icon={Lightbulb} aria-label="提示一步" title="提示一步" aria-haspopup="dialog" disabled={!canOperate || !!answer}
        onClick={() => { if (!progress.hints) hint(); setSheet('hint'); }}><span>提示</span></GameAction>
      <GameAction icon={running ? Pause : Play} aria-label={running ? '暂停' : '继续'} title={running ? '暂停' : '继续'}
        disabled={generating || !!conflict} className={running ? '' : 'game-solid'} onClick={running ? pause : resume} />
    </div>
  </div>
    {!running && !conflict && <p className="tf-paused" role="status">{generating ? '正在生成 10 道题…' : '已暂停，点击继续后作答'}</p>}
  </>;
  return <main className="practice-shell solo-shell tabletop-shell game-table surface-cards twenty-four-practice" inert={returning}>
    <PracticeHeader gameId="twenty-four" title="24 点 · 单人练习" onBack={exit} backLabel="返回等待房" inviteCode={inviteCode} returning={returning} />
    {!booted ? <p className="tabletop-loading" role="status">正在读取上次练习…</p> : <>
      {saveNotice === '进度已保存' && <p className="sr-only" role="status">{saveNotice}</p>}
      {(conflict || unsaved || saveNotice && saveNotice !== '进度已保存' || error && (!running || conflict)) && <div className="tabletop-notices">
        {saveNotice && saveNotice !== '进度已保存' && <p className="solo-save-note" role="status">{saveNotice}</p>}
        {error && (!running || conflict) && <p role="alert">{error}</p>}
        {unsaved && <p className="solo-save-note is-warning" role="status">浏览器无法保存当前草稿；刷新后可能丢失本次进度。</p>}
        {conflict && <div className="solo-conflict" role="status"><strong>另一窗口的 24 点进度已改变</strong>
          {conflictNotice && <p className="twenty-four-conflict-notice">{conflictNotice}</p>}
          <div className="twenty-four-conflict-previews">
            {progress ? <ConflictPreview title="当前标签" progress={progress} /> : <p>当前：尚未开始</p>}
            {conflict.kind === 'valid' ? <ConflictPreview title="共享存档" progress={conflict.progress} /> : <p>共享：{conflict.kind === 'empty' ? '暂无记录' : '存档无法校验'}</p>}
          </div>
          <small>选择前不会覆盖另一窗口。计时已暂停。</small><div className="solo-conflict-actions">
            {conflict.kind === 'valid' && <button className="ui-button" type="button" onClick={() => void adoptShared()}>接着共享进度</button>}
            {progress && <button className="ui-button" type="button" onClick={() => void keepCurrent()}>保存当前题组</button>}
          </div></div>}
      </div>}
      {!progress ? <section className="tabletop-panel tf-setup" aria-label="24 点练习设置">
        <h2>选择玩法</h2>
        {modeChoices}
        <p>{mode === 'practice' ? '每组 10 题，不限时间，随时可以暂停。' : '60 秒内挑战 10 题，查看解法时继续计时。'}</p>
        <button type="button" className="tabletop-start" disabled={generating} onClick={event => void start(mode, event.currentTarget)}>
          {generating ? '正在生成 10 道题…' : error ? '重试生成题组' : '开始练习'}
        </button>
      </section> : progress.phase === 'finished' ?
        <section className="play-stage tf-cards-view" aria-label="本组结果"><div className="tf-calcend">
          <h2 className="sr-only">本组结算</h2>
          <h3>{progress.finishReason === 'time' ? '时间到，本组结束' : '10 题完成'}</h3>
          <div className="tf-calcscore">
            <span><b>{stats?.independent}</b>独立解出</span>
            <span><b>{stats?.assisted}</b>参考解出</span>
            <span><b>{stats?.revealed}</b>查看答案</span>
          </div>
          <p className="sr-only">答对 {stats?.solved} 题，其中独立解出 {stats?.independent} 题、参考解出 {stats?.assisted} 题，查看答案 {stats?.revealed} 题。</p>
          <div className="tf-end-buttons">
            <GameAction disabled={generating || !!conflict} onClick={() => setSheet('settings')} aria-haspopup="dialog">题组设置</GameAction>
            <GameAction className="game-solid" disabled={generating || !!conflict} onClick={event => void start(mode, event.currentTarget)}>
              {generating ? '正在生成 10 道题…' : '再来一组'}
            </GameAction>
          </div>
        </div></section>
      : <section ref={answerSurface} className="play-stage tf-cards-view" aria-label="24 点单人题面">
        <TwentyFourAnswer key={`${editorRevision}-${progress.index}`} cards={current!.cards} canEdit={canOperate && progress.phase === 'playing'}
          showPanel={progress.phase === 'playing'} initialValue={progress.draft} inputId="twenty-four-expression" defaultMode={answerMode} onModeChange={setAnswerMode}
          onChange={draft => { const old = progressRef.current; if (old?.phase === 'playing') { setError(null); persist({ ...old, draft }); } }}
          onSubmit={submit} note={error ?? undefined} noteAlert={!!error && running && !conflict} header={round}
          resolution={<>
            <div className="tf-console24" role="status">
              <p className="tf-line24 tf-correct">{answer?.kind === 'independent' ? '独立解出' : answer?.kind === 'assisted' ? '参考解出' : '已查看答案'}</p>
              <strong className="tf-answer24 tf-result-expression" tabIndex={0}>{answer?.expression ?? current!.solution} = 24</strong>
            </div>
            <div className="tf-calcfoot tf-next">
              {timed && running && <span>计时仍在继续</span>}
              <GameAction className="game-solid" ref={nextButton} disabled={!canOperate} onClick={next}>
                {progress.index === 9 ? '查看本组结果' : '下一题'}<ArrowRight size={17} />
              </GameAction>
            </div>
          </>} />
      </section>}
      {progress && !conflict && sheet === 'settings' && <GameSheet title="十题概况" className="tf-settings" onClose={() => setSheet(null)}
        footer={<>
          {showProgress && <GameAction disabled={generating} onClick={() => { setSheet(null); requestRestart(restartButton.current!); }}>重新开始</GameAction>}
          <GameAction className="game-solid" onClick={() => setSheet(null)}>完成</GameAction>
        </>}>
        <div className="tf-stats"><span>独立解出 {stats?.independent}</span><span>参考解出 {stats?.assisted}</span><span>查看答案 {stats?.revealed}</span></div>
        <ol className="tf-overview" aria-label="十题概况">{progress.pack.map((_, index) => {
          const kind = progress.answers[index]?.kind;
          const present = index === progress.index && showProgress;
          return <li key={index} aria-current={present ? 'step' : undefined}>
            <span>{index + 1}</span><small>{kind === 'independent' ? '独立' : kind === 'assisted' ? '参考' : kind === 'revealed' ? '看答案' : present ? '当前' : '待答'}</small>
          </li>;
        })}</ol>
        {modeChoices}
        {showProgress && <p>切换模式后，重新开始或完成本组再生效。</p>}
      </GameSheet>}
      {sheet === 'hint' && progress?.phase === 'playing' && canOperate && <GameSheet title="一种可行解法的步骤" onClose={() => setSheet(null)}
        footer={<>
          <GameAction onClick={() => { setSheet(null); reveal(); }}>查看完整答案</GameAction>
          {progress.hints < 3 ? <GameAction className="game-solid" onClick={hint}>再看一步</GameAction>
            : <GameAction className="game-solid" onClick={() => setSheet(null)}>继续作答</GameAction>}
        </>}>
        <ol className="tf-step24" aria-live="polite">{steps.slice(0, progress.hints).map((step, index) => <li key={index}>{step}</li>)}</ol>
        <p>使用提示后答对计为“参考解出”。{timed && '计时仍在继续。'}</p>
      </GameSheet>}
    </>}
    {restartOpen && <div className="ui-backdrop" onClick={(event) => { if (event.target === event.currentTarget) { setRestartOpen(false); restartButton.current?.focus(); } }}><div ref={restartDialog} className="ui-dialog" role="alertdialog" aria-modal="true" aria-labelledby="twenty-four-restart-title" aria-describedby="twenty-four-restart-description"><h2 id="twenty-four-restart-title">重新开始这组？</h2><p id="twenty-four-restart-description">当前作答与草稿会清空，并按“{mode === 'practice' ? '不限时练习' : '60 秒挑战'}”生成新题组。</p><div className="ui-dialog-actions"><button className="ui-button" ref={cancelRestart} type="button" onClick={() => { setRestartOpen(false); restartButton.current?.focus(); }}>继续这组</button><button type="button" className="ui-button is-danger" onClick={(event) => void start(mode, event.currentTarget)}>清空并重新开始</button></div></div></div>}
  </main>;
}
