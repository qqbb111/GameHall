import { useState } from 'react';
import { Crown } from 'lucide-react';
import { canAffordSplendorCard, type SplendorCard, type SplendorNoble, type SplendorPlayerView, type SplendorView } from '@gamehall/game-core';
import { describeCost } from './splendor-table';
import { CardOffer, NobleCrest } from './GemMark';
import type { Deal } from './SplendorSheets';

const tiers = [3, 2, 1] as const;
type Slot = SplendorCard | null;

// The server removes a purchased card and appends the replacement. Keep surviving cards in place.
function fillSlots(cards: SplendorCard[], before: Slot[] = []): Slot[] {
  const available = new Map(cards.map(card => [card.id, card]));
  const slots = Array.from({ length: 4 }, (_, column) => {
    const old = before[column];
    if (!old) return null;
    const current = available.get(old.id);
    available.delete(old.id);
    return current ?? null;
  });
  const rest = available.values();
  return slots.map(card => card ?? rest.next().value ?? null);
}

function MarketRow({ cards, me, canAct, onDeal }: {
  cards: SplendorCard[]; me: SplendorPlayerView; canAct: boolean; onDeal: (deal: Deal) => void;
}) {
  const [row, setRow] = useState(() => ({ cards, slots: fillSlots(cards) }));
  if (row.cards !== cards) setRow({ cards, slots: fillSlots(cards, row.slots) });
  return row.slots.map((card, art) => card ?
    <CardOffer key={art} art={art} card={card} affordable={canAct && canAffordSplendorCard(me, card)}
      onOpen={() => onDeal({ source: { kind: 'market', tier: card.tier, cardId: card.id }, art })} /> :
    <span key={art} className="gem-empty">已售罄</span>);
}

export function SplendorMarket({ state, me, canAct, onDeal, invited, inspect }: {
  state: SplendorView; me: SplendorPlayerView; canAct: boolean; onDeal: (deal: Deal) => void;
  invited: SplendorNoble[]; inspect: (id: string) => void;
}) {
  return <div className="gem-markets">
    <div className="gem-nobles" role="group" aria-label="公共贵族">
      <span className="gem-nobletitle"><Crown aria-hidden="true" strokeWidth={1.6} />贵族</span>
      <div className="gem-visitors" data-count={state.playerCount + 1}>
        {state.nobles.map(noble => <button key={noble.id} type="button" className={invited.includes(noble) ? 'gem-noble gem-invited' : 'gem-noble'}
          aria-label={`贵族 ${noble.id}，3 分，要求 ${describeCost(noble.requirement)}`} aria-haspopup="dialog" onClick={() => inspect(noble.id)}>
          <NobleCrest noble={noble} />
        </button>)}
        {!state.nobles.length && <span className="gem-empty">暂无贵族</span>}
      </div>
    </div>
    {tiers.map(tier => <div key={tier} className="gem-tier" role="group" aria-label={tier + ' 阶市场'}>
      <button className="gem-deck" type="button" data-tier={tier} disabled={!canAct || me.reservedCount >= 3 || !state.deckCounts[tier]}
        aria-haspopup="dialog" aria-label={`盲抽保留 ${tier} 阶顶牌，剩余 ${state.deckCounts[tier]} 张`}
        onClick={() => onDeal({ source: { kind: 'deck', tier }, art: 0 })}>
        <span>{['', 'Ⅰ', 'Ⅱ', 'Ⅲ'][tier]}</span><b>{state.deckCounts[tier]}</b>
      </button>
      <MarketRow cards={state.market[tier]} me={me} canAct={canAct} onDeal={onDeal} />
    </div>)}
  </div>;
}
