import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { applyTexasHoldemAction, createPokerDeck, createTexasHoldemState, texasHoldemDefinition, type PokerSeat, type TexasHoldemAction, type TexasHoldemState } from '@gamehall/game-core';
import { PokerSeatBalance } from './PokerSeatBalance';
import { TexasHoldemGame } from './TexasHoldemGame';
import { pathAroundCardSlots } from './poker-chip-path';
import { pokerDesktopQuery, pokerPortraitQuery, pokerPresentationFrames, pokerSeatActions, type PokerSnapshot, type TableFrame } from './poker-presentation';
import { tablePayouts } from './poker-chip-presentation';
import { usePokerPresentation } from './usePokerPresentation';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const initial = () => createTexasHoldemState({ seats: [0, 7], dealerSeat: 0, rng: () => .2 });
const snap = (state: TexasHoldemState, version: number): PokerSnapshot => ({ view: texasHoldemDefinition.viewFor(state, 0, 0), version });
function step(state: TexasHoldemState, seat: PokerSeat, action: TexasHoldemAction) {
  const next = applyTexasHoldemAction(state, seat, action, () => .2);
  if (!next.ok) throw new Error(next.error.message);
  return next.state;
}

function touchMedia() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse) and (hover: none)' || query === '(prefers-reduced-motion: reduce)',
    addEventListener() {}, removeEventListener() {},
  }));
}

function desktopMedia(reduced = false) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === pokerDesktopQuery || reduced && query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  }));
}

it('deducts a wager at launch, removes the collected piles at launch and rolls the refund before paying the winner', () => {
  const first = initial();
  const shove = step(first, 0, { type: 'allIn' });
  const fold = step(shove, 7, { type: 'fold' });
  const wager = pokerPresentationFrames(snap(first, 1), snap(shove, 2))!;
  expect(wager[0]).toMatchObject({
    ms: 420, transfers: [{ seat: 0, amount: 990 }], details: { collected: 0 },
  });
  expect(wager[0]!.view.players[0]).toMatchObject({ stack: 0, streetCommitted: 10 });
  expect(wager[1]).toMatchObject({ ms: 100, view: { players: [{ stack: 0, streetCommitted: 1_000 }, expect.anything()] } });
  const frames = pokerPresentationFrames(snap(shove, 2), snap(fold, 3))!;
  expect(frames[0]?.details?.foldedSeat).toBe(7);
  expect(frames[1]).toMatchObject({
    stage: 'collect', ms: 520, details: { collected: 0 },
    transfers: [{ seat: 0, amount: 20, toPot: true }, { seat: 0, refund: 'wager', amount: 980 }, { seat: 7, amount: 20 }],
  });
  expect(frames[1]!.view.players.every(({ streetCommitted }) => streetCommitted === 0)).toBe(true);
  expect(frames[2]).toMatchObject({
    stage: 'collect', ms: 500, details: { collected: 40, refunds: { 0: { from: 0, to: 980 } } },
  });
  const credits = frames.filter((frame) => frame.stage === 'payout' && !frame.transfers);
  expect(credits).toHaveLength(1);
  expect(credits[0]?.details).toMatchObject({ collected: 0, paidAwards: { 0: 40 } });
  expect(frames.slice(3).every((frame) => frame.view.players[1]!.holeCards === null)).toBe(true);
});

it('reveals eligible players before highlighting the first winning hand and reduces the pot as packets leave', () => {
  let state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: () => .183 });
  [state.players[0]!.stack, state.players[1]!.stack, state.players[2]!.stack, state.players[3]!.stack] = [100, 190, 3630, 50];
  for (const seat of [3, 0, 1] as const) state = step(state, seat, { type: 'allIn' });
  const after = step(state, 2, { type: 'call' });
  const frames = pokerPresentationFrames(snap(state, 4), snap(after, 5))!;
  for (const frame of frames) {
    if (frame.stage === 'showdown' || frame.stage === 'payout') continue;
    expect(frame.view.players.slice(1).every(({ holeCards }) => holeCards === null)).toBe(true);
  }
  expect(frames.filter(({ stage }) => stage === 'showdown').map(({ details, ms }) => [details?.focus, ms]))
    .toEqual([[undefined, 220], [0, 680]]);
  const shares = tablePayouts(snap(after, 5).view);
  expect(shares.map(({ potIndex }) => potIndex)).toContain(2);
  let beforePot = after.pot;
  const payouts = frames.filter(({ stage }) => stage === 'payout');
  for (const frame of payouts) {
    const currentPot = frame.details!.collected!;
    expect(currentPot).toBeLessThanOrEqual(beforePot);
    expect(frame.details!.potPiles!.reduce((sum, pile) => sum + pile.value * pile.count, 0)).toBe(currentPot);
    if (frame.transfers) expect(currentPot).toBeLessThan(beforePot);
    beforePot = currentPot;
  }
  const last = payouts.at(-1)!;
  expect(last.details?.collected).toBe(0);
  expect(last.details?.paidAwards).toEqual(Object.fromEntries(after.lastHandResult!.payouts.map(({ seat, amount }) => [seat, amount])));
});

it('plays dealer movement on a confirmed next hand and discards incomplete or interrupted playback', () => {
  vi.useFakeTimers();
  desktopMedia();
  const fold = step(initial(), 0, { type: 'fold' });
  const ready = step(fold, 7, { type: 'readyNextHand' });
  const next = step(ready, 0, { type: 'readyNextHand' });
  expect(pokerPresentationFrames(snap(fold, 2), snap(ready, 3))).toEqual([]);
  const frames = pokerPresentationFrames(snap(ready, 3), snap(next, 4))!;
  expect(frames[0]).toMatchObject({ stage: 'deal', details: { previousDealer: 0 }, view: { dealerSeat: 7, handNumber: 2, smallBlindSeat: 7 } });
  expect(pokerPresentationFrames(snap(ready, 3), snap(next, 9))).toBeNull();
  const { result, rerender } = renderHook(({ latest, available }) => usePokerPresentation(latest, [], 'room', available, false), {
    initialProps: { latest: snap(ready, 3), available: true },
  });
  rerender({ latest: snap(next, 4), available: true });
  expect(result.current.frame).toEqual(frames[0]);
  rerender({ latest: snap(next, 4), available: false });
  expect(result.current.frame).toBeUndefined();
  act(() => vi.advanceTimersByTime(2_000));
  rerender({ latest: snap(next, 7), available: true });
  expect(result.current.frame).toBeUndefined();
  expect(result.current.stable?.id).toBe('7');
});

