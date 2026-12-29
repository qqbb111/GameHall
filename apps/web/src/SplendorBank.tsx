import type { GameActionCommand } from '@gamehall/protocol';
import { useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Bookmark, Check } from 'lucide-react';
import {
  canAffordSplendorCard, gemColors, tokenColors,
  type GemColor, type SplendorPlayerView, type SplendorView, type TokenColor,
} from '@gamehall/game-core';
import { GameAction } from './GameSurface';
import { emptyTokens, gemNames, total } from './splendor-table';
import { GemMark } from './GemMark';

export function SplendorBank({ state, me, canPlay, busy, onSend, viewHand, chooseNoble, viewScore, outcome, statusRef, error }: {
  state: SplendorView; me: SplendorPlayerView; canPlay: boolean; busy: boolean;
  onSend: (action: GameActionCommand['action']) => void; viewHand: () => void; chooseNoble: () => void;
  viewScore: () => void; outcome: string | null; statusRef?: Ref<HTMLDivElement> | undefined; error: string;
}) {
  const [colors, setColors] = useState<GemColor[]>([]);
  const [same, setSame] = useState(false);
  const [returns, setReturns] = useState(emptyTokens);
  const bank = useRef<HTMLElement>(null);
  const mine = state.turn === me.seat;
  const action = canPlay && state.phase === 'action';
  const returning = mine && state.phase === 'return-tokens';
  const choosing = mine && state.phase === 'choose-noble';
  const available = gemColors.filter(color => state.supply[color] > 0).length;
  const limit = same ? 2 : Math.min(available, 3);
  const ready = action && colors.length > 0 && (colors.length === limit || (!same && available < 3));
  const needs = total(me.tokens) - 10;
  const returned = total(returns);
  const market = Object.values(state.market).flat();
  const canPass = action && !available && ![...market, ...(me.reserved ?? [])].some(card => canAffordSplendorCard(me, card))
    && !(me.reservedCount < 3 && (market.length || Object.values(state.deckCounts).some(Boolean)));
  // On the same turn the server can require a second, mandatory choice.
  useLayoutEffect(() => {
    if (!canPlay || (!returning && !choosing)) return;
    bank.current?.querySelector<HTMLElement>(returning ? '.gem-jewel:enabled' : '.gem-pick-noble')?.focus({ preventScroll: true });
  }, [canPlay, returning, choosing]);

  function pick(color: TokenColor) {
    if (!canPlay) return;
    if (returning) {
      const next = returns[color] >= me.tokens[color] || returned >= needs ? 0 : returns[color] + 1;
      setReturns({ ...returns, [color]: next });
    } else if (action && color !== 'gold') {
      if (same) setColors(colors[0] === color ? [] : [color, color]);
      else if (colors.includes(color)) setColors(colors.filter(item => item !== color));
      else setColors([...colors.slice(0, limit - 1), color]);
    }
  }

  const supplyTitle = returning ? `归还 ${needs} 枚宝石` : choosing ? '选择来访贵族'
    : state.phase === 'return-tokens' ? '等待归还宝石' : state.phase === 'choose-noble' ? '等待选择贵族'
    : state.finalRound ? '最后一轮' : '宝石供应';
  return <section className="gem-trade" ref={bank} aria-label="公共宝石供应">
    <div className="gem-bank">
      <div className="gem-supply-title">
        {outcome ? <div ref={statusRef} tabIndex={-1} role="status" className="room-result-status gem-outcome">{outcome}</div> : <>
          <span>{supplyTitle}</span>
          {returning ? <small>再点可增加或取消</small> : choosing ? <small>本回合只能选择一位</small> :
            <div className="gem-selecttype" role="group" aria-label="拿取方式">
              <button type="button" aria-pressed={!same} disabled={!action}
                onClick={() => { if (same) { setSame(false); setColors([]); } }}>{available < 3 ? '不同颜色' : '异色三枚'}</button>
              <button type="button" aria-pressed={same} disabled={!action || !gemColors.some(color => state.supply[color] >= 4)}
                onClick={() => { if (!same) { setSame(true); setColors([]); } }}>同色两枚</button>
            </div>}
        </>}
      </div>
      <div className="gem-wallet">
        <div className="gem-supply-line gem-supply">{tokenColors.map(color => {
          const count = returning ? me.tokens[color] : state.supply[color];
          const selected = returning ? returns[color] : colors.filter(item => item === color).length;
          const blocked = returning ? !canPlay || !count || (!selected && returned >= needs)
            : !action || color === 'gold' || count < (same ? 4 : 1);
          const label = (returning ? '归还' : '') + gemNames[color] + ' ' + count;
          return <button key={color} type="button" data-gem={color} data-empty={!count || undefined}
            className={`gem-jewel gem-${color}${selected ? ' gem-selected' : ''}`} disabled={blocked}
            aria-label={label + (selected ? `，已选 ${selected} 枚` : '')} aria-pressed={!!selected} title={gemNames[color]}
            onClick={() => pick(color)}>
            <span className="gem-pile" aria-hidden="true">
              {Array.from({ length: Math.max(1, Math.min(count, 4)) }, (_, index) =>
                <i className="gem-chip" style={{ transform: `translateY(${-6.8 * index}%)` }} key={index}><GemMark color={color} /></i>)}
              {selected > 0 && <b>{selected === 1 ? <Check strokeWidth={3.5} /> : selected}</b>}
            </span>
            <strong>{count}</strong>
          </button>;
        })}</div>
        <div className="gem-supply-line gem-holding">{tokenColors.map(color =>
          <b key={color} className={me.tokens[color] ? '' : 'gem-none'} aria-label={`持有${gemNames[color]} ${me.tokens[color]}`}>{me.tokens[color]}</b>)}</div>
        <div className="gem-supply-line gem-bonus">{tokenColors.map(color => {
          const value = color === 'gold' ? '—' : me.bonuses[color] ? '+' + me.bonuses[color] : '0';
          return <b key={color} className={value.startsWith('+') ? '' : 'gem-none'} aria-label={gemNames[color] + '折扣 ' + value}>{value}</b>;
        })}</div>
        <div className="gem-supply-names"><small>{returning ? '可还' : '库存'}</small><small>持有</small><small>折扣</small></div>
      </div>
    </div>
    <div className="gem-actions">
      <GameAction icon={Bookmark} onClick={viewHand} aria-haspopup="dialog">保留牌 {me.reservedCount}/3</GameAction>
      {state.result ? <GameAction className="game-solid" aria-haspopup="dialog" onClick={viewScore}>本局分数</GameAction>
        : busy ? <GameAction className="game-solid" disabled>正在确认…</GameAction>
        : returning ? <GameAction className="game-solid" disabled={!canPlay || returned !== needs} aria-label="确认归还"
            onClick={() => onSend({ type: 'returnTokens', tokens: returns })}>确认归还 <b>{returned} / {needs}</b></GameAction>
        : choosing ? <GameAction className="game-solid gem-pick-noble" disabled={!canPlay} onClick={chooseNoble} aria-haspopup="dialog">选择贵族</GameAction>
        : canPass ? <GameAction className="game-solid" onClick={() => onSend({ type: 'pass' })}>跳过回合</GameAction>
        : <GameAction className="game-solid" disabled={!ready} aria-label="确认拿取"
            onClick={() => onSend({ type: 'takeTokens', colors })}>确认拿取 <b>{colors.length} / {limit}</b></GameAction>}
    </div>
    {error && <p role="alert" className="gem-error">{error}</p>}
  </section>;
}
