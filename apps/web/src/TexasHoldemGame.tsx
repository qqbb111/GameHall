import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { pokerSeatDistance, texasHoldemBlinds, type PokerCard, type TexasHoldemView } from '@gamehall/game-core';
import type { GameActionCommand, RoomMemberView } from '@gamehall/protocol';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import { useMediaQuery } from './useMediaQuery';
import { useGameLayoutAttribute } from './useMobileGameViewport';
import { pokerDesktopQuery, pokerPortraitQuery, pokerShortLandscapeQuery, type ChipTransfer, type TablePresentation } from './poker-presentation';
import { adjustWager, wagerAction, wagerLimits } from './poker-wager';
import { createPortal } from 'react-dom';
import { PokerChipButton, type ChipPoint } from './PokerChipButton';
import { pokerBotName } from './poker-labels';
import { chipKeyframes, chipPath } from './poker-chip-path';
import { movePokerDealer } from './poker-dealer-motion';
import { pokerChipPiles, pokerChipValues as chipValues, pokerPotLabel, tablePayouts, type PokerChipPile } from './poker-chip-presentation';
import { pokerShowdownSummary } from './poker-showdown-summary';
import { PokerSeatBalance } from './PokerSeatBalance';
import { PokerDealerEngraving } from './PokerDealerEngraving';

type ActionHandler = (action: GameActionCommand['action']) => Promise<unknown>;

const pokerRankLabels: Record<number, string> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J' };
const pokerSuitSymbols: Record<PokerCard['suit'], string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const compactSuitPaths: Record<PokerCard['suit'], string> = {
  S: 'M50 77C44 89 26 99 26 109C26 120 43 123 48 112C47 119 44 123 40 126H60C56 123 53 119 52 112C57 123 74 120 74 109C74 99 56 89 50 77Z',
  H: 'M50 125C43 113 25 101 25 90C25 76 44 75 50 89C56 75 75 76 75 90C75 101 57 113 50 125Z',
  D: 'M50 76C56 85 64 94 72 101C64 108 56 117 50 126C44 117 36 108 28 101C36 94 44 85 50 76Z',
  C: 'M50 78C61 78 66 88 59 96C69 93 76 99 76 107C76 119 60 122 52 112C53 118 56 123 60 126H40C44 123 47 118 48 112C40 122 24 119 24 107C24 99 31 93 41 96C34 88 39 78 50 78Z',
};
const cardImages = import.meta.glob<string>('./assets/holdem/cards/*.webp', { eager: true, import: 'default', query: '?url' });
const cardBack = cardImages['./assets/holdem/cards/BACK.webp'];
type PokerPlayerView = TexasHoldemView['players'][number];
const numberFormat = new Intl.NumberFormat('zh-CN');

function revealPayoutButton(rail: HTMLDivElement, button: HTMLButtonElement) {
  const viewport = rail.getBoundingClientRect();
  const item = button.getBoundingClientRect();
  if (item.left < viewport.left) rail.scrollLeft += Math.floor(item.left - viewport.left);
  else if (item.right > viewport.right) rail.scrollLeft += Math.ceil(item.right - viewport.right);
}

function pokerCardLabel(card: PokerCard): string {
  return `${pokerRankLabels[card.rank] ?? card.rank}${pokerSuitSymbols[card.suit]}`;
}

function PokerCardView({ card, compact = false, hidden = false, placeholder = false, highlighted = false, dimmed = false, dealing = false, evidence }: {
  card: PokerCard | null; compact?: boolean; hidden?: boolean; placeholder?: boolean; highlighted?: boolean; dimmed?: boolean; dealing?: boolean;
  evidence?: 'win' | 'compare' | undefined;
}) {
  if (placeholder) return <span className="poker-card is-placeholder" aria-hidden="true" />;
  if (hidden || !card) return <img className={`poker-card is-hidden ${dealing ? 'is-dealing' : ''}`} src={cardBack} alt="盖牌" draggable={false} />;
  const rank = pokerRankLabels[card.rank] ?? card.rank;
  const source = cardImages[`./assets/holdem/cards/${rank}${card.suit}.webp`];
  const label = `${pokerCardLabel(card)}${evidence === 'win' ? '，胜方关键牌' : evidence === 'compare' ? '，对照牌' : highlighted ? '，最佳五张牌' : ''}`;
  return <span className={`poker-card ${highlighted ? 'is-highlighted' : dimmed ? 'is-dimmed' : ''} ${dealing ? 'is-dealing' : ''}`} data-poker-evidence={evidence}>
    {compact ? <span className="poker-compact-face" role="img" aria-label={label} data-red={card.suit === 'H' || card.suit === 'D' || undefined}>
      <svg viewBox="0 0 100 140" aria-hidden="true" focusable="false">
        <text x="50" y="62" textAnchor="middle">{rank}</text>
        <path d={compactSuitPaths[card.suit]} />
      </svg>
    </span> : <img src={source} alt={label} draggable={false} />}
    {dealing && <img className="poker-dealing-back" src={cardBack} alt="" draggable={false} />}
  </span>;
}

function ChipPiles({ amount, piles, landing, fixed = false, onRemove }: {
  amount: number; piles?: PokerChipPile[] | undefined; landing?: PokerChipPile[] | undefined; fixed?: boolean;
  onRemove?: ((value: number, rect: DOMRect) => void) | undefined;
}) {
  const stacks = piles ?? pokerChipPiles(amount);
  const groups = fixed ? chipValues.map((value) => ({ value, count: stacks.find((pile) => pile.value === value)?.count ?? 0 })) : stacks;
  return <span className="poker-chip-piles" data-fixed-piles={fixed || undefined} aria-hidden={onRemove ? undefined : true}>
    {groups.map(({ value, count }) => {
      const destination = landing?.find((stack) => stack.value === value)?.count ?? 0;
      const layers = Math.min(3, count);
      const incoming = landing ? Math.min(3, destination) : layers;
      const stack = <span className={`poker-chip-stack chip-${value}`} key={value} data-chip-slot={value} data-chip-value={count ? value : undefined} data-chip-count={count || undefined}>
        {Array.from({ length: Math.max(layers, incoming) }, (_, depth) => (
          <span className="poker-chip-sprite" key={depth} data-chip-land={depth >= layers || undefined} data-chip-leave={depth >= incoming || undefined}
            style={{ '--chip-depth': depth } as CSSProperties}>
            {(depth === layers - 1 || depth === incoming - 1) && <b>{value}</b>}
          </span>
        ))}
        {count > 3 && <span className="poker-chip-multiplier" data-chip-leave={landing && count !== destination || undefined}>×{count}</span>}
        {destination > 3 && count !== destination && <span className="poker-chip-multiplier" data-chip-land="true">×{destination}</span>}
      </span>;
      return onRemove
        ? <button key={value} className="poker-remove-wager" type="button" aria-label={`收回 ${value} 筹码`}
          onClick={(event) => onRemove(value, event.currentTarget.getBoundingClientRect())}>{stack}</button>
        : stack;
    })}
  </span>;
}

function PokerChipStack({ amount, fixed, piles, landing }: { amount: number; fixed?: boolean; piles?: PokerChipPile[] | undefined; landing?: PokerChipPile[] | undefined }) {
  return <div className="poker-pot-stack" data-pot-amount={amount} role={amount ? 'img' : undefined} aria-label={amount ? `已收底池筹码 ${amount}` : undefined}>
    <ChipPiles amount={amount} fixed={Boolean(fixed)} piles={piles} landing={landing} />
  </div>;
}

type PokerSeatLabel = Pick<RoomMemberView, 'seat' | 'nickname' | 'online'>;

function pokerSeatName(seat: number, mySeat: number, members: readonly PokerSeatLabel[]): string {
  if (seat === mySeat) return '你';
  return members.find((member) => member.seat === seat)?.nickname ?? `玩家 ${seat + 1}`;
}