it('keeps already queued chip and payout frames running when a vote changes just the room version', () => {
  vi.useFakeTimers();
  desktopMedia();
  const shove = step(initial(), 0, { type: 'allIn' });
  const fold = step(shove, 7, { type: 'fold' });
  const latest = snap(fold, 3);
  const vote = snap(fold, 4);
  const { result, rerender } = renderHook(({ snapshot }) => usePokerPresentation(snapshot, [], 'room', true, false), {
    initialProps: { snapshot: snap(shove, 2) },
  });
  rerender({ snapshot: latest });
  const action = result.current.frame!;
  expect(action.stage).toBe('action');
  act(() => vi.advanceTimersByTime(action.ms - 1));
  rerender({ snapshot: vote });
  expect(result.current.frame).toBe(action);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current.frame?.stage).toBe('collect');
  const remaining = pokerPresentationFrames(snap(shove, 2), latest)!.slice(1);
  expect(remaining.some(({ stage }) => stage === 'payout')).toBe(true);
  for (const frame of remaining) {
    expect(result.current.frame?.id).toBe(frame.id);
    act(() => vi.advanceTimersByTime(frame.ms));
  }
  expect(result.current.frame).toBeUndefined();
  expect(result.current.stable?.id).toBe('4');
});

it('keeps a dealer route out of adjacent private and community card rectangles', () => {
  const cards = [{ left: 20, top: 10, right: 45, bottom: 65 }, { left: 55, top: 10, right: 80, bottom: 65 }];
  const route = pathAroundCardSlots({ x: 5, y: 35 }, { x: 95, y: 35 }, cards, 4);
  expect(route[0]).toEqual({ x: 5, y: 35 });
  expect(route.at(-1)).toEqual({ x: 95, y: 35 });
  expect(route.length).toBeGreaterThan(2);
  for (let index = 1; index < route.length; index += 1) {
    const from = route[index - 1]!;
    const to = route[index]!;
    for (let part = 0; part <= 10; part += 1) {
      const x = from.x + (to.x - from.x) * part / 10;
      const y = from.y + (to.y - from.y) * part / 10;
      expect(cards.some((rect) => x > rect.left && x < rect.right && y > rect.top && y < rect.bottom)).toBe(false);
    }
  }
});

it('keeps the same hero card lane and dealer anchor through zero, one and two dealt cards', () => {
  desktopMedia();
  const fold = step(initial(), 0, { type: 'fold' });
  const ready = step(fold, 7, { type: 'readyNextHand' });
  const next = step(ready, 0, { type: 'readyNextHand' });
  const frames = pokerPresentationFrames(snap(ready, 3), snap(next, 4))!;
  const table = (frame: TableFrame) => <TexasHoldemGame state={frame.view} snapshotVersion={frame.version} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={frame} />;
  const rendered = render(table(frames[0]!));
  const lane = screen.getByLabelText('你的手牌');
  const anchor = rendered.container.querySelector('[data-dealer-anchor="0"]');
  const dealtByFrame = [];
  for (const frame of frames) {
    rendered.rerender(table(frame));
    expect(screen.getByLabelText('你的手牌')).toBe(lane);
    expect(rendered.container.querySelector('[data-dealer-anchor="0"]')).toBe(anchor);
    dealtByFrame.push(lane.querySelectorAll('.poker-card').length);
  }
  expect(dealtByFrame).toEqual([0, 1, 1, 2, 2]);
});

it('uses the same pot and seat controls with reduced motion, followed by one secure submission', () => {
  desktopMedia(true);
  const current = snap(initial(), 1);
  const onAction = vi.fn().mockResolvedValue(undefined);
  render(<TexasHoldemGame state={current.view} mySeat={0} snapshotVersion={1} active onAction={onAction} />);
  expect(screen.getByRole('img', { name: '庄家' })).toBeInTheDocument();
  const hero = screen.getByRole('article', { name: '你的座位' });
  expect(within(hero).getByRole('img', { name: '小盲' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: '大盲' })).toBeInTheDocument();
  const slider = screen.getByRole('slider', { name: '本次待投筹码' });
  expect(slider).toHaveValue('30');
  fireEvent.change(slider, { target: { value: '0' } });
  expect(slider).toHaveValue('0');
  fireEvent.click(screen.getByRole('button', { name: '添加 25 筹码' }));
  expect(slider).toHaveValue('25');
  expect(screen.getByRole('button', { name: '加注' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '收回 25 筹码' }));
  expect(slider).toHaveValue('0');
  expect(screen.getByRole('button', { name: '添加 25 筹码' })).toHaveFocus();
  fireEvent.change(slider, { target: { value: '30' } });
  expect(screen.getByRole('textbox', { name: '加注至' })).toHaveValue('40');
  expect(document.querySelector('.poker-wager-motion')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '加注至 40' }));
  expect(onAction).toHaveBeenCalledExactlyOnceWith({ type: 'raise', amount: 40 });
});

