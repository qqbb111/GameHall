import { Check, Crown } from 'lucide-react';
import { gemColors, type GemCounts, type SplendorCard, type SplendorNoble, type TokenColor } from '@gamehall/game-core';
import { describeCost, gemNames } from './splendor-table';

export function GemMark({ color }: { color: TokenColor }) {
  return <i aria-hidden="true" className={`gem-stone gem-${color}`} />;
}

function Cost({ cost }: { cost: GemCounts }) {
  return <span className="gem-cost">{gemColors.filter(color => cost[color]).map(color =>
    <b className={`gem-fee gem-${color}`} key={color} title={`${gemNames[color]} × ${cost[color]}`}>{cost[color]}</b>)}</span>;
}

export function NobleCrest({ noble }: { noble: SplendorNoble }) {
  return <>
    <span className="gem-laurel"><Crown aria-hidden="true" strokeWidth={2.3} fill="currentColor" />{noble.points}</span>
    <Cost cost={noble.requirement} />
  </>;
}

export function CardArt({ card, art, affordable }: { card: SplendorCard; art: number; affordable?: boolean }) {
  return <span className="gem-place" aria-hidden="true">
    <i className="gem-panorama" style={{ backgroundPosition: `center, center, ${art / 3 * 100}% ${(3 - card.tier) * 50}%` }} />
    <span className="gem-prize">{card.points || ''}</span>
    <GemMark color={card.bonus} /><Cost cost={card.cost} />
    {affordable && <i className="gem-canbuy"><Check strokeWidth={3} /></i>}
  </span>;
}

export function CardOffer({ card, art, affordable, onOpen }: {
  card: SplendorCard; art: number; affordable: boolean; onOpen: () => void;
}) {
  return <button type="button" className={affordable ? 'gem-offer gem-available' : 'gem-offer'}
    data-card={card.id} aria-haspopup="dialog" onClick={onOpen}
    aria-label={`${card.id}，${gemNames[card.bonus]}奖励，${card.points}分${affordable ? '，可购买' : ''}，费用 ${describeCost(card.cost)}`}>
    <CardArt key={card.id} card={card} art={art} affordable={affordable} />
  </button>;
}