type PokerPresentationStage = 'stable' | 'dealing' | 'runout' | 'showdown' | 'payout';
const pokerPhaseLabels: Record<TexasHoldemView['phase'], string> = {
  preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', 'hand-complete': '本手结算', finished: '整局结束',
};

function chipTransfers(previous: TexasHoldemView, current: TexasHoldemView): ChipTransfer[] {
  return current.players.flatMap((player) => {
    const before = previous.players.find(({ seat }) => seat === player.seat);
    if (!before) return [];
    const toPot = previous.phase !== current.phase;
    const amount = toPot
      ? before.streetCommitted + player.totalCommitted - before.totalCommitted
      : player.streetCommitted - before.streetCommitted;
    return amount > 0 ? [{ seat: player.seat, amount, toPot }] : [];
  });
}

type WagerOrigin = { point: DOMRect; revision: number; seat: number; layout: string };

function PokerChipMotion({ transfers, wagerOrigin }: { transfers: ChipTransfer[]; wagerOrigin?: WagerOrigin | undefined }) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = layer.current;
    const table = element?.parentElement;
    if (!element || !table) return;
    const bounds = element.getBoundingClientRect();
    const center = (target: Element) => {
      const rect = target.getBoundingClientRect();
      return { x: rect.left + rect.width / 2 - bounds.left, y: rect.top + rect.height / 2 - bounds.top };
    };
    const animations = transfers.flatMap(({ seat, toPot, payout }, index) => {
      const piece = element.children[index];
      const origin = table.querySelector(`[data-chip-origin="${seat}"]`);
      const bet = table.querySelector(`[data-chip-bet="${seat}"]`);
      const pot = table.querySelector('[data-chip-pot]');
      const from = payout ? pot : toPot ? bet : origin;
      const to = payout ? origin : toPot ? pot : bet;
      if (!from || !to || typeof piece?.animate !== 'function') return [];
      const point = !payout && !toPot && wagerOrigin?.seat === seat ? wagerOrigin.point : undefined;
      const start = point ? { x: point.left + point.width / 2 - bounds.left, y: point.top + point.height / 2 - bounds.top } : center(from);
      const end = center(to);
      return [piece.animate([
        { transform: `translate(${start.x}px, ${start.y}px) scale(.72)`, opacity: 0 },
        { opacity: 1, offset: .16 },
        { opacity: 1, offset: .78 },
        { transform: `translate(${end.x}px, ${end.y}px)`, opacity: 0 },
      ], { duration: 300, easing: 'cubic-bezier(.2,.72,.27,1)' })];
    });
    return () => animations.forEach(animation => animation.cancel());
  }, [transfers, wagerOrigin]);
  return <div className="poker-chip-motion" ref={layer} aria-hidden="true">
    {transfers.map(({ seat, amount }) => <span key={seat}><ChipPiles amount={amount} /></span>)}
  </div>;
}