it('keeps the removable pending stack and its count after slider flights without focusing the raise field', () => {
  vi.useFakeTimers();
  desktopMedia();
  const onAction = vi.fn();
  render(<TexasHoldemGame state={snap(initial(), 1).view} mySeat={0} snapshotVersion={1} active onAction={onAction} />);
  const slider = screen.getByRole('slider', { name: '本次待投筹码' });
  const target = screen.getByRole('textbox', { name: '加注至' });
  const pending = screen.getByRole('group', { name: '待投筹码' });
  slider.focus();
  fireEvent.change(slider, { target: { value: '949' } });
  expect(pending).toHaveTextContent('待投 949');
  expect(target).toHaveValue('959');
  act(() => vi.advanceTimersByTime(125));
  act(() => vi.advanceTimersByTime(340));
  expect(document.querySelector('.poker-slider-toss')).toBeNull();
  expect(slider).toHaveFocus();
  const hundreds = within(pending).getByRole('button', { name: '收回 100 筹码' });
  expect(hundreds).toHaveTextContent('×9');
  fireEvent.click(hundreds);
  expect(hundreds).toHaveTextContent('×8');
  expect(slider).toHaveValue('849');
  expect(target).toHaveValue('859');
  fireEvent.change(slider, { target: { value: '1' } });
  expect(target).toHaveAccessibleName('加注至');
  expect(target).toHaveAccessibleDescription('可选 40 至 1000');
  expect(within(pending).getAllByRole('button')).toHaveLength(1);
  expect(onAction).not.toHaveBeenCalled();
});

function watchSliderAnimations() {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  const calls: { frames: Keyframe[]; timing: KeyframeAnimationOptions; onfinish: (() => void) | null; cancel: ReturnType<typeof vi.fn> }[] = [];
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value(this: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const animation = { frames, timing, onfinish: null, cancel: vi.fn() };
      if (this.classList.contains('poker-slider-toss-pile')) calls.push(animation);
      return animation;
    },
  });
  onTestFinished(() => {
    if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original);
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  });
  return calls;
}

it('coalesces slider input for a fixed 125 ms, then follows the bank-to-pile path in staggered 340 ms flights', () => {
  vi.useFakeTimers();
  desktopMedia();
  const animations = watchSliderAnimations();
  const current = snap(initial(), 1);
  const onAction = vi.fn().mockResolvedValue(undefined);
  const rendered = render(<TexasHoldemGame state={current.view} mySeat={0} snapshotVersion={1} active onAction={onAction} />);
  const slider = screen.getByRole('slider', { name: '本次待投筹码' });
  const bank = screen.getByRole('group', { name: '面额筹码' });
  const pile = rendered.container.querySelector('[data-pending-wager]')!;
  const chips = pile.querySelector<HTMLElement>('.poker-chip-piles')!;
  chips.style.setProperty('--chip-unit', '28px');
  vi.spyOn(bank, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 180, 100, 20));
  vi.spyOn(pile, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 120, 20, 20));
  const tosses = () => [...document.querySelectorAll('.poker-slider-toss')];

  fireEvent.pointerDown(slider, { pointerId: 1 });
  fireEvent.change(slider, { target: { value: '0' } });
  fireEvent.change(slider, { target: { value: '30' } });
  act(() => vi.advanceTimersByTime(60));
  fireEvent.change(slider, { target: { value: '156' } });
  expect(screen.getByRole('textbox', { name: '加注至' })).toHaveValue('166');
  act(() => vi.advanceTimersByTime(64));
  expect(tosses()).toHaveLength(0);
  expect(animations).toHaveLength(0);
  act(() => vi.advanceTimersByTime(1));

  expect(tosses()).toHaveLength(1);
  expect([...tosses()[0]!.children].map(element => element.getAttribute('data-pile-value'))).toEqual(['100', '25', '1']);
  expect(animations.map(animation => animation.timing)).toEqual([0, 30, 60].map(delay => ({
    duration: 340 - delay, delay, easing: 'cubic-bezier(.24,.62,.32,1)', fill: 'both',
  })));
  expect(animations[0]!.frames[0]).toEqual({ offset: 0, opacity: 1, transform: 'translate(128.72px, 190px) translate(-50%, -50%) scale(1)' });
  const landing = animations[0]!.frames.at(-1);
  const landingX = /translate\(([-.\d]+)px, 130px\)/.exec(String(landing?.transform))?.[1];
  expect(Number(landingX)).toBeCloseTo(8.72);

  fireEvent.change(slider, { target: { value: '131' } });
  act(() => vi.advanceTimersByTime(125));
  expect(tosses()).toHaveLength(2);
  expect(tosses()[1]!.firstElementChild).toHaveAttribute('data-pile-value', '25');
  expect(animations[3]!.frames[0]?.transform).toBe('translate(30px, 130px) translate(-50%, -50%) scale(1)');
  expect(animations[3]!.frames.at(-1)?.transform).toBe('translate(150px, 190px) translate(-50%, -50%) scale(1)');
  fireEvent.pointerUp(slider, { pointerId: 1 });
  act(() => vi.advanceTimersByTime(125));
  expect(animations).toHaveLength(4);
  expect(onAction).not.toHaveBeenCalled();
  act(() => animations[2]!.onfinish?.());
  expect(tosses()).toHaveLength(1);
  act(() => animations[3]!.onfinish?.());
  expect(tosses()).toHaveLength(0);
});

it('skips zero-net batches, caps overlap and cancels queued batches when the edit or wager scope changes', () => {
  vi.useFakeTimers();
  desktopMedia();
  const animations = watchSliderAnimations();
  const current = snap(initial(), 1);
  const onAction = vi.fn().mockResolvedValue(undefined);
  const table = (snapshotVersion: number) => <TexasHoldemGame state={current.view} mySeat={0} snapshotVersion={snapshotVersion} active onAction={onAction} />;
  const rendered = render(table(1));
  const slider = screen.getByRole('slider', { name: '本次待投筹码' });
  const update = (amount: number) => fireEvent.change(slider, { target: { value: String(amount) } });
  update(20);
  update(30);
  act(() => vi.advanceTimersByTime(125));
  expect(animations).toHaveLength(0);

  update(20);
  fireEvent.click(screen.getByRole('button', { name: '半池' }));
  act(() => vi.advanceTimersByTime(125));
  expect(animations).toHaveLength(0);

  for (const amount of [25, 30, 35, 40, 45]) {
    update(amount);
    act(() => vi.advanceTimersByTime(125));
  }
  expect(document.querySelectorAll('.poker-slider-toss')).toHaveLength(4);
  expect(animations[0]!.cancel).toHaveBeenCalled();
  update(100);
  const before = animations.length;
  rendered.rerender(table(2));
  expect(document.querySelector('.poker-wager-motion')).toBeNull();
  act(() => vi.advanceTimersByTime(125));
  expect(animations).toHaveLength(before);
  expect(animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true);
  rendered.rerender(table(1));
  expect(document.querySelector('.poker-wager-motion')).toBeNull();
  expect(onAction).not.toHaveBeenCalled();
});


