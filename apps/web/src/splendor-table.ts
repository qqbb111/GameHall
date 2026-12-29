import { useLayoutEffect, useRef, type RefObject } from 'react';
import { gemColors, tokenColors, type GemCounts, type SplendorView, type TokenColor, type TokenCounts } from '@gamehall/game-core';

export const gemNames: Record<TokenColor, string> = {
  white: '钻石', blue: '蓝宝石', green: '祖母绿', red: '红宝石', black: '缟玛瑙', gold: '黄金',
};

export const emptyTokens = (): TokenCounts => ({ white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 0 });
export const total = (tokens: TokenCounts) => tokenColors.reduce((sum, color) => sum + tokens[color], 0);
export const describeCost = (cost: GemCounts) => gemColors.filter(color => cost[color]).map(color => gemNames[color] + cost[color]).join('、');

// Only a matching supply and player delta in an authoritative snapshot can launch a chip.
export function useGemTransfers(table: RefObject<HTMLDivElement | null>, state: SplendorView) {
  const previous = useRef(state);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = state;
    const board = table.current;
    if (!board?.animate || from === state || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const actor = from.turn;
    const before = from.players.find(player => player.seat === actor);
    const after = state.players.find(player => player.seat === actor);
    const destination = board.querySelector<HTMLElement>(`[data-seat="${actor}"]`);
    if (!before || !after || !destination) return;
    const seat = destination.getBoundingClientRect();
    const root = board.getBoundingClientRect();
    const pieces: HTMLElement[] = [];
    for (const color of tokenColors) {
      const taken = from.supply[color] - state.supply[color];
      if (taken <= 0 || taken > 3 || after.tokens[color] - before.tokens[color] !== taken) continue;
      const pile = board.querySelector<HTMLElement>(`[data-gem="${color}"] .gem-pile`);
      if (!pile) continue;
      const chip = pile.getBoundingClientRect();
      for (let i = 0; i < taken; i++) {
        const piece = document.createElement('i');
        piece.className = 'gem-flight gem-' + color;
        piece.setAttribute('aria-hidden', 'true');
        piece.append(pile.firstElementChild!.cloneNode(true));
        Object.assign(piece.style, { left: chip.left - root.left + 'px', top: chip.top - root.top + 'px', width: chip.width + 'px' });
        board.append(piece);
        pieces.push(piece);
        const dx = seat.left + (seat.width - chip.width) / 2 - chip.left;
        const dy = seat.top + (seat.height - chip.height) / 2 - chip.top;
        const flight = piece.animate([
          { transform: 'none', opacity: 1 },
          { transform: `translate(${dx * .46}px, ${dy * .55 - 12}px) scale(.88)`, offset: .5 },
          { transform: `translate(${dx}px, ${dy}px) scale(.25)`, opacity: 0 },
        ], { duration: 370, easing: 'cubic-bezier(.32,.09,.24,.95)', delay: (pieces.length - 1) * 48, fill: 'both' });
        flight.onfinish = () => piece.remove();
      }
    }
    if (!pieces.length) return;
    const stop = () => { for (const piece of pieces) piece.remove(); };
    window.addEventListener('resize', stop, { once: true });
    return () => { window.removeEventListener('resize', stop); stop(); };
  }, [table, state]);
}
