import { useLayoutEffect, useRef } from 'react';
import type { FourCards } from '@gamehall/game-core';
import { formatOperand, twentyFourCardLabel, twentyFourRankLabel, twentyFourSuits, type Operand } from './twenty-four-combinations';

const cardImages = import.meta.glob<string>('./assets/holdem/cards/*.webp', { eager: true, import: 'default', query: '?url' });

export function TwentyFourCardFace({ card }: { card: FourCards[number] }) {
  const rank = twentyFourRankLabel(card.rank);
  const image = cardImages[`./assets/holdem/cards/${rank}${card.suit}.webp`];
  return <>
    <span aria-hidden="true" className={card.suit === 'H' || card.suit === 'D' ? 'tf-phonepip tf-ruby' : 'tf-phonepip'}>
      <strong>{rank}</strong><em>{twentyFourSuits[card.suit]}</em>
    </span>
    <i aria-hidden="true" className="tf-pcart" style={{ backgroundImage: `url("${image}")` }} />
    {rank !== String(card.rank) && <small aria-hidden="true">{card.rank}</small>}
  </>;
}

type Place = { element: HTMLButtonElement; id: number; center: number };

function CombinedCard({ cards, operand }: { cards: FourCards; operand: Operand }) {
  const value = formatOperand(operand);
  // The combination builder wraps every binary operation in one pair of parentheses.
  const source = operand.expression.slice(1, -1).replaceAll('*', '×').replaceAll('/', '÷').replaceAll('-', '−');
  return <>
    <span className="tf-fromcards">{cards.map((card, index) => (operand.id & (1 << index)) !== 0 &&
      <em key={index} className={card.suit === 'H' || card.suit === 'D' ? 'tf-ruby' : undefined}>{twentyFourCardLabel(card)}</em>)}</span>
    <b style={{ fontSize: `${Math.min(43, 130 / value.length)}cqw` }}>{value}</b>
    <span className="tf-equation" style={{ fontSize: `${Math.min(13.5, 156 / source.length)}cqw` }}>{source}</span>
  </>;
}

export function TwentyFourDeck({ cards, operands, selected, disabled, onChoose }: {
  cards: FourCards; operands: Operand[]; selected: number | null; disabled: boolean;
  onChoose: (operand: Operand, trigger: HTMLButtonElement) => void;
}) {
  const tray = useRef<HTMLDivElement>(null);
  const previous = useRef<Place[]>([]);
  const ids = operands.map(operand => operand.id).join('.');
  useLayoutEffect(() => {
    const hand = tray.current!;
    const width = hand.offsetWidth;
    if (!width) return;
    // Bit masks identify the same physical cards even when two ranks are identical.
    const before = previous.current;
    const next = Array.from(hand.querySelectorAll<HTMLButtonElement>('[data-operand]'), element => ({
      element, id: Number(element.dataset.operand), center: (element.offsetLeft + element.offsetWidth / 2) / width,
    }));
    previous.current = next;
    if (!before.length || !hand.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animations: Animation[] = [];
    const ghosts: HTMLElement[] = [];
    const timing = { duration: 230, easing: 'cubic-bezier(.2,.72,.24,1)' };
    for (const target of next) {
      const sources = before.filter(item => (target.id & item.id) !== 0);
      const first = sources[0];
      if (!first) continue;
      if (sources.length === 1) {
        const dx = (first.center - target.center) * width;
        if (dx) animations.push(target.element.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], timing));
        continue;
      }
      for (const item of sources) {
        const ghost = item.element.cloneNode(true) as HTMLElement;
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        ghost.removeAttribute('data-operand');
        ghost.removeAttribute('data-answer-entry');
        ghost.classList.add('tf-merging');
        ghost.style.left = `${item.center * 100}%`;
        hand.parentElement!.append(ghost);
        ghosts.push(ghost);
        const transform = `translateX(calc(-50% + ${(target.center - item.center) * width}px)) scale(.96)`;
        const flight = ghost.animate([{ transform: 'translateX(-50%)' }, { transform, opacity: 1, offset: .78 }, { transform, opacity: 0 }], timing);
        flight.onfinish = () => ghost.remove();
        animations.push(flight);
      }
      animations.push(target.element.animate([
        { opacity: 0, transform: 'scale(.94)' }, { opacity: 0, transform: 'scale(.94)', offset: .5 },
        { opacity: 1, transform: 'scale(1.025)', offset: .82 }, { opacity: 1, transform: 'none' },
      ], { ...timing, duration: 310 }));
    }
    const clear = () => {
      for (const animation of animations) animation.cancel();
      for (const ghost of ghosts) ghost.remove();
    };
    window.addEventListener('resize', clear, { once: true });
    return () => { window.removeEventListener('resize', clear); clear(); };
  }, [ids]);

  return <div className="tf-hands">
    <div className="tf-fourhand" ref={tray} role="group" aria-label="可用数字">
      {operands.map((operand, index) => {
        const { card, id } = operand;
        const value = formatOperand(operand);
        const classes = ['tf-pcard', card ? 'tf-plain' : 'tf-sum', selected === id && 'tf-chosen',
          value === '24' && operands.length === 1 && 'tf-right-answer'];
        return <button type="button" key={id} data-operand={id} data-answer-entry={index === 0 || undefined}
          className={classes.filter(Boolean).join(' ')} disabled={disabled || operands.length === 1}
          aria-pressed={id === selected} title={card ? undefined : `${operand.expression} = ${value}`}
          aria-label={card ? `${twentyFourCardLabel(card)}，数值 ${card.rank}` : `合并结果 ${value}`}
          onClick={event => onChoose(operand, event.currentTarget)}>
          {card ? <TwentyFourCardFace card={card} /> : <CombinedCard cards={cards} operand={operand} />}
        </button>;
      })}
    </div>
  </div>;
}