it('holds and rolls a seat’s final award in a fixed amount slot before announcing its receipt', () => {
  vi.useFakeTimers();
  const props = { name: '你', staged: true, handKey: 1, finalAward: 40 };
  const rendered = render(<PokerSeatBalance {...props} stack={980} award={0} />);
  const slot = screen.getByRole('group', { name: '筹码 980' });
  rendered.rerender(<PokerSeatBalance {...props} stack={1_020} award={40} />);
  expect(screen.getByRole('group', { name: '本手已收 40 筹码' })).toBe(slot);
  expect(slot.querySelector('[data-motion="incoming"]')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(600));
  expect(slot).toHaveAttribute('data-balance-phase', 'count');
  expect(slot.querySelectorAll('[data-rolling="true"]')).toHaveLength(3);
  expect(screen.queryByLabelText('获胜，已收筹码 40')).toBeNull();
  act(() => vi.advanceTimersByTime(500));
  expect(screen.getByRole('group', { name: '筹码 1020' })).toBe(slot);
  expect(screen.getByLabelText('获胜，已收筹码 40')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('你获胜，收到 40 筹码，余额 1,020');
});

it('clears the showdown pot as the last chips leave, before the winner’s credit appears', () => {
  desktopMedia();
  const shove = step(initial(), 0, { type: 'allIn' });
  const called = step(shove, 7, { type: 'call' });
  const frames = pokerPresentationFrames(snap(shove, 2), snap(called, 3))!;
  const table = (frame: TableFrame) => <TexasHoldemGame state={frame.view} mySeat={0} snapshotVersion={3} active
    onAction={vi.fn()} sequencePresentation={frame} />;
  const rendered = render(table(frames.find(frame => frame.stage === 'showdown')!));
  const pot = rendered.container.querySelector('.poker-pot-summary');
  const anchor = rendered.container.querySelector('[data-chip-pot]');
  expect(pot).toHaveTextContent('底池2,000');
  expect(pot).not.toHaveAttribute('data-settled-empty');
  rendered.rerender(table(frames.find(frame => frame.stage === 'payout' && frame.details?.collected === 0)!));
  expect(pot).toHaveAttribute('data-settled-empty', 'true');
  expect(rendered.container.querySelector('.reward')).toBeNull();
  rendered.rerender(table(frames.at(-1)!));
  expect(rendered.container.querySelector('.reward')).toHaveTextContent('+2,000');
  expect(rendered.container.querySelector('.poker-pot-summary')).toBe(pot);
  expect(pot).toHaveAttribute('data-settled-empty', 'true');
  expect(rendered.container.querySelector('[data-chip-pot]')).toBe(anchor);
});

it('unlocks the next-hand action only after the selected winner’s chips arrive and all balances settle', () => {
  desktopMedia();
  const first = initial();
  const shove = step(first, 0, { type: 'allIn' });
  const fold = step(shove, 7, { type: 'fold' });
  const frames = pokerPresentationFrames(snap(shove, 2), snap(fold, 3))!;
  const table = (frame?: TableFrame) => <TexasHoldemGame state={frame?.view ?? snap(fold, 3).view} mySeat={0} snapshotVersion={3} active
    onAction={vi.fn()} sequencePresentation={frame ?? { id: '3' }} />;
  const rendered = render(table(frames.at(-1)));
  const pot = rendered.container.querySelector('.poker-pot-summary');
  const chipAnchor = rendered.container.querySelector('[data-chip-pot]');
  const community = screen.getByLabelText('公共牌，共 0 张');
  expect(chipAnchor).toBeInTheDocument();
  expect(pot).toHaveTextContent('底池0');
  expect(pot).not.toHaveAttribute('data-settled-empty');
  expect(screen.queryByRole('button', { name: '准备下一手' })).toBeNull();
  expect(screen.queryByRole('button', { name: '结算明细' })).toBeNull();
  expect(within(screen.getByRole('group', { name: '下注操作' })).getByRole('button', { name: '弃牌' })).toBeDisabled();
  expect(screen.queryByRole('list', { name: '摊牌对照' })).toBeNull();
  rendered.rerender(table());
  const actions = screen.getByRole('group', { name: '结算操作' });
  const ready = within(actions).getByRole('button', { name: '准备下一手' });
  expect(ready).toBeEnabled();
  expect(ready).toHaveAccessibleDescription('下一手确认 0/2');
  expect(within(actions).getByRole('button', { name: '结算明细' })).toBeEnabled();
  expect(screen.queryByRole('group', { name: '下注操作' })).toBeNull();
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByRole('textbox', { name: '加注至' })).toBeNull();
  fireEvent.click(within(actions).getByRole('button', { name: '结算明细' }));
  expect(screen.getByLabelText('当前派彩牌组')).toHaveTextContent('其余玩家弃牌，收下底池');
  expect(screen.getByLabelText('底池筹码已结算')).toHaveTextContent('底池0');
  expect(pot).toHaveAttribute('data-settled-empty', 'true');
  expect(rendered.container.querySelector('.poker-pot-summary')).toBe(pot);
  expect(rendered.container.querySelector('[data-chip-pot]')).toBe(chipAnchor);
  expect(screen.getByLabelText('公共牌，共 0 张')).toBe(community);
});

