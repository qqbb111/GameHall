import { ChevronDown, ClipboardList } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { pokerSeatDistance, TEXAS_HOLDEM_BIG_BLIND, TEXAS_HOLDEM_SMALL_BLIND, type PokerCard, type TexasHoldemView } from '@gamehall/game-core';
import type { GameActionCommand, RoomMemberView } from '@gamehall/protocol';
import { onlineGameHeading, type OnlineGameAvailability } from './online-game-heading';
import { useMediaQuery } from './useMediaQuery';
import type { ChipTransfer, TablePresentation } from './poker-presentation';
import { adjustWager, wagerAction, wagerLimits } from './poker-wager';
import { createPortal } from 'react-dom';
import { PokerChipButton, type ChipPoint } from './PokerChipButton';
import { pokerBotName } from './poker-labels';

type ActionHandler = (action: GameActionCommand['action']) => Promise<unknown>;

const pokerRankLabels: Record<number, string> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J' };
const pokerSuitSymbols: Record<PokerCard['suit'], string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const cardImages = import.meta.glob<string>('./assets/holdem/cards/*.webp', { eager: true, import: 'default', query: '?url' });
const cardBack = cardImages['./assets/holdem/cards/BACK.webp'];
const chipValues = [100, 25, 5, 1] as const;
type PokerPlayerView = TexasHoldemView['players'][number];
const numberFormat = new Intl.NumberFormat('zh-CN');

function pokerCardLabel(card: PokerCard): string {
  return `${pokerRankLabels[card.rank] ?? card.rank}${pokerSuitSymbols[card.suit]}`;
}

function PokerCardView({ card, hidden = false, placeholder = false, highlighted = false, dealing = false }: { card: PokerCard | null; hidden?: boolean; placeholder?: boolean; highlighted?: boolean; dealing?: boolean }) {
  if (placeholder) return <span className="poker-card is-placeholder" aria-hidden="true" />;
  if (hidden || !card) return <img className={`poker-card is-hidden ${dealing ? 'is-dealing' : ''}`} src={cardBack} alt="盖牌" draggable={false} />;
  const rank = pokerRankLabels[card.rank] ?? card.rank;
  const source = cardImages[`./assets/holdem/cards/${rank}${card.suit}.webp`];
  return <span className={`poker-card ${highlighted ? 'is-highlighted' : ''} ${dealing ? 'is-dealing' : ''}`}>
    <img src={source} alt={`${pokerCardLabel(card)}${highlighted ? '，最佳五张牌' : ''}`} draggable={false} />
    {dealing && <img className="poker-dealing-back" src={cardBack} alt="" draggable={false} />}
  </span>;
}

function ChipPiles({ amount }: { amount: number }) {
  let remainder = amount;
  const stacks: { value: (typeof chipValues)[number]; count: number }[] = [];
  for (const value of chipValues) {
    const count = Math.floor(remainder / value);
    remainder %= value;
    if (count) stacks.push({ value, count });
  }
  return <span className="poker-chip-piles" aria-hidden="true">{stacks.map(({ value, count }) => (
    <span className={`poker-chip-stack chip-${value}`} key={value} data-chip-value={value} data-chip-count={count}>
      {Array.from({ length: Math.min(3, count) }, (_, depth) => (
        <span className="poker-chip-sprite" key={depth} style={{ '--chip-depth': depth } as CSSProperties}>
          {depth === Math.min(3, count) - 1 && <b>{value}</b>}
        </span>
      ))}
      {count > 3 && <span className="poker-chip-multiplier">×{count}</span>}
    </span>
  ))}</span>;
}

