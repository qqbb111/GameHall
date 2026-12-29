import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { FourCards } from '@gamehall/game-core';
import { Keyboard, Layers, RotateCcw, Undo2 } from 'lucide-react';
import { GameAction } from './GameSurface';
import { TwentyFourDeck } from './TwentyFourDeck';
import './twenty-four-table.css';
import { TwentyFourExpressionEditor } from './TwentyFourExpressionEditor';
import { combineOperands, decodeAnswerDraft, encodeAnswerDraft, formatOperand, operators, replayCombinations, type AnswerDraft, type AnswerMode, type Combination, type Operand, type Operator } from './twenty-four-combinations';

const symbols: Record<Operator, string> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const operatorNames: Record<Operator, string> = { '+': '加', '-': '减', '*': '乘', '/': '除以' };

export function TwentyFourAnswer({ cards, canEdit, canSubmit = true, showPanel, initialValue = '', defaultMode = 'cards', onModeChange, onChange, onSubmit, note, noteAlert, inputId, header, resolution }: {
  cards: FourCards; canEdit: boolean; canSubmit?: boolean; showPanel: boolean; initialValue?: string; defaultMode?: AnswerMode;
  onModeChange?: (mode: AnswerMode) => void; onChange?: (draft: string) => void; onSubmit: (expression: string) => void;
  header: ReactNode; resolution: ReactNode; note?: string | undefined; noteAlert?: boolean; inputId?: string;
}) {
  const [draft, setDraft] = useState(() => decodeAnswerDraft(cards, initialValue, defaultMode) ?? { mode: defaultMode, combinations: [], expression: '' });
  const [leftId, setLeftId] = useState<number | null>(null);
  const [operator, setOperator] = useState<Operator | null>(null);
  const [divisionError, setDivisionError] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const focusAfterUpdate = useRef<string | null>(null);
  const operands = replayCombinations(cards, draft.combinations)!;
  const left = operands.find((operand) => operand.id === leftId);
  const final = operands.length === 1 ? operands[0] : undefined;
  const solved = final?.numerator === 24 && final.denominator === 1;
  const editingCards = showPanel && draft.mode === 'cards';
  const editingKeyboard = showPanel && draft.mode === 'keyboard';

  useLayoutEffect(() => {
    const selector = focusAfterUpdate.current;
    if (!selector) return;
    focusAfterUpdate.current = null;
    panel.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  });

  function update(next: AnswerDraft) {
    setDraft(next);
    const serialized = encodeAnswerDraft(next);
    if (serialized !== encodeAnswerDraft(draft)) onChange?.(serialized);
  }

  function clearSelection() {
    setLeftId(null);
    setOperator(null);
    setDivisionError(false);
  }

  function chooseOperand(operand: Operand, trigger: HTMLElement) {
    if (!canEdit || final) return;
    if (operand.id === leftId) { clearSelection(); return; }
    if (!left || !operator) {
      setLeftId(operand.id);
      setDivisionError(false);
      return;
    }
    const step: Combination = { left: left.id, operator, right: operand.id };
    const combined = combineOperands(operands, step);
    if (!combined) { setDivisionError(true); return; }
    if (document.activeElement === trigger) {
      focusAfterUpdate.current = combined.length > 1 ? `[data-operand="${left.id | operand.id}"]`
        : combined[0]?.numerator === 24 && combined[0].denominator === 1 && canSubmit ? '.tf-submit-card' : '.tf-undo';
    }
    clearSelection();
    update({ ...draft, combinations: [...draft.combinations, step] });
  }

  function changeMode(mode: AnswerMode) {
    if (mode === draft.mode) return;
    if (canEdit) focusAfterUpdate.current = '[data-answer-entry]:not(:disabled)';
    clearSelection();
    update({ ...draft, mode });
    onModeChange?.(mode);
  }

  function changeSteps(combinations: Combination[]) {
    clearSelection();
    focusAfterUpdate.current = '[data-answer-entry]:not(:disabled)';
    update({ ...draft, combinations });
  }

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const stage = panel.current?.parentElement;
    if (!editingKeyboard || !viewport || !stage) return;
    // On mobile the keyboard may pan the visual viewport without resizing the document.
    const fitEditor = () => {
      const top = stage.getBoundingClientRect().top - (parseFloat(stage.style.getPropertyValue('--tf-inset')) || 0);
      const inset = viewport.offsetTop - top;
      if (viewport.scale === 1 && window.innerHeight - viewport.height > 90 && stage.contains(document.activeElement)) {
        stage.style.setProperty('--tf-visible', Math.max(0, viewport.height + Math.min(0, inset)) + 'px');
        stage.style.setProperty('--tf-inset', Math.max(0, inset) + 'px');
      } else {
        stage.style.removeProperty('--tf-visible');
        stage.style.removeProperty('--tf-inset');
      }
    };
    fitEditor();
    viewport.addEventListener('resize', fitEditor);
    viewport.addEventListener('scroll', fitEditor);
    return () => {
      viewport.removeEventListener('resize', fitEditor);
      viewport.removeEventListener('scroll', fitEditor);
      stage.style.removeProperty('--tf-visible');
      stage.style.removeProperty('--tf-inset');
    };
  }, [editingKeyboard]);

  const instruction = final ? solved ? '已算出 24，可以提交' : '结果不是 24，可撤销重算'
    : !left ? '点一个数，再选运算' : operator ? `${formatOperand(left)} ${symbols[operator]} …  选第二个数` : `${formatOperand(left)} …  选运算符`;
  return <div className={editingKeyboard ? 'tf-arithmetic tf-typing' : 'tf-arithmetic'} ref={panel} onKeyDown={event => {
    if (editingCards && event.key === 'Escape' && left) { event.preventDefault(); clearSelection(); }
  }}>
    {header}
    {editingCards && <>
      <TwentyFourDeck cards={cards} operands={operands} selected={leftId} disabled={!canEdit} onChoose={chooseOperand} />
      <div className="tf-console24">
        {divisionError || noteAlert
          ? <p className="tf-line24 tf-bad" role="alert">{divisionError ? '不能除以零' : note}</p>
          : <p className={solved ? 'tf-line24 tf-correct' : 'tf-line24'} role="status" aria-atomic="true">{instruction}</p>}
        {final ? solved
          ? <GameAction className="game-solid tf-submit-card" data-answer-entry={canSubmit || undefined}
              disabled={!canEdit || !canSubmit} onClick={() => onSubmit(final.expression)}>提交答案</GameAction>
          : <div className="tf-answer24 tf-result-expression" tabIndex={0}>{final.expression} = {formatOperand(final)}</div>
          : <div className="tf-operators" role="group" aria-label="运算符">
            {operators.map(item => <button type="button" key={item} aria-label={operatorNames[item]} aria-pressed={operator === item}
              disabled={!canEdit || !left} onClick={event => {
                setOperator(operator === item ? null : item);
                setDivisionError(false);
                if (operator !== item && event.detail === 0) panel.current?.querySelector<HTMLElement>(`[data-operand]:not([data-operand="${leftId}"])`)?.focus({ preventScroll: true });
              }}>{symbols[item]}</button>)}
          </div>}
      </div>
    </>}
    <div className="tf-typeboard" hidden={editingCards}>
      <TwentyFourExpressionEditor cards={cards} canEdit={canEdit && editingKeyboard} canSubmit={canSubmit} showPanel={showPanel} initialValue={draft.expression}
        onChange={expression => update({ ...draft, expression })} onSubmit={onSubmit} note={note} noteAlert={noteAlert ?? false} inputId={inputId ?? 'expression'} focusEntry={editingKeyboard} />
    </div>
    {showPanel ? <div className="tf-calcfoot" role="group" aria-label="作答方式">
      <GameAction icon={editingCards ? Keyboard : Layers} disabled={!canEdit} onClick={() => changeMode(editingCards ? 'keyboard' : 'cards')}>
        {editingCards ? '键盘输入' : '点牌计算'}
      </GameAction>
      {editingCards && <>
        <GameAction className="tf-undo" icon={Undo2} aria-label="撤销一步" data-answer-entry={!!final && (!solved || !canSubmit) || undefined}
          disabled={!canEdit || draft.combinations.length === 0} onClick={() => changeSteps(draft.combinations.slice(0, -1))}>撤销</GameAction>
        <GameAction icon={RotateCcw} aria-label="重置算式" disabled={!canEdit || draft.combinations.length === 0 && !left} onClick={() => changeSteps([])}>重置</GameAction>
      </>}
    </div> : resolution}
  </div>;
}