it('shows a folded player as ready without revealing their cards or replacing their seat', () => {
  const shove = step(initial(), 0, { type: 'allIn' });
  const folded = step(shove, 7, { type: 'fold' });
  const prepared = step(folded, 7, { type: 'readyNextHand' });
  const table = (state: TexasHoldemState) => <TexasHoldemGame state={snap(state, 3).view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '3' }} botSeats={[{ seat: 7 }]} />;
  const rendered = render(table(folded));
  const opponent = screen.getByRole('article', { name: '电脑 8' });
  expect(within(opponent).getByText('已弃牌')).toBeVisible();
  const covered = within(opponent).getAllByRole('img', { name: '盖牌' });
  rendered.rerender(table(prepared));
  expect(opponent).toHaveClass('is-folded');
  expect(within(opponent).getByText('已准备')).toHaveAttribute('data-ready', 'true');
  expect(within(opponent).queryByText('已弃牌')).toBeNull();
  expect(within(opponent).getAllByRole('img', { name: '盖牌' })).toEqual(covered);
  expect(screen.getByRole('button', { name: '准备下一手' })).toHaveAccessibleDescription('下一手确认 1/2');
});

it('keeps eight mobile seats and fixed card and balance lanes while editing a wager', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === pokerPortraitQuery,
    addEventListener() {}, removeEventListener() {},
  }));
  const full = createTexasHoldemState({ seats: [0, 1, 2, 3, 4, 5, 6, 7], dealerSeat: 5, rng: () => .2 });
  const onAction = vi.fn().mockResolvedValue(undefined);
  const { container } = render(<TexasHoldemGame state={snap(full, 1).view} mySeat={0}
    snapshotVersion={1} active onAction={onAction} sequencePresentation={{ id: '1' }} />);
  const mobile = screen.getByRole('region', { name: '德州扑克牌桌' });
  const hero = screen.getByRole('article', { name: '你的座位' });
  const balance = within(hero).getByRole('group', { name: '筹码 1000' });
  const lane = within(hero).getByLabelText('你的手牌');
  expect(mobile).toHaveAttribute('data-mobile-table');
  expect(mobile).toHaveTextContent('盲注 10 / 20');
  expect(container.querySelectorAll('.poker-seat')).toHaveLength(8);
  expect(container.querySelectorAll('[data-dealer-anchor]')).toHaveLength(8);
  expect(screen.getAllByAltText('盖牌')).toHaveLength(14);
  const slider = screen.getByRole('slider', { name: '本次待投筹码' });
  const input = screen.getByRole('textbox', { name: '加注至' });
  expect(slider).toHaveValue('40');
  fireEvent.change(slider, { target: { value: '0' } });
  expect(slider).toHaveValue('0');
  expect(container.querySelector('.poker-wager-selected')).toHaveAttribute('data-empty-wager', 'true');
  fireEvent.click(screen.getByRole('button', { name: '添加 25 筹码' }));
  expect(slider).toHaveValue('25');
  fireEvent.change(input, { target: { value: '60' } });
  expect(slider).toHaveValue('60');
  expect(container.querySelector('.poker-wager-selected')).not.toHaveAttribute('data-empty-wager');
  expect(within(hero).getByRole('group', { name: '筹码 1000' })).toBe(balance);
  expect(within(hero).getByLabelText('你的手牌')).toBe(lane);
  fireEvent.click(screen.getByRole('button', { name: '加注至 60' }));
  expect(onAction).toHaveBeenCalledExactlyOnceWith({ type: 'raise', amount: 60 });
});

it('renders mobile chip flights and counts a refund in the same balance slot', () => {
  const first = initial();
  const shove = step(first, 0, { type: 'allIn' });
  const fold = step(shove, 7, { type: 'fold' });
  const frames = pokerPresentationFrames(snap(shove, 2), snap(fold, 3))!;
  const display = (frame: TableFrame) => <TexasHoldemGame state={frame.view} mySeat={0} snapshotVersion={3}
    active onAction={vi.fn()} sequencePresentation={frame} />;
  const { container, rerender } = render(display(frames[1]!));
  const hero = screen.getByRole('article', { name: '你的座位' });
  const slot = within(hero).getByRole('group', { name: '筹码 0' });
  expect(within(hero).queryByText('已出局')).toBeNull();
  expect(container.querySelector('[data-mobile-table] [data-flight-kind="refund"][data-flight-seat="0"]')).toBeInTheDocument();
  rerender(display(frames[2]!));
  expect(within(hero).getByRole('group', { name: '筹码 980' })).toBe(slot);
  expect(slot).toHaveAttribute('data-balance-phase', 'refund');
  expect(slot.querySelector('[data-rolling="true"]')).toBeInTheDocument();
  rerender(display(frames.at(-1)!));
  expect(within(hero).getByRole('group', { name: '本手已收 40 筹码' })).toBe(slot);
  expect(screen.queryByRole('button', { name: '准备下一手' })).toBeNull();
});

it('keeps the mobile opponent’s dealer, cards, action and wager amount in separate elements', () => {
  const first = createTexasHoldemState({ seats: [0, 7], dealerSeat: 7, rng: () => .2 });
  const raised = step(first, 7, { type: 'raise', amount: 193 });
  const folded = step(step(raised, 0, { type: 'raise', amount: 400 }), 7, { type: 'fold' });
  const table = (state: TexasHoldemState, version: number) => {
    const { view } = snap(state, version);
    return <TexasHoldemGame state={view} mySeat={0} snapshotVersion={version} active onAction={vi.fn()}
      botSeats={[{ seat: 7 }]} sequencePresentation={{ id: String(version), seatActions: pokerSeatActions(view) }} />;
  };
  const rendered = render(table(raised, 2));
  const opponent = within(screen.getByRole('article', { name: '电脑 8' }));
  const cards = opponent.getByLabelText('对手手牌');
  const dealer = opponent.getByRole('img', { name: '庄家' });
  expect(dealer.closest('[data-dealer-anchor]')).toHaveAttribute('data-dealer-anchor', '7');
  expect(dealer.querySelector('svg text')).toHaveTextContent('庄');
  expect(cards).not.toContainElement(dealer);
  expect(opponent.getByText('加注')).toHaveAttribute('title', '加注至 193');
  expect(opponent.getByLabelText('本轮投入 193')).toBeVisible();

  rendered.rerender(table(folded, 4));
  expect(opponent.getByText('已弃牌')).toBeVisible();
  expect(cards).not.toHaveTextContent('弃牌');
  expect(opponent.getByRole('img', { name: '庄家' })).toBe(dealer);
});