function TableChipMotion({ transfers, wagerOrigin, landingPiles, desktop }: {
  transfers: ChipTransfer[]; wagerOrigin?: WagerOrigin | undefined; landingPiles?: PokerChipPile[] | undefined; desktop: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const pieces = useMemo(() => transfers.flatMap((transfer) => {
    const duration = transfer.toPot || transfer.refund ? 520 : 420;
    const packets = transfer.packets ?? pokerChipPiles(transfer.amount).map((pile, index) => ({ ...pile, delay: index * 30, arrival: duration }));
    return packets.map((packet, index) => ({ ...transfer, ...packet, index }));
  }), [transfers]);

  useLayoutEffect(() => {
    const element = layer.current;
    const table = element?.parentElement;
    if (!element || !table) return;
    const bounds = element.getBoundingClientRect();
    const local = (rect: DOMRect): ChipPoint => ({ x: rect.left + rect.width / 2 - bounds.left, y: rect.top + rect.height / 2 - bounds.top });
    const board = table.querySelector('.poker-community')?.getBoundingClientRect();
    const cards = board && { left: board.left - bounds.left, top: board.top - bounds.top, right: board.right - bounds.left, bottom: board.bottom - bounds.top };
    const animations = pieces.flatMap(({ seat, value, toPot, payout, refund, delay, arrival, index, sourceAmount }, layerIndex) => {
      const node = element.children[layerIndex];
      const bet = table.querySelector(`[data-chip-bet="${seat}"]`);
      const seatOrigin = table.querySelector(`[data-chip-origin="${seat}"]`);
      const pot = table.querySelector('[data-chip-pot]');
      const potSlot = pot?.querySelector(`[data-chip-slot="${value}"]`) ?? pot;
      const landing = landingPiles?.findLast((pile) => pile.value >= value) ?? landingPiles?.[0];
      const potLanding = landing ? pot?.querySelector(`[data-chip-slot="${landing.value}"]`) : potSlot;
      const sourcePiles = sourceAmount === undefined ? [] : pokerChipPiles(sourceAmount);
      const sourceValue = sourcePiles.findLast((pile) => pile.value >= value)?.value ?? sourcePiles[0]?.value ?? value;
      const wagerSource = bet?.querySelector(`[data-chip-slot="${sourceValue}"]`) ?? bet;
      const wagerTarget = bet?.querySelector(`[data-chip-slot="${value}"]`) ?? bet;
      const from = payout || refund === 'pot' ? potSlot : toPot || refund === 'wager' ? wagerSource : seatOrigin;
      const to = payout || refund ? seatOrigin : toPot ? potLanding : wagerTarget;
      if (!from || !to || !node?.animate) return [];
      const pending = !payout && !toPot && !refund && wagerOrigin?.seat === seat ? wagerOrigin.point : undefined;
      const start = local(pending ?? from.getBoundingClientRect());
      const end = local(to.getBoundingClientRect());
      const route = chipPath(start, end, cards, desktop ? 17 : 11);
      const glide = chipKeyframes(route, pending ? .9 : .8);
      const frames = payout && desktop ? [
        { offset: 0, opacity: 1, transform: `translate(${start.x}px,${start.y}px) translate(-50%,-50%) scale(.75)` },
        { offset: .48, opacity: 1, transform: `translate(${(start.x + end.x) / 2 + index * 3}px,${Math.max(10, (start.y + end.y) / 2 - 54)}px) translate(-50%,-50%) scale(1.1) rotate(${(index % 5 - 2) * 9}deg)` },
        { offset: 1, opacity: 0, transform: `translate(${end.x}px,${end.y}px) translate(-50%,-50%) scale(.71)` },
      ] : payout ? glide.map((frame) => frame.offset === 1 ? { ...frame, opacity: 0 } : frame) : glide;
      return [node.animate(frames, {
        duration: arrival - delay, delay, easing: 'cubic-bezier(.24,.65,.36,1)',
        fill: payout ? 'none' : 'forwards',
      })];
    });
    const cancel = () => animations.forEach((animation) => animation.cancel());
    window.addEventListener('resize', cancel);
    return () => {
      window.removeEventListener('resize', cancel);
      cancel();
    };
  }, [desktop, landingPiles, pieces, wagerOrigin]);

  return <div className="poker-table-chip-motion" ref={layer} aria-hidden="true">
    {pieces.map(({ value, count, seat, payout, refund }, index) => <span key={index} data-flight-seat={seat}
      data-flight-amount={value * count} data-flight-kind={payout ? 'payout' : refund ? 'refund' : 'bet'}>
      <ChipPiles amount={value * count} piles={[{ value, count }]} />
    </span>)}
  </div>;
}

function pokerStreetForCount(count: number): 'flop' | 'turn' | 'river' | null {
  if (count >= 5) return 'river';
  if (count >= 4) return 'turn';
  if (count >= 3) return 'flop';
  return null;
}

function pokerStreetLabel(street: 'flop' | 'turn' | 'river' | null): string {
  if (street === 'flop') return '翻牌';
  if (street === 'turn') return '转牌';
  if (street === 'river') return '河牌';
  return '发牌';
}

type DraggedChip = { amount: number; point: ChipPoint };
type FlyingChip = DraggedChip & { target: ChipPoint; id: number };
type SliderToss = FlyingChip & { size: number };
type PendingSliderToss = { start: number; next: number; bank: ChipPoint; pile: ChipPoint; size: number; timer: number };
type WagerMotion = {
  scope: string; reducedMotion: boolean; sliderEnabled: boolean;
  drag: DraggedChip | null; flight: FlyingChip | null; sliderTosses: SliderToss[];
};

function SliderWagerToss({ toss, table, onLanded }: {
  toss: SliderToss; table: RefObject<HTMLDivElement | null>; onLanded: (id: number) => void;
}) {
  const layer = useRef<HTMLSpanElement>(null);
  const piles = useMemo(() => pokerChipPiles(toss.amount), [toss.amount]);
  useLayoutEffect(() => {
    const nodes = layer.current?.children;
    if (!nodes) return;
    const step = toss.size * .76;
    const groupWidth = toss.size + (piles.length - 1) * step;
    const clearance = Math.max(groupWidth * .5, toss.size * .6) + 8;
    const cards = table.current?.querySelector('.poker-community')?.getBoundingClientRect();
    const path = chipPath(toss.point, toss.target, cards, clearance);
    const animations = Array.from(nodes).flatMap((node, index) => {
      const shift = (index - (piles.length - 1) / 2) * step;
      const delay = index * 30;
      return typeof node.animate === 'function' ? [node.animate(chipKeyframes(path, 1, shift, shift), {
        duration: 340 - delay, delay, easing: 'cubic-bezier(.24,.62,.32,1)', fill: 'both',
      })] : [];
    });
    const last = animations.at(-1);
    if (last) last.onfinish = () => onLanded(toss.id);
    else {
      const timer = window.setTimeout(() => onLanded(toss.id), 340);
      return () => window.clearTimeout(timer);
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [onLanded, piles, table, toss]);

  return <span className="poker-slider-toss" ref={layer} style={{ '--chip-unit': `${toss.size}px` } as CSSProperties}>
    {piles.map(pile => <span className="poker-slider-toss-pile" key={pile.value}
      data-pile-value={pile.value} data-pile-count={pile.count}>
      <ChipPiles amount={pile.value * pile.count} piles={[pile]} />
    </span>)}
  </span>;
}

function WagerChipMotion({ drag, flight, sliderTosses, table, onLanded, onSliderLanded }: {
  drag: DraggedChip | null; flight: FlyingChip | null; sliderTosses: SliderToss[]; table: RefObject<HTMLDivElement | null>;
  onLanded: (id: number) => void; onSliderLanded: (id: number) => void;
}) {
  if (!drag && !flight && sliderTosses.length === 0) return null;
  return createPortal(<div className="poker-wager-motion" aria-hidden="true">
    {drag && <span className="poker-wager-ghost" style={{ left: drag.point.x, top: drag.point.y }}><ChipPiles amount={drag.amount} /></span>}
    {flight && <span className="poker-wager-flight" key={flight.id} style={{
      left: flight.point.x, top: flight.point.y,
      '--flight-x': `${flight.target.x - flight.point.x}px`, '--flight-y': `${flight.target.y - flight.point.y}px`,
    } as CSSProperties} onAnimationEnd={() => onLanded(flight.id)}><ChipPiles amount={flight.amount} /></span>}
    {sliderTosses.map(toss => <SliderWagerToss key={toss.id} toss={toss} table={table} onLanded={onSliderLanded} />)}
  </div>, document.body);
}

function PokerActions({ player, pot, scope, canAct, desktop, fullControls, table, stageLabel, onAction, onWager, settlementActions, introTools, spectatorSummary }: {
  player: PokerPlayerView | undefined; pot: number; scope: string; canAct: boolean; desktop: boolean; fullControls: boolean; stageLabel: string;
  table: RefObject<HTMLDivElement | null>;
  onAction: ActionHandler; onWager: (action: GameActionCommand['action'], point: DOMRect | undefined) => void;
  settlementActions?: ReactNode;
  introTools?: ReactNode;
  spectatorSummary?: ReactNode;
}) {
  const id = useId();
  const touchEditor = !desktop && fullControls;
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [draft, setDraft] = useState<{ scope: string; text: string } | null>(null);
  const pending = useRef<HTMLSpanElement>(null);
  const bankRow = useRef<HTMLDivElement>(null);
  const actionsPanel = useRef<HTMLDivElement>(null);
  const wagerInput = useRef<HTMLInputElement>(null);
  const flightId = useRef(0);
  const pendingSliderToss = useRef<PendingSliderToss | null>(null);
  const actions = player?.availableActions ?? [];
  const canCall = actions.includes('call');
  const limits = wagerLimits(player, canAct);
  const { min, max, committed, canWager, allowAllIn, kind } = limits;
  const sliderEnabled = fullControls && canWager && !reducedMotion;
  const [motion, setMotion] = useState<WagerMotion>(() => ({
    scope, reducedMotion, sliderEnabled, drag: null, flight: null, sliderTosses: [],
  }));
  if (motion.scope !== scope || motion.reducedMotion !== reducedMotion || motion.sliderEnabled !== sliderEnabled) {
    setMotion({ scope, reducedMotion, sliderEnabled, drag: null, flight: null, sliderTosses: [] });
  }
  const cancelPendingSliderToss = useCallback(() => {
    if (pendingSliderToss.current) window.clearTimeout(pendingSliderToss.current.timer);
    pendingSliderToss.current = null;
  }, []);
  useLayoutEffect(() => cancelPendingSliderToss, [scope, sliderEnabled, cancelPendingSliderToss]);
  const finishSliderToss = useCallback((id: number) => {
    setMotion(current => ({ ...current, sliderTosses: current.sliderTosses.filter(toss => toss.id !== id) }));
  }, [setMotion]);
  const label = kind === 'bet' ? '下注' : '加注';
  const startAmount = fullControls ? committed : min;
  const value = draft?.scope === scope ? draft.text : String(startAmount);
  const action = wagerAction(limits, value);
  const amount = action ? Number(value) : 0;
  const pendingAddition = (text: string) => /^\d+$/.test(text) ? Math.max(0, Math.min(max, Number(text)) - committed) : 0;
  const addition = fullControls ? pendingAddition(value) : action ? amount - committed : 0;
  const toCall = player?.toCall ?? 0;
  const editAmount = useRef(value);
  useLayoutEffect(() => { editAmount.current = value; }, [scope, value]);
  const choose = (target: number) => {
    cancelPendingSliderToss();
    setDraft({ scope, text: String(adjustWager(limits, target, 0)) });
  };
  const adjustDraft = (target: number) => {
    editAmount.current = String(Math.max(committed, Math.min(max, target)));
    setDraft({ scope, text: editAmount.current });
  };
  const pointAt = (rect: DOMRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  const scheduleSliderToss = (start: number, next: number) => {
    const bankElement = bankRow.current;
    const pileElement = pending.current;
    const chips = pileElement?.querySelector('.poker-chip-piles');
    if (!sliderEnabled || start === next || !bankElement || !pileElement || !chips) return;
    const bank = pointAt(bankElement.getBoundingClientRect());
    const pile = pointAt(pileElement.getBoundingClientRect());
    const size = Number.parseFloat(getComputedStyle(chips).getPropertyValue('--chip-unit')) || 22;
    const queued = pendingSliderToss.current;
    if (queued) {
      Object.assign(queued, { next, bank, pile, size });
      return;
    }
    // Keep the first input's deadline so a sustained drag animates while held.
    const timer = window.setTimeout(() => {
      const change = pendingSliderToss.current;
      pendingSliderToss.current = null;
      if (!change || change.start === change.next || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const rising = change.next > change.start;
      const toss = {
        id: ++flightId.current, amount: Math.abs(change.next - change.start),
        point: rising ? change.bank : change.pile, target: rising ? change.pile : change.bank, size: change.size,
      };
      setMotion(current => ({ ...current, sliderTosses: [...current.sliderTosses.slice(-3), toss] }));
    }, 125);
    pendingSliderToss.current = { start, next, bank, pile, size, timer };
  };
  const flyDraft = (delta: number, point: ChipPoint, bank: ChipPoint) => {
    if (reducedMotion || delta === 0) return;
    const rect = pending.current?.getBoundingClientRect();
    if (!rect) return;
    const pile = pointAt(rect);
    const pointIsBank = point.x === bank.x && point.y === bank.y;
    const flight = { id: ++flightId.current, amount: Math.abs(delta), point: delta < 0 && pointIsBank ? pile : point, target: delta > 0 ? pile : bank };
    setMotion(current => ({ ...current, flight }));
  };
  const adjust = (delta: number, point: ChipPoint, bank: ChipPoint) => {
    cancelPendingSliderToss();
    const base = /^\d+$/.test(editAmount.current) ? Number(editAmount.current) : startAmount;
    const next = adjustWager(fullControls ? { ...limits, min: committed } : limits, base, delta);
    editAmount.current = String(next);
    setDraft({ scope, text: editAmount.current });
    flyDraft(next - base, point, bank);
  };
  useEffect(() => {
    const panel = actionsPanel.current;
    const input = wagerInput.current;
    const viewport = window.visualViewport;
    if (!touchEditor || !panel || !input || !viewport) return;
    const update = () => {
      const covered = window.innerHeight - viewport.height;
      if (document.activeElement !== input || viewport.scale > 1.01 || covered < 80) {
        panel.removeAttribute('data-keyboard-open');
        panel.style.removeProperty('--poker-keyboard-lift');
        return;
      }
      panel.setAttribute('data-keyboard-open', '');
      const bottom = panel.offsetParent?.getBoundingClientRect().top ?? 0;
      const dockBottom = bottom + panel.offsetTop + panel.offsetHeight;
      const lift = Math.max(0, dockBottom - viewport.offsetTop - viewport.height + 4);
      panel.style.setProperty('--poker-keyboard-lift', `${lift}px`);
    };
    const blur = () => {
      // Preserve the touch target until the keyboard finishes closing.
      if (window.innerHeight - viewport.height < 80) update();
    };
    input.addEventListener('focus', update);
    input.addEventListener('blur', blur);
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      input.removeEventListener('focus', update);
      input.removeEventListener('blur', blur);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      panel.removeAttribute('data-keyboard-open');
      panel.style.removeProperty('--poker-keyboard-lift');
    };
  }, [touchEditor]);
  const pile = <span ref={pending} className="poker-wager-pile" data-pending-wager={addition}>
    <ChipPiles amount={addition} onRemove={fullControls && canWager ? (value, rect) => {
      const bank = bankRow.current?.querySelector<HTMLButtonElement>(`[aria-label="添加 ${value} 筹码"]`);
      if (!bank) return;
      adjust(-value, pointAt(rect), pointAt(bank.getBoundingClientRect()));
      const group = pokerChipPiles(addition).find((item) => item.value === value);
      if (group?.count === 1) bank.focus({ preventScroll: true });
    } : undefined} />
  </span>;
  const selection = <span className="poker-wager-selected" data-empty-wager={!canWager || addition === 0 || undefined}>
    {pile}<span>待投 <b>{numberFormat.format(addition)}</b></span>
  </span>;
  const actionSummary = settlementActions ? undefined : selection;

  return <div ref={actionsPanel} className="poker-actions" aria-label="德州扑克操作">
    <div className="poker-action-intro">
      <p className="poker-action-status" aria-live="polite">{canAct ? <>
        <span className="sr-only">{stageLabel}，</span>
        {canCall ? <>待跟注 <b>{numberFormat.format(toCall)}</b></> : '可过牌'}
      </> : stageLabel}</p>
      {fullControls && actionSummary}
      <div className="poker-action-tools">{introTools}</div>
    </div>
    <div className="poker-wager-inline" role="group" aria-label={spectatorSummary ? '观战状态' : `${label}目标`} data-spectator-summary={Boolean(spectatorSummary) || undefined}>
      <div ref={bankRow} className="poker-wager-chips" role="group" aria-label="面额筹码">
        {[...chipValues].reverse().map(chip => <PokerChipButton key={`${scope}:${chip}`} amount={chip} disabled={fullControls ? !canWager || committed === max : !kind || min === max}
          onAdjust={adjust} onDrag={(amount, point) => {
            if (!reducedMotion) setMotion(current => ({ ...current, drag: point ? { amount, point } : null }));
          }}><ChipPiles amount={chip * 3} /></PokerChipButton>)}
      </div>
      {fullControls ? <div className="poker-wager-slider">
        <button type="button" aria-label="减少 1 筹码" disabled={!canWager || addition <= 0} onClick={() => {
          cancelPendingSliderToss();
          adjustDraft(committed + addition - 1);
        }}>−</button>
        <input type="range" aria-label="本次待投筹码" disabled={!canWager} min={0} max={max - committed} value={addition}
          onChange={(event) => {
            const previous = pendingAddition(editAmount.current);
            const next = event.currentTarget.valueAsNumber;
            adjustDraft(committed + next);
            scheduleSliderToss(previous, next);
          }} />
        <button type="button" aria-label="添加 1 枚筹码到待投" disabled={!canWager || addition >= max - committed} onClick={() => {
          cancelPendingSliderToss();
          adjustDraft(committed + addition + 1);
        }}>+</button>
      </div> : actionSummary}
      <label className="poker-wager-target" htmlFor={`${id}-amount`}>
        {kind === 'bet' ? '下注' : '加注至'}
        <input ref={wagerInput} id={`${id}-amount`} className="ui-input" type="text" inputMode="numeric" enterKeyHint={touchEditor ? 'done' : undefined}
          onKeyDown={(event) => {
            if (touchEditor && event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
          disabled={!canWager} value={canWager ? value : ''} aria-invalid={canWager && value !== String(committed) && !action}
          title={canWager ? `可选 ${min} 至 ${max}` : undefined} onChange={event => {
            cancelPendingSliderToss();
            setDraft({ scope, text: event.target.value });
          }} />
      </label>
      <div className="poker-wager-inline-presets">
        <button type="button" className="ui-button is-quiet" disabled={!kind} onClick={() => choose(committed + toCall + Math.floor((pot + toCall) / 2))}>半池</button>
        <button type="button" className="ui-button is-quiet" disabled={!kind} onClick={() => choose(committed + toCall + pot + toCall)}>满池</button>
        <button type="button" className="ui-button is-quiet" disabled={!allowAllIn} onClick={() => choose(max)}>全下</button>
      </div>
      {spectatorSummary && <div className="poker-spectator-summary">{spectatorSummary}</div>}
    </div>
    {settlementActions ? <div className="poker-decisions poker-settlement-actions" role="group"
      aria-label={spectatorSummary ? '观战操作' : '结算操作'} data-spectator-actions={Boolean(spectatorSummary) || undefined}>
      {settlementActions}
    </div> : <div className="poker-decisions" role="group" aria-label="下注操作">
      <button type="button" className="ui-button" disabled={!canAct || !actions.includes('fold')} onClick={() => void onAction({ type: 'fold' })}>弃牌</button>
      <button type="button" className="ui-button" disabled={!canAct || (!canCall && !actions.includes('check'))}
        onClick={() => void onAction({ type: canCall ? 'call' : 'check' })}>{canCall ? <>跟注 <b>{numberFormat.format(toCall)}</b></> : '过牌'}</button>
      <button type="button" className="ui-button is-primary" disabled={!action}
        onClick={() => {
          if (!action) return;
          cancelPendingSliderToss();
          setMotion(current => ({ ...current, sliderTosses: [] }));
          onWager(action, pending.current?.getBoundingClientRect());
        }}>
        {action ? <>{action.type === 'allIn' ? '确认全下' : kind === 'bet' ? '下注' : '加注至'} <b>{numberFormat.format(amount)}</b></> : label}
      </button>
    </div>}
    {!reducedMotion && <WagerChipMotion drag={motion.drag} flight={motion.flight} sliderTosses={motion.sliderTosses} table={table}
      onSliderLanded={finishSliderToss}
      onLanded={id => setMotion(current => current.flight?.id === id ? { ...current, flight: null } : current)} />}
  </div>;
}

export function TexasHoldemGame({ state, snapshotVersion = 0, mySeat, active, members: humans = [], botSeats = [], onAction, onPresentationLockChange, availability, actionPending, actionStatus, resultStatus, resultControls, spectatorSummary, spectatorControls, sequencePresentation, title, handTools }: {
  state: TexasHoldemView; snapshotVersion?: number; mySeat: number; active: boolean; members?: RoomMemberView[];
  botSeats?: readonly { seat: PokerSeatLabel['seat'] }[] | undefined;
  onAction: ActionHandler; onPresentationLockChange?: (locked: boolean) => void; availability?: OnlineGameAvailability;
  actionPending?: boolean; actionStatus?: string | undefined; resultStatus?: ReactNode; resultControls?: ReactNode;
  spectatorSummary?: ReactNode; spectatorControls?: ReactNode;
  sequencePresentation?: TablePresentation | undefined;
  title?: ReactNode; handTools?: ReactNode;
}) {
  const members = [...humans, ...botSeats.map(({ seat }) => ({ seat, nickname: pokerBotName(seat), online: true }))];
  const settlementId = useId();
  const table = useRef<HTMLDivElement>(null);
  const [wagerOrigin, setWagerOrigin] = useState<WagerOrigin>();
  const payoutRail = useRef<HTMLDivElement>(null);
  const [selectedPayout, setSelectedPayout] = useState<{ hand: number; index: number }>();
  const desktop = useMediaQuery(pokerDesktopQuery);
  useGameLayoutAttribute(!desktop, 'data-poker-viewport');
  const portrait = useMediaQuery(pokerPortraitQuery);
  const shortLandscape = useMediaQuery(pokerShortLandscapeQuery);
  const layout = desktop ? 'desktop' : portrait ? 'portrait' : shortLandscape ? 'short-landscape' : 'landscape';
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const me = state.players.find((player) => player.seat === mySeat);
  const communityCount = state.communityCards.length;
  const communityCardIds = state.communityCards.map((card) => card.id).join(',');
  const settlementReason = state.lastHandResult?.reason;
  const [displayedCommunityCount, setDisplayedCommunityCount] = useState(state.communityCards.length);
  const [presentationStage, setPresentationStage] = useState<PokerPresentationStage>('stable');
  const [presentationStreet, setPresentationStreet] = useState(pokerStreetForCount(state.communityCards.length));
  const [animatedCommunityCardIds, setAnimatedCommunityCardIds] = useState<Set<number>>(() => new Set());
  const [burning, setBurning] = useState(false);
  const [showdownVisible, setShowdownVisible] = useState(state.phase === 'hand-complete' || state.phase === 'finished');
  const [payoutActive, setPayoutActive] = useState(false);
  const [chipMotion, setChipMotion] = useState<{ version: number; transfers: ChipTransfer[] } | null>(null);
  const chipBaseline = useRef({ version: snapshotVersion, state, availability });
  const previousSnapshotRef = useRef({ version: snapshotVersion, handNumber: state.handNumber, phase: state.phase, communityCount: state.communityCards.length, availability });
  const timersRef = useRef<number[]>([]);
  // The ref is only the transition baseline; it is updated by the presentation effect below.
  /* eslint-disable react-hooks/refs */
  const previousSnapshot = previousSnapshotRef.current;
  const isNewSnapshot = snapshotVersion !== previousSnapshot.version;
  const sameHandHasNewCards = state.handNumber === previousSnapshot.handNumber && state.communityCards.length > previousSnapshot.communityCount;
  const reachesSettlement = Boolean(settlementReason) && ['hand-complete', 'finished'].includes(state.phase) && !['hand-complete', 'finished'].includes(previousSnapshot.phase);
  const interruptsPresentation = Boolean(availability) || Boolean(previousSnapshot.availability)
    || (isNewSnapshot && snapshotVersion !== previousSnapshot.version + 1);
  const pendingSnapshotPresentation = isNewSnapshot && !interruptsPresentation && (sameHandHasNewCards || reachesSettlement);
  const hasSequence = sequencePresentation !== undefined;
  const presentationLocked = hasSequence ? Boolean(sequencePresentation.stage) : !reducedMotion && !interruptsPresentation && (presentationStage !== 'stable' || pendingSnapshotPresentation);
  /* eslint-enable react-hooks/refs */
  const canAct = Boolean(!presentationLocked && active && me?.seat === state.turn && me.availableActions.some((action) => action !== 'readyNextHand'));
  useLayoutEffect(() => {
    if (hasSequence) return;
    const previous = chipBaseline.current;
    chipBaseline.current = { version: snapshotVersion, state, availability };
    if (reducedMotion || availability || previous.availability) {
      setChipMotion(null);
      return;
    }
    if (snapshotVersion === previous.version) return;
    const sameHand = state.handNumber === previous.state.handNumber;
    const live = state.phase !== 'hand-complete' && state.phase !== 'finished';
    const consecutive = snapshotVersion === previous.version + 1;
    const collectForShowdown = state.lastHandResult?.reason === 'showdown' && previous.state.lastHandResult !== state.lastHandResult;
    const transfers = sameHand && consecutive && (live || collectForShowdown) ? chipTransfers(previous.state, state) : [];
    setChipMotion(transfers.length ? { version: snapshotVersion, transfers } : null);
  }, [availability, hasSequence, reducedMotion, snapshotVersion, state]);

  useLayoutEffect(() => {
    if (hasSequence) return;
    onPresentationLockChange?.(presentationLocked);
  }, [hasSequence, onPresentationLockChange, presentationLocked]);

  useEffect(() => {
    if (hasSequence) return;
    const clearTimers = () => {
      for (const timer of timersRef.current) window.clearTimeout(timer);
      timersRef.current = [];
    };
    const schedule = (delay: number, callback: () => void) => {
      const timer = window.setTimeout(callback, delay);
      timersRef.current.push(timer);
    };
    const previous = previousSnapshotRef.current;
    if (snapshotVersion === previous.version && availability === previous.availability && !reducedMotion) return clearTimers;
    previousSnapshotRef.current = { version: snapshotVersion, handNumber: state.handNumber, phase: state.phase, communityCount, availability };
    clearTimers();
    const addedFrom = previous.communityCount;
    const addedTo = communityCount;
    const addedCards = addedTo > addedFrom;
    const settled = state.phase === 'hand-complete' || state.phase === 'finished';
    const showdown = settlementReason === 'showdown' && settled;
    const runout = showdown && addedCards;
    const settlementArrived = settlementReason && settled && !['hand-complete', 'finished'].includes(previous.phase);
    if (reducedMotion || availability || previous.availability || snapshotVersion !== previous.version + 1
      || state.handNumber !== previous.handNumber || (!addedCards && !settlementArrived)) {
      setDisplayedCommunityCount(communityCount);
      setPresentationStreet(pokerStreetForCount(communityCount));
      setPresentationStage('stable');
      setShowdownVisible(settled);
      setPayoutActive(false);
      setBurning(false);
      setAnimatedCommunityCardIds(new Set());
      return clearTimers;
    }
    setShowdownVisible(!showdown);
    setPayoutActive(false);
    setDisplayedCommunityCount(Math.min(addedFrom, addedTo));
    setPresentationStage(addedCards ? (runout ? 'runout' : 'dealing') : showdown ? 'showdown' : 'payout');
    setAnimatedCommunityCardIds(new Set());
    const cardIds = communityCardIds.split(',').map(Number);
    let cursor = 0;
    let lastRevealAt = 0;
    for (let index = addedFrom; index < addedTo; index += 1) {
      const newStreet = index === 0 || index === 3 || index === 4;
      if (newStreet) {
        schedule(cursor, () => { setBurning(true); setPresentationStreet(pokerStreetForCount(index + 1)); });
        cursor += 100;
        schedule(cursor, () => setBurning(false));
      }
      const revealAt = cursor;
      lastRevealAt = revealAt;
      const cardId = cardIds[index]!;
      schedule(revealAt, () => {
        setDisplayedCommunityCount(index + 1);
        setAnimatedCommunityCardIds((ids) => new Set(ids).add(cardId));
      });
      schedule(revealAt + 230, () => {
        setAnimatedCommunityCardIds((ids) => {
          const next = new Set(ids);
          next.delete(cardId);
          return next;
        });
      });
      cursor += 260;
      if (runout && (index === 2 || index === 3)) cursor += 80;
    }
    const boardFinishAt = addedCards ? lastRevealAt + 240 : 0;
    if (showdown) {
      schedule(boardFinishAt, () => { setShowdownVisible(true); setPresentationStage('showdown'); });
      schedule(boardFinishAt + 200, () => { setPayoutActive(true); setPresentationStage('payout'); });
      schedule(boardFinishAt + 460, () => { setPayoutActive(false); setPresentationStage('stable'); });
    } else if (settlementArrived) {
      schedule(boardFinishAt, () => { setPayoutActive(true); setPresentationStage('payout'); });
      schedule(boardFinishAt + 260, () => { setPayoutActive(false); setPresentationStage('stable'); });
    } else {
      schedule(boardFinishAt, () => setPresentationStage('stable'));
    }
    return clearTimers;
  }, [availability, communityCardIds, communityCount, hasSequence, reducedMotion, settlementReason, snapshotVersion, state.handNumber, state.phase]);

  useEffect(() => () => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
  }, []);

  const settlement = state.lastHandResult;
  const revealShowdown = hasSequence ? state.phase === 'hand-complete' || state.phase === 'finished' : showdownVisible;
  const communityShown = hasSequence ? state.communityCards.length : displayedCommunityCount;
  const showingPayout = hasSequence ? sequencePresentation.stage === 'payout' : payoutActive;
  const detailed = hasSequence || desktop;
  const compactCards = !desktop;
  const details = sequencePresentation?.details;
  const groups = detailed && settlement ? tablePayouts(state) : [];
  const focused = details?.awaitingPayout ? details.focus
    : selectedPayout?.hand === state.handNumber ? selectedPayout.index : groups.length ? groups.length - 1 : undefined;
  const group = focused === undefined ? undefined : groups[focused];
  const handDescription = group && settlement ? pokerShowdownSummary(settlement, group.seat, group.potIndex) : undefined;
  const cardEvidence = detailed && revealShowdown ? handDescription?.evidence : undefined;
  const winningCardIds = new Set(!detailed && !presentationLocked && revealShowdown
    ? settlement?.hands.flatMap((hand) => hand.value.bestFive.map((card) => card.id)) : []);
  const readyCount = state.players.filter((player) => !player.eliminated && player.readyForNextHand).length;
  const liveCount = state.players.filter((player) => !player.eliminated).length;
  const showSettlement = Boolean(settlement && ['hand-complete', 'finished'].includes(state.phase) && !presentationLocked && revealShowdown);
  useLayoutEffect(() => {
    const rail = payoutRail.current;
    const selected = rail?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (rail && selected) revealPayoutButton(rail, selected);
  }, [desktop, focused, showSettlement, state.handNumber]);
  const inferredRunout = pendingSnapshotPresentation && state.lastHandResult?.reason === 'showdown' && sameHandHasNewCards;
  const runoutActive = presentationStage === 'runout' || inferredRunout;
  const concealShowdownOutcome = Boolean(settlement?.reason === 'showdown' && presentationLocked);
  const settled = state.phase === 'hand-complete' || state.phase === 'finished';
  const paid = settled && (!presentationLocked || (!hasSequence && payoutActive));
  const collected = details?.collected ?? (paid ? 0 : settled ? state.pot : state.pot - state.players.reduce((sum, player) => sum + player.streetCommitted, 0));
  const shownPot = detailed ? collected : state.pot;
  const stageLabel = spectatorSummary ? '观战中' : sequencePresentation?.label ?? (presentationLocked
    ? `${runoutActive ? 'ALL-IN · ' : ''}${presentationStage === 'payout' ? '筹码结算中' : presentationStage === 'showdown' ? '摊牌揭晓' : `${pokerStreetLabel(presentationStreet ?? pokerStreetForCount(Math.max(3, displayedCommunityCount + 1)))}发牌中`}`
    : actionStatus ?? (state.phase === 'hand-complete' ? onlineGameHeading(false, '', availability, actionPending, '本手结算')
      : onlineGameHeading(state.phase === 'finished', '整局结束', availability, actionPending, state.turn === mySeat ? '轮到你行动' : botSeats.some(({ seat }) => seat === state.turn) ? '电脑思考中' : '等待好友行动')));
  const outgoing = sequencePresentation?.stage === 'action' && sequencePresentation.transfers
    && wagerOrigin?.layout === layout && wagerOrigin.revision === snapshotVersion ? wagerOrigin : undefined;

  const opponents = state.players
    .filter((player) => player.seat !== mySeat)
    .sort((left, right) => pokerSeatDistance(mySeat, left.seat) - pokerSeatDistance(mySeat, right.seat));
  const positions = [
    [],
    ['north'],
    ['west', 'east'],
    ['west', 'north', 'east'],
    ['west', 'north-west', 'north-east', 'east'],
    ['west', 'north-west', 'north', 'north-east', 'east'],
    ['south-west', 'west', 'north-west', 'north-east', 'east', 'south-east'],
    ['south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'],
  ][opponents.length]!;
  const mobilePositions = [
    [],
    ['far-center'],
    ['left', 'right'],
    ['left', 'far-center', 'right'],
    ['near-left', 'far-left', 'far-right', 'near-right'],
    ['near-left', 'far-left', 'far-center', 'far-right', 'near-right'],
    ['near-left', 'left', 'far-left', 'far-right', 'right', 'near-right'],
    ['near-left', 'left', 'far-left', 'far-center', 'far-right', 'right', 'near-right'],
  ][opponents.length]!;
  const seats = opponents.map((player, index) => ({ player, position: positions[index]!, mobilePosition: mobilePositions[index]! }));
  if (me) seats.push({ player: me, position: 'south', mobilePosition: 'hero' });
  const clockwiseOrder = state.players.map(({ seat }) => seat).join(',');
  const previousDealer = details?.previousDealer;
  useLayoutEffect(() => {
    const node = table.current;
    if (!node || availability || reducedMotion || previousDealer === undefined) return;
    return movePokerDealer(node, previousDealer, state.dealerSeat, clockwiseOrder.split(',').map(Number));
  }, [availability, clockwiseOrder, layout, previousDealer, reducedMotion, state.dealerSeat, state.handNumber]);
  const canShowReadyControl = showSettlement && state.phase === 'hand-complete' && me !== undefined && !me.eliminated;
  const settlementActions = spectatorControls ?? (showSettlement || (settled && !presentationLocked && resultControls) ? <>
    {showSettlement && <button type="button" className="ui-button" aria-haspopup="dialog" popoverTarget={settlementId}>结算明细</button>}
    {canShowReadyControl && <button type="button" className="ui-button is-primary poker-next-hand-action"
      aria-label={me.readyForNextHand ? '已准备' : '准备下一手'}
      aria-description={`下一手确认 ${readyCount}/${liveCount}`}
      disabled={!active || !me.availableActions.includes('readyNextHand')} onClick={() => void onAction({ type: 'readyNextHand' })}>
      <span>{me.readyForNextHand ? '已准备' : '准备下一手'}</span>
      <small className="poker-next-hand-count"><b>{readyCount} / {liveCount}</b></small>
    </button>}
    {resultControls}
  </> : undefined);

  const { small, big, nextIncreaseHand } = texasHoldemBlinds(state);
  const remainingHands = nextIncreaseHand === null || state.phase === 'finished' ? null
    : nextIncreaseHand - state.handNumber - Number(state.phase === 'hand-complete');
  const nextBlinds = remainingHands === null ? null
    : nextIncreaseHand === state.handNumber + 1 ? '下手升盲' : `${remainingHands} 手后升盲`;
  return (
    <section className="texas-holdem-surface" aria-label="德州扑克牌桌" data-desktop-table={desktop || undefined} data-mobile-table={!desktop || undefined} data-presentation-stage={sequencePresentation?.stage}>
      <div className="poker-hand-meta">
        <span className="poker-street"><i aria-hidden="true" /><strong>{pokerPhaseLabels[state.phase]}</strong><span>第 <b>{state.handNumber}</b> 手</span></span>
        {title}
        <div className="poker-hand-tools">{handTools}<span className="poker-blinds">
          <span>盲注 <b>{small} / {big}</b></span>
          {nextBlinds && <small>{nextBlinds}</small>}
        </span></div>
      </div>
      {showSettlement && settlement && (
        <section id={settlementId} className="poker-settlement" popover="auto" role="dialog" aria-label={`第 ${settlement.handNumber} 手结算`}>
          <div className="poker-settlement-heading">
            <div><span>第 {settlement.handNumber} 手结算</span><h3>{settlement.reason === 'fold' ? `${pokerSeatName(settlement.winners[0]!, mySeat, members)} 收下底池` : `${settlement.winners.map((seat) => pokerSeatName(seat, mySeat, members)).join('、')} 摊牌获胜`}</h3></div>
            <button className="ui-button" type="button" popoverTarget={settlementId} popoverTargetAction="hide">关闭</button>
          </div>
          <p className="poker-payout-summary">{settlement.payouts.map((payout) => `${pokerSeatName(payout.seat, mySeat, members)} +${payout.amount}`).join(' · ')}</p>
          {settlement.reason === 'fold' ? <p className="poker-fold-result">其他玩家均已弃牌，未弃牌玩家直接获得底池；未摊牌的手牌继续保密。</p> : (
            <div className="poker-showdown-list">
              {settlement.hands.map((hand) => {
                const player = state.players.find((item) => item.seat === hand.seat);
                const winner = settlement.winners.includes(hand.seat);
                return <article className={winner ? 'is-winner' : ''} key={hand.seat}>
                  <div><strong>{pokerSeatName(hand.seat, mySeat, members)}</strong><span>{hand.value.label}</span><small>最佳五张 {hand.value.bestFive.map(pokerCardLabel).join(' · ')}</small></div>
                  <div className="poker-result-cards">{player?.holeCards?.map((card) => <PokerCardView key={card.id} card={card} compact={compactCards} highlighted={hand.value.bestFive.some((winning) => winning.id === card.id)} />)}</div>
                </article>;
              })}
            </div>
          )}
          <div className="poker-pot-results">{settlement.pots.map((pot, index) => <span key={`${pot.amount}-${index}`}><small>{index === 0 ? '主池' : `边池 ${index}`}</small><b>{pot.amount}</b><em>→ {pot.winners.map((seat) => pokerSeatName(seat, mySeat, members)).join('、')}</em></span>)}</div>
          {state.phase === 'hand-complete' && <div className="poker-next-hand">
            <span>下一手确认 <b>{readyCount}/{liveCount}</b></span>
            {state.players.filter((player) => !player.eliminated).map((player) => <small className={player.readyForNextHand ? 'is-ready' : ''} key={player.seat}>{pokerSeatName(player.seat, mySeat, members)} · {player.readyForNextHand ? '已准备' : '等待确认'}</small>)}
            {me?.readyForNextHand && <strong>已准备，等待其他玩家</strong>}
          </div>}
        </section>
      )}
      <div className="poker-table-layout" ref={table} data-opponents={opponents.length}>
        <div className="poker-felt" aria-hidden="true" />
        <div className="poker-board">
          <div className="poker-pot-tray" aria-label={paid ? '底池筹码已结算' : `当前底池 ${shownPot}`}>
            <div className="poker-pot-summary" data-settled-empty={settled && !presentationLocked && shownPot === 0 || undefined}>
              <span>{paid && !detailed ? '本手底池' : '底池'}</span><strong>{numberFormat.format(shownPot)}</strong>
              {!detailed && <small>{paid ? settlement ? '已派彩' : '对局中止' : <>已收 <b>{numberFormat.format(collected)}</b></>}</small>}
            </div>
            <div className="poker-pot-coins" data-chip-pot>{(detailed || collected > 0) && <PokerChipStack amount={collected}
              fixed={detailed} piles={details?.potPiles} landing={details?.landingPiles} />}</div>
          </div>
          <div className="poker-community" aria-label={`公共牌，共 ${communityShown} 张`}>
            <span className="poker-deck" aria-hidden="true" />
            {burning && <img className="poker-burn-card" src={cardBack} alt="" />}
            {state.communityCards.slice(0, communityShown).map((card) => <PokerCardView key={card.id} card={card} compact={compactCards} dealing={sequencePresentation?.dealingCard === card.id || animatedCommunityCardIds.has(card.id)}
              highlighted={winningCardIds.has(card.id)} evidence={cardEvidence?.get(card.id)} dimmed={Boolean(cardEvidence?.size && !cardEvidence.has(card.id))} />)}
            {Array.from({ length: 5 - communityShown }, (_, index) => <PokerCardView key={`empty-${index}`} card={null} placeholder />)}
          </div>
          {detailed && <section className="poker-board-result poker-showdown-result" aria-label="当前派彩牌组"
            aria-hidden={!revealShowdown || !group || undefined}>
            {revealShowdown && handDescription && <div className="poker-showdown-summary">
              {handDescription.context && <p className="poker-showdown-context">{handDescription.context}</p>}
              <p className="poker-showdown-line">
                <strong>{handDescription.primary}</strong>
                {handDescription.comparison && <span className="poker-showdown-contrast">
                  <span className="poker-showdown-connector">胜过</span><span>{handDescription.comparison}</span>
                </span>}
              </p>
            </div>}
            {showSettlement && group && settlement && groups.length > 1 && focused !== undefined && (desktop
              ? <div className="poker-payout-stepper" role="group" aria-label="切换派彩牌组">
                <button type="button" aria-label="上一组牌" disabled={focused === 0}
                  onClick={() => setSelectedPayout({ hand: state.handNumber, index: focused - 1 })}><ChevronLeft size={13} aria-hidden="true" /></button>
                <span className="poker-payout-position" aria-live="polite">
                  <span>{pokerPotLabel(group.potIndex, settlement.pots.length)}</span>
                  <b>{focused + 1}/{groups.length}</b>
                </span>
                <button type="button" aria-label="下一组牌" disabled={focused + 1 === groups.length}
                  onClick={() => setSelectedPayout({ hand: state.handNumber, index: focused + 1 })}><ChevronRight size={13} aria-hidden="true" /></button>
              </div>
              : <div className="poker-payout-groups" ref={payoutRail} role="group" aria-label="切换派彩牌组" onFocus={(event) => {
                if (event.target instanceof HTMLButtonElement) revealPayoutButton(event.currentTarget, event.target);
              }}>
                {groups.map((item, index) => <button key={index} type="button" aria-pressed={index === focused}
                  onClick={() => setSelectedPayout({ hand: state.handNumber, index })}>
                  {pokerPotLabel(item.potIndex, settlement.pots.length)} {index + 1}
                </button>)}
              </div>)}
          </section>}
        </div>

        {seats.map(({ player, position, mobilePosition }) => {
          const isMine = position === 'south';
          const isTurn = player.seat === state.turn;
          const member = members.find((item) => item.seat === player.seat);
          const name = pokerSeatName(player.seat, mySeat, members);
          const blind = player.seat === state.smallBlindSeat ? '小盲' : player.seat === state.bigBlindSeat ? '大盲' : undefined;
          const positionLabel = [
            player.seat === state.dealerSeat && '庄家',
            player.seat === state.smallBlindSeat && '小盲',
            player.seat === state.bigBlindSeat && '大盲',
          ].filter(Boolean).join(' · ');
          const hand = settlement?.hands.find((item) => item.seat === player.seat);
          const eliminated = player.eliminated && !(concealShowdownOutcome && hand);
          const reveal = isMine || !settled || (revealShowdown && Boolean(hand));
          const finalAward = settlement?.payouts.find(({ seat }) => seat === player.seat)?.amount ?? 0;
          const award = details?.paidAwards?.[player.seat] ?? 0;
          const stack = settled && !paid ? player.stack - finalAward + award : player.stack;
          const actionLabel = sequencePresentation?.seatActions?.[player.seat];
          const payout = showingPayout ? settlement?.payouts.find(item => item.seat === player.seat)?.amount : undefined;
          const mobileOpponent = !desktop && !isMine;
          const showEliminatedStamp = detailed && eliminated;
          const alreadyReady = showSettlement && !eliminated && player.readyForNextHand;
          const status = !desktop && showEliminatedStamp ? ''
            : alreadyReady ? '已准备'
            : payout && !detailed ? `+${payout}` : member?.online === false ? '已离线' : eliminated ? detailed ? '' : '已淘汰' : player.folded ? !detailed || mobileOpponent ? '已弃牌' : ''
            : actionLabel ?? (isTurn ? isMine ? desktop ? '' : '轮到你' : '思考中' : (detailed ? settled : showSettlement) && hand ? hand.value.label
              : player.allIn && (!settled || concealShowdownOutcome) ? '全下' : '');
          const statusText = mobileOpponent ? status.replace(/^(下注|加注|跟注)(?:至)?\s+\d[\d,]*$/, '$1') : status;
          const amount = settled ? 0 : player.streetCommitted;
          const dealt = sequencePresentation?.dealt ? sequencePresentation.dealt[player.seat] ?? 0 : undefined;
          const cardCount = dealt ?? player.holeCards?.length ?? player.holeCardCount;
          const dealing = sequencePresentation?.dealingSeat === player.seat;
          const cards = (
            <div className="poker-hole-cards" aria-label={isMine ? '你的手牌' : '对手手牌'}>
              {player.holeCards && reveal ? player.holeCards.slice(0, cardCount).map((card, index) =>
                <PokerCardView key={card.id} card={card} compact={compactCards} dealing={dealing && index === cardCount - 1}
                  highlighted={winningCardIds.has(card.id)} evidence={cardEvidence?.get(card.id)} dimmed={Boolean(cardEvidence?.size && !cardEvidence.has(card.id))} />)
                : Array.from({ length: cardCount }, (_, index) => <PokerCardView key={index} card={null} dealing={dealing && index === cardCount - 1} hidden />)}
              {detailed && !mobileOpponent && player.folded && !player.eliminated && <span className="poker-fold-label">弃牌</span>}
            </div>
          );
          const avatar = <div className="poker-avatar" aria-hidden="true" data-computer={botSeats.some((bot) => bot.seat === player.seat) || undefined}
            style={{ '--avatar-column': player.seat % 4, '--avatar-row': Math.floor(player.seat / 4) } as CSSProperties}>
            <span>{Array.from(member?.nickname ?? name)[0]}</span>
          </div>;
          return (
            <article className={`poker-seat seat-${position} ${isTurn ? 'is-turn' : ''} ${player.folded ? 'is-folded' : ''} ${eliminated ? 'is-eliminated' : ''} ${showingPayout && settlement?.winners.includes(player.seat) ? 'is-payout-target' : ''}`}
              key={player.seat} aria-label={isMine ? '你的座位' : name} data-seat={player.seat} data-mobile-seat={mobilePosition} data-folding={details?.foldedSeat === player.seat || undefined}>
              {detailed && <span className="poker-dealer-anchor" data-dealer-anchor={player.seat}>
                {state.dealerSeat === player.seat && <span className={desktop ? 'poker-dealer-button' : 'poker-dealer-button poker-ivory-dealer'}
                  role="img" aria-label="庄家">{desktop ? '庄' : <PokerDealerEngraving />}</span>}
              </span>}
              {isMine ? <div className="poker-hero-holdings">{avatar}{cards}</div> : avatar}
              <div className="poker-seat-heading" data-chip-origin={desktop ? player.seat : undefined}>
                <div className="poker-seat-text"><strong title={name}>{name}</strong>
                  {detailed ? <PokerSeatBalance name={name} stack={stack} award={award} finalAward={finalAward} staged={Boolean(details?.awaitingPayout)}
                    handKey={state.handNumber} refund={details?.refunds?.[player.seat]} chipOrigin={!desktop ? player.seat : undefined} />
                    : <b data-chip-origin={!desktop ? player.seat : undefined} aria-label={`筹码 ${stack}`}>{numberFormat.format(stack)}</b>}
                </div>
                <div className="poker-seat-meta" title={[positionLabel, status].filter(Boolean).join(' · ')}>
                  {detailed ? blind && <span className="poker-blind" role="img" aria-label={blind}>{blind}</span> : <span>{positionLabel}</span>}
                  {status && <strong data-ready={alreadyReady || undefined} title={statusText !== status ? status : undefined}>{statusText}</strong>}
                </div>
                {showEliminatedStamp && <span className="poker-eliminated-stamp">已出局</span>}
              </div>
              <div className="poker-seat-foot">
                {!isMine && cards}
                <div className="poker-seat-bet" data-chip-bet={player.seat}>
                  {(detailed || amount > 0) && <><ChipPiles amount={amount} fixed={detailed} />
                    <b data-empty-bet={amount === 0 || undefined} aria-label={amount ? `本轮投入 ${amount}` : undefined}>{numberFormat.format(amount)}</b></>}
                </div>
              </div>
            </article>
          );
        })}
        {sequencePresentation?.transfers && !reducedMotion
          ? <TableChipMotion key={details?.chipMotionId ?? sequencePresentation.id} desktop={desktop}
            transfers={sequencePresentation.transfers} wagerOrigin={outgoing} landingPiles={details?.landingPiles} />
          : !hasSequence && chipMotion?.version === snapshotVersion && !availability && !reducedMotion && <PokerChipMotion key={snapshotVersion} transfers={chipMotion.transfers} />}
      </div>
      <PokerActions player={me} pot={state.pot} scope={`${layout}:${mySeat}:${state.handNumber}:${state.phase}:${snapshotVersion}`} canAct={canAct} desktop={desktop} fullControls={detailed} table={table} stageLabel={stageLabel}
        onAction={onAction} onWager={(action, point) => {
          setWagerOrigin(point ? { point, layout, seat: mySeat, revision: snapshotVersion + 1 } : undefined);
          void onAction(action);
        }} settlementActions={settlementActions} spectatorSummary={spectatorSummary}
        introTools={resultStatus ?? (settlementActions ? undefined : resultControls)} />
    </section>
  );
}
