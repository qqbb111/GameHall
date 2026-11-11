import { useLayoutEffect, useRef, useState } from 'react';
import type { FourCards } from '@gamehall/game-core';
import { TwentyFourExpressionEditor, TwentyFourCardFace } from './TwentyFourExpressionEditor';
import { combineOperands, decodeAnswerDraft, encodeAnswerDraft, formatOperand, operators, replayCombinations, twentyFourCardLabel, type AnswerDraft, type AnswerMode, type Combination, type Operand, type Operator } from './twenty-four-combinations';

const symbols: Record<Operator, string> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const operatorNames: Record<Operator, string> = { '+': '加', '-': '减', '*': '乘', '/': '除以' };

export function TwentyFourAnswer({ cards, canEdit, canSubmit = true, showPanel, initialValue = '', defaultMode = 'cards', onModeChange, onChange, onSubmit, note, noteAlert, inputId }: {
  cards: FourCards; canEdit: boolean; canSubmit?: boolean; showPanel: boolean; initialValue?: string; defaultMode?: AnswerMode;
  onModeChange?: (mode: AnswerMode) => void; onChange?: (draft: string) => void; onSubmit: (expression: string) => void;
  note?: string | undefined; noteAlert?: boolean; inputId?: string;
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
        : combined[0]?.numerator === 24 && combined[0].denominator === 1 && canSubmit ? '.twenty-four-combine-actions .is-primary' : '.twenty-four-combine-actions button';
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

  return <div className="twenty-four-answer-mode" ref={panel} onKeyDown={(event) => {
    if (editingCards && event.key === 'Escape' && left) { event.preventDefault(); clearSelection(); }
  }}>
    {showPanel && <div className="ui-choice-grid twenty-four-mode-switch" role="group" aria-label="作答方式">
      <button className="ui-button" type="button" disabled={!canEdit} aria-pressed={editingCards} onClick={() => changeMode('cards')}>点牌计算</button>
      <button className="ui-button" type="button" disabled={!canEdit} aria-pressed={editingKeyboard} onClick={() => changeMode('keyboard')}>键盘输入</button>
    </div>}
    {editingCards && <div className="twenty-four-combine">
      <div className="playing-cards" role="group" aria-label="可用数字">
        {operands.map((operand, index) => <button type="button" key={operand.id} data-operand={operand.id} data-answer-entry={index === 0 || undefined}
          className={`playing-card ${operand.card ? operand.card.suit === 'H' || operand.card.suit === 'D' ? 'red' : '' : 'is-combined'}`}
          disabled={!canEdit || !!final} aria-pressed={operand.id === leftId}
          aria-label={operand.card ? `${twentyFourCardLabel(operand.card)}，数值 ${operand.card.rank}` : `合并结果 ${formatOperand(operand)}`}
          onClick={(event) => chooseOperand(operand, event.currentTarget)}>
          {operand.card ? <TwentyFourCardFace card={operand.card} /> : <><strong>{formatOperand(operand)}</strong><small>{operand.expression}</small></>}
        </button>)}
      </div>
      <div className="twenty-four-combine-panel">
        <p className="twenty-four-combine-status" role="status" aria-atomic="true">{final ? solved ? '已算出 24，可以提交' : '结果不是 24，可撤销重算'
          : !left ? '点一个数，再选运算' : operator ? `${formatOperand(left)} ${symbols[operator]} …  选第二个数` : `${formatOperand(left)} …  选运算符`}</p>
        <div className="twenty-four-operators" role="group" aria-label="运算符">
          {operators.map((item) => <button className="ui-button" type="button" key={item} aria-label={operatorNames[item]} aria-pressed={operator === item}
            disabled={!canEdit || !left} onClick={(event) => {
              setOperator(operator === item ? null : item);
              setDivisionError(false);
              if (operator !== item && event.detail === 0) panel.current?.querySelector<HTMLElement>(`[data-operand]:not([data-operand="${leftId}"])`)?.focus({ preventScroll: true });
            }}>{symbols[item]}</button>)}
        </div>
        {divisionError && <p className="twenty-four-combine-error" role="alert">不能除以零</p>}
        <div className="twenty-four-combine-actions">
          <button className="ui-button" type="button" data-answer-entry={!!final && (!solved || !canSubmit) || undefined} disabled={!canEdit || draft.combinations.length === 0} onClick={() => changeSteps(draft.combinations.slice(0, -1))}>撤销一步</button>
          <button className="ui-button" type="button" disabled={!canEdit || draft.combinations.length === 0 && !left} onClick={() => changeSteps([])}>重置算式</button>
          <button className="ui-button is-primary" type="button" data-answer-entry={solved && canSubmit || undefined} disabled={!canEdit || !canSubmit || !solved} onClick={() => { if (solved) onSubmit(final.expression); }}>提交答案</button>
        </div>
        {noteAlert && <p className="cooldown-note visible" aria-live="polite">{note}</p>}
      </div>
    </div>}
    <div hidden={editingCards}>
      <TwentyFourExpressionEditor cards={cards} canEdit={canEdit && editingKeyboard} canSubmit={canSubmit} showPanel={showPanel} initialValue={draft.expression}
        onChange={(expression) => update({ ...draft, expression })} onSubmit={onSubmit} note={note} noteAlert={noteAlert ?? false} inputId={inputId ?? 'expression'} focusEntry={editingKeyboard} />
    </div>
  </div>;
}