it('shows the mobile opponent’s elimination status without the overlapping offline label', () => {
  const first = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .4 });
  const state = step(step(first, 0, { type: 'allIn' }), 1, { type: 'call' });
  expect(state.players[1]?.eliminated).toBe(true);
  render(<TexasHoldemGame state={snap(state, 3).view} mySeat={0} active onAction={vi.fn()} sequencePresentation={{ id: '3' }}
    members={[{ seat: 1, nickname: '小林', online: false, ready: true, rematchReady: false, disconnectedAtMs: 1, disconnectDeadlineMs: null }]} />);
  const opponent = within(screen.getByRole('article', { name: '小林' }));
  expect(opponent.getByText('已出局')).toBeVisible();
  expect(opponent.queryByText('已离线')).toBeNull();
});

it.each(['mobile', 'desktop'])('keeps earlier eliminations visible during later showdown and payout frames on %s', (layout) => {
  if (layout === 'desktop') desktopMedia();
  const first = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .4 });
  const shove = step(first, 0, { type: 'allIn' });
  const settled = step(shove, 1, { type: 'call' });
  const frames = pokerPresentationFrames(snap(shove, 2), snap(settled, 3))!;
  const table = (frame: TableFrame) => {
    const earlier = { ...snap(settled, 3).view.players[1]!, seat: 2 as const, folded: true, holeCards: null, holeCardCount: 0 };
    const view = { ...frame.view, players: [...frame.view.players, earlier] };
    return <TexasHoldemGame state={view} mySeat={0} active onAction={vi.fn()}
      botSeats={[{ seat: 1 }, { seat: 2 }]} sequencePresentation={frame} />;
  };
  const showdown = frames.find((frame) => frame.stage === 'showdown')!;
  const rendered = render(table(showdown));
  const earlier = within(screen.getByRole('article', { name: '电脑 3' }));
  expect(earlier.getByText('已出局')).toBeVisible();
  expect(earlier.queryByText('已弃牌')).toBeNull();
  expect(within(screen.getByRole('article', { name: '电脑 2' })).queryByText('已出局')).toBeNull();
  rendered.rerender(table(frames.at(-1)!));
  expect(earlier.getByText('已出局')).toBeVisible();
});

function openSettlement() {
  const button = screen.getByRole('button', { name: '结算明细' });
  fireEvent.click(button);
  const panel = document.getElementById(button.getAttribute('popovertarget')!)!;
  // jsdom hides native popovers but does not implement showPopover.
  if (typeof panel.showPopover !== 'function') panel.style.display = 'block';
  return panel;
}

function sidePotFixture() {
  let state = createTexasHoldemState({ seats: [0, 1, 2, 3], dealerSeat: 0, rng: () => .183 });
  [state.players[0]!.stack, state.players[1]!.stack, state.players[2]!.stack, state.players[3]!.stack] = [100, 190, 3630, 50];
  for (const seat of [3, 0, 1] as const) state = step(state, seat, { type: 'allIn' });
  return snap(step(state, 2, { type: 'call' }), 5).view;
}

it('pages across every side pot in order and updates the reason for the selected pool', () => {
  desktopMedia(true);
  const view = sidePotFixture();
  render(<TexasHoldemGame state={view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '5' }} />);
  openSettlement();
  const payout = screen.getByRole('region', { name: '当前派彩牌组' });
  const groups = within(payout).getByRole('group', { name: '切换派彩牌组' });
  const previous = within(groups).getByRole('button', { name: '上一组牌' });
  const next = within(groups).getByRole('button', { name: '下一组牌' });
  expect(next).toBeDisabled();
  expect(within(groups).getByText('边池 2')).toBeInTheDocument();
  expect(within(groups).getByText('3/3')).toBeInTheDocument();
  expect(payout).toHaveTextContent('同花胜过一对 J');
  expect(screen.getByRole('img', { name: 'A♣，胜方关键牌' })).toBeInTheDocument();
  expect(screen.getAllByRole('img', { name: /J.，对照牌/ })).toHaveLength(2);
  fireEvent.click(previous);
  expect(within(groups).getByText('边池 1')).toBeInTheDocument();
  expect(within(groups).getByText('2/3')).toBeInTheDocument();
  fireEvent.click(previous);
  expect(previous).toBeDisabled();
  expect(within(groups).getByText('主池')).toBeInTheDocument();
  expect(within(groups).getByText('1/3')).toBeInTheDocument();
  expect(payout).toHaveTextContent('同为同花同花高牌 A胜过K');
  fireEvent.click(next);
  expect(within(groups).getByText('边池 1')).toBeInTheDocument();
  expect(within(groups).getByText('2/3')).toBeInTheDocument();
  expect(payout).toHaveTextContent('同花胜过一对 J');
});

it('keeps a split neutral and shows each tied winner’s full hand in the details', () => {
  desktopMedia(true);
  let seed = 23;
  const start = createTexasHoldemState({
    seats: [0, 1], dealerSeat: 0,
    rng: () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32),
  });
  const state = step(step(start, 0, { type: 'allIn' }), 1, { type: 'call' });
  render(<TexasHoldemGame state={snap(state, 3).view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '3' }} />);
  openSettlement();
  const payout = screen.getByRole('region', { name: '当前派彩牌组' });
  const details = screen.getByLabelText('第 1 手结算');
  expect(payout).toHaveTextContent('牌力相同，平分此池');
  expect(screen.queryAllByRole('img', { name: /胜方关键牌|对照牌/ })).toHaveLength(0);
  expect(within(details).getByText(/最佳五张.*A♥/)).toBeInTheDocument();
  expect(within(details).getByText(/最佳五张.*A♠/)).toBeInTheDocument();
  fireEvent.click(within(payout).getByRole('button', { name: '上一组牌' }));
  expect(payout).toHaveTextContent('牌力相同，平分此池');
  expect(payout).toHaveTextContent('1/2');
  expect(screen.queryAllByRole('img', { name: /胜方关键牌|对照牌/ })).toHaveLength(0);
});