function PokerChipStack({ amount }: { amount: number }) {
  return <div className="poker-pot-stack" data-pot-amount={amount} role="img" aria-label={`已收底池筹码 ${amount}`}>
    <ChipPiles amount={amount} />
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

type WagerOrigin = { point: DOMRect; revision: number; seat: number; expanded: boolean };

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

type DraggedChip = { amount: number; point: ChipPoint; scope: string };
type FlyingChip = DraggedChip & { target: ChipPoint; id: number };

function WagerChipMotion({ drag, flight, onLanded }: {
  drag?: DraggedChip | null; flight?: FlyingChip | null; onLanded: (id: number) => void;
}) {
  if (!drag && !flight) return null;
  return createPortal(<div className="poker-wager-motion" aria-hidden="true">
    {drag && <span className="poker-wager-ghost" style={{ left: drag.point.x, top: drag.point.y }}><ChipPiles amount={drag.amount} /></span>}
    {flight && <span className="poker-wager-flight" key={flight.id} style={{
      left: flight.point.x, top: flight.point.y,
      '--flight-x': `${flight.target.x - flight.point.x}px`, '--flight-y': `${flight.target.y - flight.point.y}px`,
    } as CSSProperties} onAnimationEnd={() => onLanded(flight.id)}><ChipPiles amount={flight.amount} /></span>}
  </div>, document.body);
}

function PokerActions({ player, pot, scope, canAct, stageLabel, onAction, onWager, outgoing, settlementTools }: {
  player: PokerPlayerView | undefined; pot: number; scope: string; canAct: boolean; stageLabel: string;
  onAction: ActionHandler; onWager: (action: GameActionCommand['action'], point: DOMRect | undefined, expanded: boolean) => void;
  outgoing?: WagerOrigin | undefined; settlementTools?: ReactNode;
}) {
  const id = useId();
  const compact = useMediaQuery('(width < 960px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [openScope, setOpenScope] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ scope: string; text: string } | null>(null);
  const [drag, setDrag] = useState<DraggedChip | null>(null);
  const [flight, setFlight] = useState<FlyingChip | null>(null);
  const pending = useRef<HTMLSpanElement>(null);
  const wagerToggle = useRef<HTMLButtonElement>(null);
  const flightId = useRef(0);
  const actions = player?.availableActions ?? [];
  const canCall = actions.includes('call');
  const limits = wagerLimits(player, canAct);
  const { min, max, committed, canWager, allowAllIn, kind } = limits;
  const label = kind === 'bet' ? '下注' : '加注';
  const value = draft?.scope === scope ? draft.text : String(min);
  const action = wagerAction(limits, value);
  const amount = action ? Number(value) : 0;
  const addition = action ? amount - committed : 0;
  const toCall = player?.toCall ?? 0;
  const editAmount = useRef(value);
  useLayoutEffect(() => { editAmount.current = value; }, [scope, value]);
  const choose = (target: number) => setDraft({ scope, text: String(adjustWager(limits, target, 0)) });
  const adjust = (delta: number, point: ChipPoint, bank: ChipPoint) => {
    const base = /^\d+$/.test(editAmount.current) ? Number(editAmount.current) : min;
    const next = adjustWager(limits, base, delta);
    editAmount.current = String(next);
    setDraft({ scope, text: editAmount.current });
    const rect = pending.current?.getBoundingClientRect();
    if (reducedMotion || next === base || !rect) return;
    const pile = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const pointIsBank = point.x === bank.x && point.y === bank.y;
    setFlight({ scope, id: ++flightId.current, amount: Math.abs(delta), point: delta < 0 && pointIsBank ? pile : point, target: delta > 0 ? pile : bank });
  };
  const editorOpen = !compact || canWager && openScope === scope || Boolean(outgoing?.expanded);
  const pile = <span ref={pending} className="poker-wager-pile" data-pending-wager={addition}><ChipPiles amount={addition} /></span>;

  return <div className="poker-actions" aria-label="德州扑克操作">
    <div className="poker-action-intro">
      <p className="poker-action-status" aria-live="polite">{canAct ? <>
        <span className="sr-only">{stageLabel}，</span>
        {canCall ? <>待跟注 <b>{numberFormat.format(toCall)}</b></> : '可过牌'}
      </> : stageLabel}</p>
      <div className="poker-action-tools">
        {settlementTools ?? <>
          {compact && <button ref={wagerToggle} type="button" className="poker-text-button poker-wager-trigger" disabled={!canWager}
            aria-expanded={editorOpen} aria-controls={editorOpen ? id : undefined} onClick={() => setOpenScope(editorOpen ? null : scope)}>
            {!editorOpen && pile} 筹码 {action ? <b>+{numberFormat.format(addition)}</b> : <b>—</b>}<ChevronDown size={14} aria-hidden="true" />
          </button>}
        </>}
      </div>
    </div>
    {editorOpen && <div id={id} className="poker-wager-inline" role="group" aria-label={`${label}目标`} onKeyDown={(event) => {
      if (!compact || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpenScope(null);
      wagerToggle.current?.focus({ preventScroll: true });
    }}>
      <div className="poker-wager-chips" role="group" aria-label="面额筹码">
        {[...chipValues].reverse().map(chip => <PokerChipButton key={`${scope}:${chip}`} amount={chip} disabled={!kind || min === max}
          onAdjust={adjust} onDrag={(amount, point) => {
            if (!reducedMotion) setDrag(point ? { scope, amount, point } : null);
          }}><ChipPiles amount={chip * 3} /></PokerChipButton>)}
      </div>
      <span className="poker-wager-selected">{pile}<span>待投 <b>{action ? numberFormat.format(addition) : '—'}</b></span></span>
      <label className="poker-wager-target" htmlFor={`${id}-amount`}>
        {kind === 'bet' ? '下注' : '加注至'}
        <input id={`${id}-amount`} className="ui-input" type="text" inputMode="numeric"
          disabled={!canWager} value={canWager ? value : '—'} aria-invalid={canWager && !action}
          title={canWager ? `可选 ${min} 至 ${max}` : undefined} onChange={event => setDraft({ scope, text: event.target.value })} />
      </label>
      <div className="poker-wager-inline-presets">
        <button type="button" className="ui-button is-quiet" disabled={!kind} onClick={() => choose(committed + toCall + Math.floor((pot + toCall) / 2))}>半池</button>
        <button type="button" className="ui-button is-quiet" disabled={!kind} onClick={() => choose(committed + toCall + pot + toCall)}>满池</button>
        <button type="button" className="ui-button is-quiet" disabled={!allowAllIn} onClick={() => choose(max)}>全下</button>
      </div>
    </div>}
    <div className="poker-decisions" role="group" aria-label="下注操作">
      <button type="button" className="ui-button" disabled={!canAct || !actions.includes('fold')} onClick={() => void onAction({ type: 'fold' })}>弃牌</button>
      <button type="button" className="ui-button" disabled={!canAct || (!canCall && !actions.includes('check'))}
        onClick={() => void onAction({ type: canCall ? 'call' : 'check' })}>{canCall ? <>跟注 <b>{numberFormat.format(toCall)}</b></> : '过牌'}</button>
      <button type="button" className="ui-button is-primary" disabled={!action}
        onClick={() => { if (action) onWager(action, pending.current?.getBoundingClientRect(), compact && editorOpen); }}>
        {action ? <>{action.type === 'allIn' ? '确认全下' : kind === 'bet' ? '下注' : '加注至'} <b>{numberFormat.format(amount)}</b></> : label}
      </button>
    </div>
    {editorOpen && !reducedMotion && <WagerChipMotion drag={drag?.scope === scope ? drag : null} flight={flight?.scope === scope ? flight : null}
      onLanded={id => setFlight(current => current?.id === id ? null : current)} />}
  </div>;
}

export function TexasHoldemGame({ state, snapshotVersion = 0, mySeat, active, members: humans = [], botSeats = [], onAction, onPresentationLockChange, availability, actionPending, resultControls, sequencePresentation }: {
  state: TexasHoldemView; snapshotVersion?: number; mySeat: number; active: boolean; members?: RoomMemberView[];
  botSeats?: readonly { seat: PokerSeatLabel['seat'] }[] | undefined;
  onAction: ActionHandler; onPresentationLockChange?: (locked: boolean) => void; availability?: OnlineGameAvailability;
  actionPending?: boolean; resultControls?: ReactNode;
  sequencePresentation?: TablePresentation | undefined;
}) {
  const members = [...humans, ...botSeats.map(({ seat }) => ({ seat, nickname: pokerBotName(seat), online: true }))];
  const settlementId = useId();
  const [wagerOrigin, setWagerOrigin] = useState<WagerOrigin>();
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
  const winningCardIds = new Set((!presentationLocked || hasSequence) && revealShowdown ? settlement?.hands.flatMap((hand) => hand.value.bestFive.map((card) => card.id)) ?? [] : []);
  const readyCount = state.players.filter((player) => !player.eliminated && player.readyForNextHand).length;
  const liveCount = state.players.filter((player) => !player.eliminated).length;
  const showSettlement = Boolean(settlement && ['hand-complete', 'finished'].includes(state.phase) && !presentationLocked && revealShowdown);
  const inferredRunout = pendingSnapshotPresentation && state.lastHandResult?.reason === 'showdown' && sameHandHasNewCards;
  const runoutActive = presentationStage === 'runout' || inferredRunout;
  const concealShowdownOutcome = Boolean(settlement?.reason === 'showdown' && presentationLocked);
  const settled = state.phase === 'hand-complete' || state.phase === 'finished';
  const paid = settled && (!presentationLocked || (!hasSequence && payoutActive));
  const collected = paid ? 0 : settled ? state.pot : state.pot - state.players.reduce((sum, player) => sum + player.streetCommitted, 0);
  const stageLabel = sequencePresentation?.label ?? (presentationLocked
    ? `${runoutActive ? 'ALL-IN · ' : ''}${presentationStage === 'payout' ? '筹码结算中' : presentationStage === 'showdown' ? '摊牌揭晓' : `${pokerStreetLabel(presentationStreet ?? pokerStreetForCount(Math.max(3, displayedCommunityCount + 1)))}发牌中`}`
    : state.phase === 'hand-complete' ? onlineGameHeading(false, '', availability, actionPending, '本手结算')
      : onlineGameHeading(state.phase === 'finished', '整局结束', availability, actionPending, state.turn === mySeat ? '轮到你行动' : botSeats.some(({ seat }) => seat === state.turn) ? '电脑思考中' : '等待好友行动'));
  const outgoing = sequencePresentation?.stage === 'action' && sequencePresentation.transfers
    && wagerOrigin?.revision === snapshotVersion ? wagerOrigin : undefined;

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
  const seats = opponents.map((player, index) => ({ player, position: positions[index]!, index }));
  if (me) seats.push({ player: me, position: 'south', index: opponents.length });
  const settlementTools = showSettlement || resultControls ? <>
    {showSettlement && <button type="button" className="poker-text-button poker-settlement-toggle" aria-label="结算明细"
      aria-haspopup="dialog" popoverTarget={settlementId}><ClipboardList size={16} aria-hidden="true" /><span>结算明细</span></button>}
    {showSettlement && state.phase === 'hand-complete' && <button type="button" className="ui-button is-primary poker-ready-hand"
      aria-label={me?.readyForNextHand ? '已确认' : '准备下一手'} aria-description={`下一手确认 ${readyCount}/${liveCount}`}
      disabled={!active || !me?.availableActions.includes('readyNextHand')} onClick={() => void onAction({ type: 'readyNextHand' })}>
      {me?.readyForNextHand ? '已确认' : '准备下一手'} <small>{readyCount}/{liveCount}</small>
    </button>}
    {resultControls}
  </> : undefined;

  return (
    <section className="texas-holdem-surface" aria-label="德州扑克牌桌" data-presentation-stage={sequencePresentation?.stage}>
      <div className="poker-hand-meta">
        <span className="poker-street"><i aria-hidden="true" /><strong>{pokerPhaseLabels[state.phase]}</strong><span>第 <b>{state.handNumber}</b> 手</span></span>
        <span>盲注 <b>{TEXAS_HOLDEM_SMALL_BLIND} / {TEXAS_HOLDEM_BIG_BLIND}</b></span>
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
                  <div><strong>{pokerSeatName(hand.seat, mySeat, members)}</strong><span>{hand.value.label}</span><small>比较值 {hand.value.tiebreakers.map((rank) => pokerRankLabels[rank] ?? rank).join(' · ')}</small></div>
                  <div className="poker-result-cards">{player?.holeCards?.map((card) => <PokerCardView key={card.id} card={card} highlighted={winningCardIds.has(card.id)} />)}</div>
                </article>;
              })}
            </div>
          )}
          <div className="poker-pot-results">{settlement.pots.map((pot, index) => <span key={`${pot.amount}-${index}`}><small>{index === 0 ? '主池' : `边池 ${index}`}</small><b>{pot.amount}</b><em>→ {pot.winners.map((seat) => pokerSeatName(seat, mySeat, members)).join('、')}</em></span>)}</div>
          {state.phase === 'hand-complete' && <div className="poker-next-hand">
            <span>下一手确认 <b>{readyCount}/{liveCount}</b></span>
            {state.players.filter((player) => !player.eliminated).map((player) => <small className={player.readyForNextHand ? 'is-ready' : ''} key={player.seat}>{pokerSeatName(player.seat, mySeat, members)} · {player.readyForNextHand ? '已确认' : '等待确认'}</small>)}
            {me?.readyForNextHand && <strong>已确认，等待其他玩家</strong>}
          </div>}
        </section>
      )}
      <div className="poker-table-layout" data-many-seats={opponents.length > 3 || undefined}>
        <div className="poker-felt" aria-hidden="true" />
        <div className="poker-board">
          <div className="poker-pot-tray" aria-label={paid ? '底池筹码已结算' : `当前底池 ${state.pot}`}>
            <div className="poker-pot-summary">
              <span>{paid ? '本手底池' : '底池'}</span><strong>{numberFormat.format(state.pot)}</strong>
              <small>{paid ? settlement ? '已派彩' : '对局中止' : <>已收 <b>{numberFormat.format(collected)}</b></>}</small>
            </div>
            <div className="poker-pot-coins" data-chip-pot>{collected > 0 && <PokerChipStack amount={collected} />}</div>
          </div>
          <div className="poker-community" aria-label={`公共牌，共 ${communityShown} 张`}>
            <span className="poker-deck" aria-hidden="true" />
            {burning && <img className="poker-burn-card" src={cardBack} alt="" />}
            {state.communityCards.slice(0, communityShown).map((card) => <PokerCardView key={card.id} card={card} dealing={sequencePresentation?.dealingCard === card.id || animatedCommunityCardIds.has(card.id)} highlighted={winningCardIds.has(card.id)} />)}
            {Array.from({ length: 5 - communityShown }, (_, index) => <PokerCardView key={`empty-${index}`} card={null} placeholder />)}
          </div>
        </div>

        {seats.map(({ player, position, index }) => {
          const isMine = position === 'south';
          const isTurn = player.seat === state.turn;
          const member = members.find((item) => item.seat === player.seat);
          const name = pokerSeatName(player.seat, mySeat, members);
          const positionLabel = [
            player.seat === state.dealerSeat && '庄家',
            player.seat === state.smallBlindSeat && '小盲',
            player.seat === state.bigBlindSeat && '大盲',
          ].filter(Boolean).join(' · ');
          const hand = settlement?.hands.find((item) => item.seat === player.seat);
          const eliminated = player.eliminated && !concealShowdownOutcome;
          const reveal = isMine || !settled || (revealShowdown && Boolean(hand));
          const stack = settled && !paid
            ? player.stack - (settlement?.payouts.find(({ seat }) => seat === player.seat)?.amount ?? 0) : player.stack;
          const actionLabel = sequencePresentation?.seatActions?.[player.seat];
          const payout = showingPayout ? settlement?.payouts.find(item => item.seat === player.seat)?.amount : undefined;
          const status = payout ? `+${payout}` : member?.online === false ? '已离线' : eliminated ? '已淘汰' : player.folded ? '已弃牌'
            : actionLabel ?? (isTurn ? isMine ? '轮到你' : '思考中' : showSettlement && hand ? hand.value.label
              : player.allIn && (!settled || concealShowdownOutcome) ? '全下' : '');
          const amount = settled ? 0 : player.streetCommitted;
          const dealt = sequencePresentation?.dealt?.[player.seat];
          const cardCount = dealt ?? player.holeCards?.length ?? player.holeCardCount;
          const dealing = sequencePresentation?.dealingSeat === player.seat;
          const cards = (
            <div className="poker-hole-cards" aria-label={isMine ? '你的手牌' : '对手手牌'}>
              {player.holeCards && reveal ? player.holeCards.slice(0, cardCount).map((card, index) =>
                <PokerCardView key={card.id} card={card} dealing={dealing && index === cardCount - 1} highlighted={winningCardIds.has(card.id)} />)
                : Array.from({ length: cardCount }, (_, index) => <PokerCardView key={index} card={null} dealing={dealing && index === cardCount - 1} hidden />)}
            </div>
          );
          const avatar = <div className="poker-avatar" data-chip-origin={player.seat} aria-hidden="true">
            <span>{Array.from(member?.nickname ?? name)[0]}</span>
          </div>;
          return (
            <article className={`poker-seat seat-${position} ${isTurn ? 'is-turn' : ''} ${player.folded ? 'is-folded' : ''} ${eliminated ? 'is-eliminated' : ''} ${showingPayout && settlement?.winners.includes(player.seat) ? 'is-payout-target' : ''}`}
              key={player.seat} aria-label={isMine ? '你的座位' : name} data-seat={player.seat}
              style={{ '--poker-seat-row': Math.floor(index / 4) + 1, '--poker-seat-column': index % 4 + 1 } as CSSProperties}>
              {isMine ? <div className="poker-hero-holdings">{avatar}{cards}</div> : avatar}
              <div className="poker-seat-heading">
                <div className="poker-seat-text"><strong title={name}>{name}</strong><b aria-label={`筹码 ${stack}`}>{numberFormat.format(stack)}</b></div>
                <div className="poker-seat-meta" title={[positionLabel, status].filter(Boolean).join(' · ')}>
                  <span>{positionLabel}</span>{status && <strong>{status}</strong>}
                </div>
              </div>
              <div className="poker-seat-foot">
                {!isMine && cards}
                <div className="poker-seat-bet" data-chip-bet={player.seat}>
                  {amount > 0 && <><ChipPiles amount={amount} /><b aria-label={`本轮投入 ${amount}`}>{numberFormat.format(amount)}</b></>}
                </div>
              </div>
            </article>
          );
        })}
        {sequencePresentation?.transfers && !reducedMotion
          ? <PokerChipMotion key={sequencePresentation.id} transfers={sequencePresentation.transfers} wagerOrigin={outgoing} />
          : !hasSequence && chipMotion?.version === snapshotVersion && !availability && !reducedMotion && <PokerChipMotion key={snapshotVersion} transfers={chipMotion.transfers} />}
      </div>
      <PokerActions player={me} pot={state.pot} scope={`${mySeat}:${state.handNumber}:${state.phase}:${snapshotVersion}`} canAct={canAct} stageLabel={stageLabel}
        onAction={onAction} onWager={(action, point, expanded) => {
          setWagerOrigin(point ? { point, expanded, seat: mySeat, revision: snapshotVersion + 1 } : undefined);
          void onAction(action);
        }} outgoing={outgoing} settlementTools={settlementTools} />
    </section>
  );
}