it('reveals the initially selected and keyboard-focused mobile payout buttons inside their rail', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener() {}, removeEventListener() {},
  }));
  const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('poker-payout-groups')) return new DOMRect(20, 40, 144, 26);
    const rail = this.parentElement;
    if (rail?.classList.contains('poker-payout-groups')) {
      const index = Array.from(rail.children).indexOf(this);
      return new DOMRect(20 + index * 74 - rail.scrollLeft, 40, 70, 26);
    }
    return new DOMRect();
  });
  try {
    const { container } = render(<TexasHoldemGame state={sidePotFixture()} mySeat={0} active
      onAction={vi.fn()} sequencePresentation={{ id: '5' }} />);
    openSettlement();
    const rail = screen.getByRole('group', { name: '切换派彩牌组' });
    const first = within(rail).getByRole('button', { name: '主池 1' });
    const middle = within(rail).getByRole('button', { name: '边池 1 2' });
    const last = within(rail).getByRole('button', { name: '边池 2 3' });
    expect(last).toHaveAttribute('aria-pressed', 'true');
    expect(rail.scrollLeft).toBe(74);

    act(() => first.focus({ preventScroll: true }));
    expect(first).toHaveFocus();
    expect(rail.scrollLeft).toBe(0);
    expect(last).toHaveAttribute('aria-pressed', 'true');
    act(() => middle.focus({ preventScroll: true }));
    expect(rail.scrollLeft).toBe(0);
    act(() => last.focus({ preventScroll: true }));
    expect(last).toHaveFocus();
    expect(rail.scrollLeft).toBe(74);
    expect(container.scrollLeft).toBe(0);
    expect(container.scrollTop).toBe(0);

    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(rail.scrollLeft).toBe(0);
  } finally {
    measure.mockRestore();
  }
});


it.each([
  [2, ['far-center']],
  [3, ['left', 'right']],
  [4, ['left', 'far-center', 'right']],
  [5, ['near-left', 'far-left', 'far-right', 'near-right']],
  [6, ['near-left', 'far-left', 'far-center', 'far-right', 'near-right']],
  [7, ['near-left', 'left', 'far-left', 'far-right', 'right', 'near-right']],
  [8, ['near-left', 'left', 'far-left', 'far-center', 'far-right', 'right', 'near-right']],
] as const)('gives the actual %i-player mobile table unique symmetrical positions', (count, positions) => {
  touchMedia();
  const seats = ([0, 1, 2, 3, 4, 5, 6, 7] as const).slice(0, count);
  const state = createTexasHoldemState({ seats, dealerSeat: 0, rng: () => .23 });
  const { container } = render(<TexasHoldemGame state={snap(state, 1).view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '1' }} />);
  expect([...container.querySelectorAll('[data-mobile-seat]')].map((seat) => seat.getAttribute('data-mobile-seat')))
    .toEqual([...positions, 'hero']);
  const hero = screen.getByLabelText('你的手牌');
  expect(within(hero).getAllByRole('img')).toHaveLength(2);
  expect(hero.querySelectorAll('.poker-compact-face')).toHaveLength(2);
  expect(hero.querySelector('img')).toBeNull();
  expect(screen.getAllByAltText('盖牌')).toHaveLength((count - 1) * 2);
});

it('keeps the original illustrated cards on desktop', () => {
  desktopMedia(true);
  const { container } = render(<TexasHoldemGame state={snap(initial(), 1).view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '1' }} />);
  expect(container.querySelector('[data-desktop-table]')).toBeInTheDocument();
  expect(screen.getByLabelText('你的手牌').querySelectorAll('img')).toHaveLength(2);
  expect(container.querySelector('.poker-compact-face')).toBeNull();
  const dealer = screen.getByRole('img', { name: '庄家' });
  expect(dealer).toHaveTextContent('庄');
  expect(dealer.querySelector('svg text')).toHaveTextContent('庄');
});


it.each([
  { title: 'without a presentation sequence', sequence: undefined },
  { title: 'after the presentation settles', sequence: { id: '3' } },
])('uses mobile face cards on the table and in settlement $title', ({ sequence }) => {
  touchMedia();
  const state = step(step(initial(), 0, { type: 'allIn' }), 7, { type: 'call' });
  const { container } = render(<TexasHoldemGame state={snap(state, 3).view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={sequence} />);
  const hero = screen.getByLabelText('你的手牌');
  const board = screen.getByLabelText('公共牌，共 5 张');
  expect(within(hero).getAllByRole('img')).toHaveLength(2);
  expect(within(board).getAllByRole('img')).toHaveLength(5);
  expect(hero.querySelectorAll('.poker-compact-face')).toHaveLength(2);
  expect(board.querySelectorAll('.poker-compact-face')).toHaveLength(5);
  const settlement = container.querySelector('.poker-settlement[aria-label="第 1 手结算"]');
  expect(settlement?.querySelectorAll('.poker-result-cards .poker-compact-face')).toHaveLength(4);
  expect(settlement?.querySelector('.poker-result-cards img')).toBeNull();
});


it('draws the original mobile rank and one vector suit without adding an accessibility name', () => {
  touchMedia();
  const ranks = [
    { rank: 10, suit: 'S', label: '10♠', text: '10' },
    { rank: 11, suit: 'H', label: 'J♥', text: 'J' },
    { rank: 12, suit: 'D', label: 'Q♦', text: 'Q' },
    { rank: 13, suit: 'C', label: 'K♣', text: 'K' },
    { rank: 14, suit: 'S', label: 'A♠', text: 'A' },
  ];
  const deck = createPokerDeck();
  const communityCards = ranks.map(({ rank, suit }) => deck.find((card) => card.rank === rank && card.suit === suit)!);
  const view = { ...snap(initial(), 1).view, communityCards };
  render(<TexasHoldemGame state={view} mySeat={0} active onAction={vi.fn()} sequencePresentation={{ id: '1' }} />);
  const board = screen.getByLabelText('公共牌，共 5 张');
  const suitPaths = ranks.map(({ label, text, suit }) => {
    const face = within(board).getByRole('img', { name: label });
    const artwork = face.querySelector('svg');
    expect(artwork).toHaveAttribute('viewBox', '0 0 100 140');
    expect(artwork).toHaveAttribute('aria-hidden', 'true');
    expect(artwork).toHaveAttribute('focusable', 'false');
    const rank = artwork?.querySelector('text');
    expect(rank).toHaveTextContent(text);
    expect(rank).toHaveAttribute('x', '50');
    expect(rank).toHaveAttribute('y', '62');
    expect(rank).toHaveAttribute('text-anchor', 'middle');
    expect(face.hasAttribute('data-red')).toBe(suit === 'H' || suit === 'D');
    const paths = artwork?.querySelectorAll('path');
    expect(paths).toHaveLength(1);
    expect(paths?.[0]).toHaveAttribute('d', expect.stringMatching(/^M50/));
    return paths?.[0]?.getAttribute('d');
  });
  expect(new Set(suitPaths).size).toBe(4);
  expect(suitPaths[0]).toBe(suitPaths[4]);
  expect(within(board).getAllByRole('img')).toHaveLength(5);
});

it('inspects all public hands at once and keeps the same paid seats when viewing a weaker hand', () => {
  const view = sidePotFixture();
  const { container, rerender } = render(<TexasHoldemGame state={view} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '5' }} />);
  const hands = screen.getByRole('list', { name: '摊牌对照' });
  const entries = within(hands).getAllByRole('listitem');
  expect(entries).toHaveLength(4);
  expect(within(hands).getAllByRole('button', { pressed: true })).toHaveLength(1);
  expect(within(entries[0]!).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
  const table = container.querySelector<HTMLElement>('.poker-table-layout')!;
  const crowns = () => [...hands.querySelectorAll('[data-player].takes-pot')].map(node => Number(node.getAttribute('data-player'))).sort();
  const winners = [...view.lastHandResult!.winners].sort();
  expect(crowns()).toEqual(winners);
  const selected = () => [...table.querySelectorAll('.is-highlighted img')].map(card => card.getAttribute('alt')!.split('，')[0]).sort();
  const labels = (seat: number) => view.lastHandResult!.hands.find(item => item.seat === seat)!.value.bestFive
    .map(card => String(({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' } as Record<number, string>)[card.rank] ?? card.rank)
      + ({ S: '♠', H: '♥', D: '♦', C: '♣' })[card.suit]).sort();
  expect(selected()).toEqual(labels(Number(entries[0]!.dataset.player)));
  const loser = entries.find(entry => !winners.some(seat => seat === Number(entry.dataset.player)))!;
  const seat = Number(loser.dataset.player);
  const target = table.querySelector<HTMLButtonElement>(`[data-seat="${seat}"] button[aria-pressed]`)!;
  fireEvent.click(target);
  expect(target).toHaveAttribute('aria-pressed', 'true');
  expect(within(loser).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
  expect(selected()).toEqual(labels(seat));
  expect(table.querySelectorAll('.is-dimmed')).toHaveLength(8);
  expect(crowns()).toEqual(winners);
  expect(screen.queryByRole('slider')).toBeNull();
  fireEvent.click(within(entries[0]!).getByRole('button'));
  expect(selected()).toEqual(labels(Number(entries[0]!.dataset.player)));
  expect(target).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(target);
  rerender(<TexasHoldemGame state={{ ...view, handNumber: view.handNumber + 1 }} mySeat={0} active
    onAction={vi.fn()} sequencePresentation={{ id: '6' }} />);
  expect(selected()).toEqual(labels(Number(entries[0]!.dataset.player)));
});

it('retains illustrated faces in a narrow non-touch window including opponent, comparison and details', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === pokerPortraitQuery, addEventListener() {}, removeEventListener() {},
  }));
  const { container } = render(<TexasHoldemGame state={sidePotFixture()} mySeat={0} active onAction={vi.fn()}
    sequencePresentation={{ id: '7' }} />);
  expect(container.querySelector('[data-mobile-table]')).toBeInTheDocument();
  expect(container.querySelectorAll('.poker-community .poker-card > img')).toHaveLength(5);
  expect(container.querySelectorAll('.poker-hole-cards .poker-card > img')).toHaveLength(8);
  expect(container.querySelectorAll('.lineup .poker-card > img')).toHaveLength(8);
  expect(container.querySelectorAll('.poker-result-cards .poker-card > img')).toHaveLength(8);
  expect(container.querySelector('.poker-compact-face')).toBeNull();
});

it('skips only the confirmed payout and keeps the saved balance and following deal', () => {
  vi.useFakeTimers();
  const first = initial();
  const raised = step(first, 0, { type: 'raise', amount: 80 });
  const fold = step(raised, 7, { type: 'fold' });
  const ready = step(fold, 7, { type: 'readyNextHand' });
  const next = step(ready, 0, { type: 'readyNextHand' });
  const { result, rerender } = renderHook(({ latest }) => usePokerPresentation(latest, [], 'room', true, false),
    { initialProps: { latest: snap(raised, 2) } });
  rerender({ latest: snap(fold, 3) });
  expect(result.current.finishPayout).toBeUndefined();
  for (let i = 0; i < 12 && !result.current.finishPayout; i++) {
    act(() => vi.advanceTimersByTime(result.current.frame!.ms));
  }
  const finish = result.current.finishPayout!;
  expect(result.current.frame?.stage).toBe('payout');
  act(finish);
  expect(result.current.locked).toBe(false);
  expect(result.current.stable?.id).toBe('3');
  rerender({ latest: snap(ready, 4) });
  rerender({ latest: snap(next, 5) });
  act(finish);
  expect(result.current.frame?.stage).toBe('deal');
  const hero = result.current.frame!.view.players[0]!;
  expect(hero.stack + hero.streetCommitted).toBe(fold.players[0]!.stack);
});
