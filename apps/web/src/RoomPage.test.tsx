import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockGameDialogs } from './test-game-dialog';
import { abortSplendorState, createSplendorState, splendorDefinition, createGomokuState, createGomokuRoomState, applyGomokuAction, type GomokuState, createQuoridorState, quoridorDefinition, createTwentyFourState, viewTwentyFourState, createConnectFourState, createReversiState, createDotsAndBoxesState, applyDotsAndBoxesAction, applyTexasHoldemAction, createTexasHoldemState, texasHoldemDefinition } from '@gamehall/game-core';
import type { CommandAck, GameSnapshot, RoomSnapshot } from '@gamehall/protocol';
import type { GameHallClient } from './gamehall-client';
import { RoomPage } from './RoomPage';
import { resultMessage } from './room-result';
import { onlineGameHeading } from './online-game-heading';
import { LocalPracticeWaiting } from './LocalPracticeWaiting';

vi.mock('./LobbyPointCloud', () => ({
  default: ({ game, waiting }: { game: string; waiting?: boolean }) => waiting ? <canvas data-testid="cloud" data-game={game} /> : null,
}));

mockGameDialogs();

const state = createTwentyFourState([
  { id: 0, suit: 'S', rank: 1 },
  { id: 14, suit: 'H', rank: 2 },
  { id: 28, suit: 'D', rank: 3 },
  { id: 42, suit: 'C', rank: 4 },
], '1*2*3*4', 1_000);
const base = viewTwentyFourState(state, 1_000);

const finishedViews = {
  gomoku: { ...createGomokuState(0), phase: 'finished', result: { type: 'win', winner: 0, reason: 'disconnect' } },
  'connect-four': { ...createConnectFourState(0), phase: 'finished', result: { type: 'win', winner: 0, reason: 'resign' } },
  reversi: { ...createReversiState(0), phase: 'finished', result: { type: 'win', winner: 0, reason: 'score' } },
  'dots-and-boxes': { ...createDotsAndBoxesState(0), phase: 'finished', result: { type: 'win', winner: 0, reason: 'score' } },
  quoridor: { ...createQuoridorState(0), phase: 'finished', result: { type: 'win', winner: 0, reason: 'goal' }, legalMoves: [] },
  'twenty-four': { ...base, phase: 'finished', winner: 0, finishReason: 'score' },
} as const;

const playableViews = {
  gomoku: createGomokuState(0),
  'connect-four': createConnectFourState(0),
  reversi: createReversiState(0),
  'dots-and-boxes': createDotsAndBoxesState(0),
  quoridor: quoridorDefinition.viewFor(createQuoridorState(0), 0, 0),
  'twenty-four': base,
  splendor: splendorDefinition.viewFor(createSplendorState({ playerCount: 2 }), 0, 0),
  'texas-holdem': texasHoldemDefinition.viewFor(createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => 0.2 }), 0, 0),
};

function playableClient(gameId: keyof typeof playableViews): GameHallClient {
  const client = finishedClient('gomoku');
  client.room = { ...client.room!, gameId, status: 'active', version: 1 };
  client.game = { ...client.game!, gameId, status: 'active', version: 1, view: playableViews[gameId] } as GameSnapshot;
  return client;
}

function finishedClient(gameId: keyof typeof finishedViews, rematchReady: [boolean, boolean] = [false, false], requestRematch = vi.fn().mockResolvedValue({ ok: true })): GameHallClient {
  const room: RoomSnapshot = {
    roomId: 'room', code: 'ABC234', gameId, status: 'finished', version: 7,
    hostSeat: 0, mySeat: 0, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 1_000,
    members: [
      { seat: 0, nickname: '我', ready: true, rematchReady: rematchReady[0], online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
      { seat: 1, nickname: '好友', ready: true, rematchReady: rematchReady[1], online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
    ],
  };
  const game: GameSnapshot = {
    roomId: 'room', gameId, status: 'finished', version: 7, mySeat: 0,
    view: finishedViews[gameId], serverTimeMs: 1_000,
  };
  return {
    loading: false, connection: 'online', session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
    room, game, error: null, messages: [], messageToasts: [], clearError: vi.fn(), reconnect: vi.fn(),
    createRoom: vi.fn(), joinRoom: vi.fn(), startRoom: vi.fn(), reopenRoom: vi.fn(), returnToWaiting: vi.fn(), setRoomPractice: vi.fn(), pokerCommand: vi.fn(), setBoardBot: vi.fn(), pokerSnapshots: [], setReady: vi.fn(), leaveRoom: vi.fn(),
    submitGameAction: vi.fn(), requestRematch, sendMessage: vi.fn(),
  } as GameHallClient;
}

function openOptions() {
  const trigger = screen.getByRole('button', { name: '房间选项' });
  const dialog = document.getElementById(trigger.getAttribute('aria-controls')!) as HTMLDialogElement;
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => { dialog.removeAttribute('open'); fireEvent(dialog, new Event('close')); };
  fireEvent.click(trigger);
  return { dialog, trigger };
}

describe('online game turn headings', () => {
  it('room recovery offers one manual reconnect after automatic attempts stop without changing the game', () => {
    const client = playableClient('connect-four');
    client.reconnect = vi.fn();
    const savedRoom = client.room;
    const savedGame = client.game;
    const savedBoard = (client.game!.view as typeof playableViews['connect-four']).board;
    expect(savedBoard).toHaveLength(42);
    const rendered = render(<RoomPage client={client} />);
    expect(screen.queryByRole('button', { name: '重新连接' })).not.toBeInTheDocument();

    client.connection = 'offline';
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByText('连接已中断，对局暂时不可操作')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '重新连接' });
    const retryLabel = retry.querySelector('.room-action-label');
    expect(retryLabel).toHaveAttribute('data-alternate', '正在连接…');
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(client.reconnect).toHaveBeenCalledTimes(1);
    expect(client.room).toBe(savedRoom);
    expect(client.game).toBe(savedGame);
    expect((client.game!.view as typeof playableViews['connect-four']).board).toBe(savedBoard);

    client.connection = 'connecting';
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '正在连接…' })).toBeDisabled();
    expect(retryLabel).toHaveAttribute('data-alternate', '重新连接');
    fireEvent.click(screen.getByRole('button', { name: '正在连接…' }));
    expect(client.reconnect).toHaveBeenCalledTimes(1);
    client.connection = 'offline';
    rendered.rerender(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
    expect(client.reconnect).toHaveBeenCalledTimes(2);

    client.connection = 'online';
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.queryByRole('button', { name: /重新连接|正在连接/ })).not.toBeInTheDocument();
    for (const pauseReason of ['disconnect', 'restart'] as const) {
      client.room = { ...client.room!, status: 'paused', pauseReason };
      rendered.rerender(<RoomPage client={client} />);
      expect(screen.queryByRole('button', { name: /重新连接|正在连接/ })).not.toBeInTheDocument();
      expect(screen.getByText(pauseReason === 'restart' ? '服务恢复后等待双方回来' : '好友暂时断线，对局已暂停')).toBeInTheDocument();
    }
    rendered.unmount();
  });

  it.each((Object.keys(playableViews) as Array<keyof typeof playableViews>).filter((gameId) => gameId !== 'twenty-four'))('%s distinguishes turn, pause and lost connection', (gameId) => {
    const client = playableClient(gameId);
    const original = client.game!.view as Record<string, unknown>;
    const rendered = render(<RoomPage client={client} />);
    const heading = () => screen.getByLabelText(gameId === 'connect-four' ? '四子连线对局' : gameId === 'reversi' ? '黑白棋对局' : gameId === 'dots-and-boxes' ? '点格棋对局' : gameId === 'gomoku' ? '五子棋对局' : gameId === 'quoridor' ? '路墙棋对局' : gameId === 'splendor' ? '璀璨宝石对局' : '德州扑克牌桌').querySelector(gameId === 'gomoku' ? '[role="status"] h2' : gameId === 'texas-holdem' ? '.poker-action-status' : gameId === 'connect-four' ? '.four-readout h2' : gameId === 'reversi' ? '.rv-readout h2' : gameId === 'dots-and-boxes' ? '.dots-readout h2' : gameId === 'quoridor' ? '.q-turn' : '.gem-status h2');
    for (const turn of [0, 1] as const) {
      client.game = { ...client.game!, view: { ...original, turn } } as GameSnapshot;
      rendered.rerender(<RoomPage client={client} />);
      expect(heading()).toHaveTextContent(turn === 0 ? /轮到你|发牌中/ : /等待|发牌中/);
      client.room = { ...client.room!, status: 'paused', pauseReason: 'disconnect' };
      rendered.rerender(<RoomPage client={client} />);
      expect(heading()).toHaveTextContent('好友暂时离线，对局已暂停');
      client.connection = 'offline';
      rendered.rerender(<RoomPage client={client} />);
      expect(heading()).toHaveTextContent('正在恢复连接与对局');
      client.connection = 'online';
      client.room = { ...client.room!, status: 'active', pauseReason: null };
    }
    rendered.unmount();
  });

  it('finish, availability and current action confirmation have stable priority', () => {
    expect(onlineGameHeading(true, '本局结束', 'reconnecting', true, '轮到你')).toBe('本局结束');
    expect(onlineGameHeading(false, '', 'reconnecting', true, '轮到你')).toBe('正在恢复连接与对局');
    expect(onlineGameHeading(false, '', 'paused-restart', true, '轮到你')).toBe('等待大家回到对局');
    expect(onlineGameHeading(false, '', 'paused-peer', true, '等待好友')).toBe('好友暂时离线，对局已暂停');
    expect(onlineGameHeading(false, '', null, true, '轮到你')).toBe('正在确认你的操作');
    expect(onlineGameHeading(false, '', undefined, false, '等待电脑')).toBe('等待电脑');
  });

  it('game action alone shows confirmation, locks duplicate moves and ignores a late old-room result', async () => {
    const client = playableClient('connect-four');
    let resolveFirst!: (result: { ok: true }) => void;
    let resolveSecond!: (result: { ok: true }) => void;
    client.submitGameAction = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    client.sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '快捷表情' }));
    fireEvent.click(screen.getByRole('button', { name: '发送 👍' }));
    await waitFor(() => expect(client.sendMessage).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('轮到你投放棋子');
    fireEvent.click(screen.getByRole('button', { name: /投放第 1 列/ }));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    expect(screen.getByRole('button', { name: /投放第 2 列/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /投放第 2 列/ }));
    expect(client.submitGameAction).toHaveBeenCalledTimes(1);
    client.room = { ...client.room!, roomId: 'new-room', code: 'XYZ789' };
    client.game = { ...client.game!, roomId: 'new-room' };
    rendered.rerender(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: /投放第 2 列/ }));
    expect(client.submitGameAction).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    await act(async () => resolveFirst({ ok: true }));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    await act(async () => resolveSecond({ ok: true }));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('轮到你投放棋子');
    rendered.unmount();
  });

  it('a rejected action acknowledgement releases the board; a paused 24-point question keeps its title', async () => {
    const client = playableClient('connect-four');
    client.submitGameAction = vi.fn().mockResolvedValueOnce({ ok: false, error: { commandId: null, event: 'game:action', code: 'ACTION_REJECTED', message: '请重试', retryable: false } });
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: /投放第 1 列/ }));
    await waitFor(() => expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('轮到你投放棋子'));
    expect(screen.getByRole('button', { name: /投放第 2 列/ })).toBeEnabled();
    rendered.unmount();

    const challenge = finishedClient('twenty-four');
    challenge.room = { ...challenge.room!, status: 'paused', pauseReason: 'disconnect' };
    challenge.game = { ...challenge.game!, status: 'paused', view: base };
    render(<RoomPage client={challenge} />);
    expect(screen.getByLabelText('24点速度对决').querySelector('.tf-duel h2')).toHaveTextContent('好友暂时离线，对局已暂停');
    expect(screen.getByText('好友暂时断线，对局已暂停')).toBeInTheDocument();
  });

  it('a new same-room snapshot remains locked until its original acknowledgement settles', async () => {
    const client = playableClient('connect-four');
    let resolveAction!: (result: { ok: true }) => void;
    client.submitGameAction = vi.fn(() => new Promise<{ ok: true }>((resolve) => { resolveAction = resolve; }));
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: /投放第 1 列/ }));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    client.game = { ...client.game!, version: 2 };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    expect(screen.getByRole('button', { name: /投放第 2 列/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /投放第 2 列/ }));
    expect(client.submitGameAction).toHaveBeenCalledTimes(1);
    await act(async () => resolveAction({ ok: true }));
    expect(screen.getByLabelText('四子连线对局').querySelector('h2')).toHaveTextContent('轮到你投放棋子');
    rendered.unmount();
  });

  it.each([true, false])('dots scoring snapshot arriving before %s acknowledgement holds the extra turn', async (accepted) => {
    let dots = createDotsAndBoxesState(1);
    for (const [actor, orientation, row, col] of [[1, 'H', 0, 0], [0, 'V', 0, 0], [1, 'H', 1, 0]] as const) {
      const move = applyDotsAndBoxesAction(dots, actor, { type: 'drawEdge', orientation, row, col });
      expect(move.ok).toBe(true);
      if (move.ok) dots = move.state;
    }
    const next = applyDotsAndBoxesAction(dots, 0, { type: 'drawEdge', orientation: 'V', row: 0, col: 1 });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.state.turn).toBe(0);
    expect(next.state.lastBoxes).toEqual([0]);

    const client = playableClient('dots-and-boxes');
    client.game = { ...client.game!, view: dots };
    let resolveAction!: (result: CommandAck) => void;
    client.submitGameAction = vi.fn(() => new Promise<CommandAck>((resolve) => { resolveAction = resolve; }));
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: /竖边，第 1 行第 2 列/ }));
    expect(client.submitGameAction).toHaveBeenCalledTimes(1);
    client.game = { ...client.game!, version: 2, view: next.state };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('点格棋对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    expect(screen.getByRole('button', { name: /横边，第 1 行第 2 列/ })).toBeDisabled();
    client.room = { ...client.room!, status: 'paused', pauseReason: 'disconnect' };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('点格棋对局').querySelector('h2')).toHaveTextContent('好友暂时离线，对局已暂停');
    client.connection = 'offline';
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('点格棋对局').querySelector('h2')).toHaveTextContent('正在恢复连接与对局');
    client.connection = 'online';
    client.room = { ...client.room!, status: 'active', pauseReason: null };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('点格棋对局').querySelector('h2')).toHaveTextContent('正在确认你的操作');
    fireEvent.click(screen.getByRole('button', { name: /横边，第 1 行第 2 列/ }));
    expect(client.submitGameAction).toHaveBeenCalledTimes(1);
    await act(async () => resolveAction(accepted ? { ok: true } : { ok: false, error: { commandId: null, event: 'game:action', code: 'ACTION_REJECTED', message: '请重试', retryable: false } }));
    expect(screen.getByLabelText('点格棋对局').querySelector('h2')).toHaveTextContent('继续连线');
    expect(screen.getByText('刚得 1 分')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /横边，第 1 行第 2 列/ })).toBeEnabled();
    rendered.unmount();
  });

  it('an unmounted room ignores its late action acknowledgement', async () => {
    const client = playableClient('connect-four');
    let resolveAction!: (result: { ok: true }) => void;
    client.submitGameAction = vi.fn(() => new Promise<{ ok: true }>((resolve) => { resolveAction = resolve; }));
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: /投放第 1 列/ }));
    rendered.unmount();
    await act(async () => resolveAction({ ok: true }));
  });
});

describe('RoomPage result copy', () => {
  it('uses the server restart vote, keeps the spectator controls in place, and returns with players unready', async () => {
    const client = playableClient('texas-holdem');
    const state = createTexasHoldemState({ seats: [0, 1, 6, 7], dealerSeat: 6, rng: () => .2 });
    state.players = state.players.map((player) => player.seat < 6 ? { ...player, stack: 0, eliminated: true, folded: true } : player);
    const room = { ...client.room!, botSeats: [{ seat: 6 as const, level: 'normal' as const }, { seat: 7 as const, level: 'hard' as const }] };
    const game = { ...client.game!, view: texasHoldemDefinition.viewFor(state, 0, 0) };
    const edit = vi.fn().mockResolvedValue({ ok: true });
    client.pokerCommand = edit;
    client.room = { ...room, pokerRestart: { round: 2, proposal: null } };
    client.game = game;
    const rendered = render(<RoomPage client={client} />);
    const panel = screen.getByRole('group', { name: '观战操作' });
    expect(screen.getByText('观战中')).toBeVisible();
    expect(within(panel).getByRole('button', { name: '提议重开' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    const vote = screen.getByRole('alertdialog', { name: '重开表决' });
    await act(async () => fireEvent.click(within(vote).getByRole('button', { name: '提议重开' })));
    expect(edit).toHaveBeenLastCalledWith('poker:restart', { action: 'propose', round: 2 });
    expect(client.returnToWaiting).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });

    const proposal = { id: 'proposal', approvals: [0 as const] };
    client.room = { ...room, version: 2, pokerRestart: { round: 2, proposal } };
    client.game = { ...game, version: 2 };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('group', { name: '观战操作' })).toBe(panel);
    expect(screen.getByText('重开表决 · 1 / 2 已同意')).toBeVisible();
    expect(within(panel).getByRole('button', { name: '取消重开' })).toBeEnabled();
    expect(within(panel).queryByRole('button', { name: '同意重开' })).toBeNull();
    await act(async () => fireEvent.click(within(panel).getByRole('button', { name: '取消重开' })));
    expect(edit).toHaveBeenLastCalledWith('poker:restart', { action: 'cancel', proposalId: proposal.id });

    client.room = { ...client.room, mySeat: 1 };
    client.game = { ...client.game, mySeat: 1, view: texasHoldemDefinition.viewFor(state, 1, 0) };
    rendered.rerender(<RoomPage client={client} />);
    expect(within(panel).getByRole('button', { name: '拒绝' })).toBeEnabled();
    expect(within(panel).queryByRole('button', { name: '取消重开' })).toBeNull();
    await act(async () => fireEvent.click(within(panel).getByRole('button', { name: '拒绝' })));
    expect(edit).toHaveBeenLastCalledWith('poker:restart', { action: 'reject', proposalId: proposal.id });
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    await act(async () => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '同意重开' })));
    expect(edit).toHaveBeenLastCalledWith('poker:restart', { action: 'approve', proposalId: proposal.id });
    expect(client.returnToWaiting).not.toHaveBeenCalled();

    client.room = { ...room, mySeat: 1, version: 3, status: 'waiting', members: room.members.map((member) => ({ ...member, ready: false })) };
    client.game = null;
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.queryByRole('group', { name: '观战操作' })).toBeNull();
    expect(screen.getByRole('button', { name: '准备' })).toBeEnabled();
    expect(screen.getAllByText(room.code).length).toBeGreaterThan(0);
    expect(screen.queryByText('已准备')).toBeNull();
  });

  it.each([['connect-four', 'paused', /判你负/], ['splendor', 'active', /中止，不计胜负/]] as const)(
    '%s 使用同一结束确认，取消回焦，确认后从快照回到原等待房', async (gameId, status, consequence) => {
      const client = playableClient(gameId);
      client.room = { ...client.room!, status, mySeat: 1 };
      client.returnToWaiting = vi.fn().mockResolvedValue({ ok: true });
      const { rerender } = render(<RoomPage client={client} />);
      const trigger = screen.getByRole('button', { name: '返回等待房' });
      fireEvent.click(trigger);
      const dialog = screen.getByRole('alertdialog', { name: '结束本局并返回等待房？' });
      expect(dialog).toHaveTextContent(consequence);
      fireEvent.click(within(dialog).getByRole('button', { name: '再想想' }));
      expect(trigger).toHaveFocus();
      expect(client.returnToWaiting).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'GameHall，返回等待房' }));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: '确认返回等待房' })));
      expect(client.returnToWaiting).toHaveBeenCalledOnce();
      expect(client.leaveRoom).not.toHaveBeenCalled();
      expect(client.submitGameAction).not.toHaveBeenCalled();
      client.room = { ...client.room, status: 'waiting' };
      client.game = null;
      rerender(<RoomPage client={client} />);
      expect(screen.getByText(client.room.code)).toBeVisible();
      expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    },
  );

  it.each([
    ['gomoku', 2], ['quoridor', 2], ['twenty-four', 2], ['connect-four', 2], ['reversi', 2],
    ['dots-and-boxes', 2], ['splendor', 4], ['texas-holdem', 8],
  ] as const)('%s 等待房沿用自己的大厅点云，保留 %i 个座位及邀请入口', async (gameId, capacity) => {
    const client = finishedClient('gomoku');
    client.room = { ...client.room!, gameId, status: 'waiting', members: client.room!.members.slice(0, 1) };
    client.game = null;
    render(<RoomPage client={client} />);
    expect(await screen.findByTestId('cloud')).toHaveAttribute('data-game', gameId);
    const roster = screen.getByRole('region', { name: '房间成员' });
    expect(roster.querySelectorAll('[data-slot]')).toHaveLength(capacity);
    expect(roster.querySelectorAll('[data-state="empty"]')).toHaveLength(capacity - 1);
    expect(screen.getByText('/ ' + capacity)).toHaveTextContent('1 / ' + capacity);
    expect(screen.getByRole('button', { name: '复制邀请链接' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '复制邀请码' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '展开房间消息' })).toHaveAttribute('aria-expanded', 'false');
    if (gameId === 'twenty-four' || gameId === 'quoridor' || gameId === 'splendor') {
      expect(within(roster).queryByRole('button', { name: /添加电脑/ })).toBeNull();
    }
  });

  it.each(['gomoku', 'connect-four', 'reversi', 'dots-and-boxes', 'twenty-four', 'texas-holdem'] as const)(
    '%s 本机等待房使用匹配点云，不显示好友邀请或空位管理', async gameId => {
      const start = vi.fn();
      render(<LocalPracticeWaiting gameId={gameId} onStart={start} onLeave={vi.fn()} />);
      expect(await screen.findByTestId('cloud')).toHaveAttribute('data-game', gameId);
      expect(screen.queryByRole('button', { name: /复制邀请|添加电脑|移除座位/ })).toBeNull();
      if (gameId !== 'texas-holdem') {
        expect(screen.getByRole('region', { name: '房间成员' }).querySelectorAll('[data-slot]'))
          .toHaveLength(gameId === 'twenty-four' ? 1 : 2);
      }
      fireEvent.click(screen.getByRole('button', { name: gameId === 'twenty-four' ? '单人练习' : '开始游戏' }));
      expect(start).toHaveBeenCalledOnce();
    },
  );

  it('璀璨宝石四座等待区由房主确认开局，中止可保留邀请码返回等待区', async () => {
    const client = finishedClient('gomoku');
    client.room = { ...client.room!, gameId: 'splendor', status: 'waiting', members: client.room!.members.map(member => ({ ...member, ready: member.seat !== 0 })) };
    client.game = null;
    client.startRoom = vi.fn().mockResolvedValue({ ok: true }); client.returnToWaiting = vi.fn().mockResolvedValue({ ok: true });
    const rendered = render(<RoomPage client={client} />);
    expect(rendered.container.querySelectorAll('.lounge-places .lounge-place')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: '准备' })).not.toBeInTheDocument();
    expect(screen.getAllByText('房主 · 你')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    await waitFor(() => expect(client.startRoom).toHaveBeenCalledTimes(1));
    client.room = { ...client.room!, status: 'finished' };
    const state = abortSplendorState(createSplendorState({ playerCount: 2 }), 'disconnect');
    client.game = { gameId: 'splendor', roomId: 'room', status: 'finished', version: 8, mySeat: 0, view: splendorDefinition.viewFor(state, 0, 0), serverTimeMs: 1000 };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByText(/中止.*不计胜负/, { selector: '.room-result-status' })).toHaveAttribute('role', 'status');
    const scoreboard = screen.getByRole('button', { name: '本局分数' });
    scoreboard.focus();
    fireEvent.click(scoreboard);
    const standings = screen.getByRole('dialog', { name: '本局分数' });
    expect(standings).toHaveTextContent('0 分');
    fireEvent.click(within(standings).getByRole('button', { name: '关闭' }));
    expect(scoreboard).toHaveFocus();
    const reopen = screen.getByRole('button', { name: '保留邀请码，返回等待房' });
    expect(screen.getByRole('main')).toContainElement(reopen);
    fireEvent.click(reopen);
    await waitFor(() => expect(client.returnToWaiting).toHaveBeenCalledTimes(1));
    client.room = { ...client.room!, mySeat: 1 };
    rendered.rerender(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '保留邀请码，返回等待房' }));
    await waitFor(() => expect(client.returnToWaiting).toHaveBeenCalledTimes(2));
    expect(client.reopenRoom).not.toHaveBeenCalled();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('房主单按钮随人数、在线和准备状态变化，开局等待中防止重复提交', async () => {
    const client = finishedClient('gomoku');
    const members = client.room!.members.map(member => ({ ...member, ready: false }));
    client.room = { ...client.room!, gameId: 'splendor', status: 'waiting', members: members.slice(0, 1) };
    client.game = null;
    let finish!: () => void;
    client.startRoom = vi.fn(() => new Promise<{ ok: true }>(resolve => { finish = () => resolve({ ok: true }); }));
    const rendered = render(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '等待好友加入' })).toBeDisabled();
    client.room = { ...client.room, members };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '等待其他成员准备' })).toBeDisabled();
    client.room.members = members.map(member => ({ ...member, ready: true, online: member.seat === 0 }));
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '等待成员上线' })).toBeDisabled();
    client.connection = 'offline';
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '等待连接恢复' })).toBeDisabled();
    client.connection = 'online';
    client.room.members = members.map(member => ({ ...member, ready: member.seat !== 0 }));
    rendered.rerender(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    const pending = screen.getByRole('button', { name: '正在开局…' });
    expect(pending).toBeDisabled();
    fireEvent.click(pending);
    expect(client.startRoom).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('普通成员可取消准备，房主交接后切换为单个开局按钮', async () => {
    const client = finishedClient('gomoku');
    client.room = { ...client.room!, gameId: 'splendor', status: 'waiting', hostSeat: 1 };
    client.game = null;
    client.setReady = vi.fn().mockResolvedValue({ ok: true });
    const rendered = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '取消准备' }));
    await waitFor(() => expect(client.setReady).toHaveBeenCalledWith(false));
    client.room = { ...client.room, hostSeat: 0 };
    rendered.rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '开始游戏' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '取消准备' })).not.toBeInTheDocument();
  });

  it('24 点按真实终局原因展示胜负，恢复超时仍产生可见结果', () => {
    expect(resultMessage('twenty-four', { ...base, phase: 'finished', winner: 0, finishReason: 'score' }, 0)).toContain('5 分');
    expect(resultMessage('twenty-four', { ...base, phase: 'finished', winner: 1, finishReason: 'resign' }, 0)).toContain('认输');
    expect(resultMessage('twenty-four', { ...base, phase: 'finished', winner: 0, finishReason: 'disconnect' }, 0)).toContain('超时未重连');
    expect(resultMessage('twenty-four', { ...base, phase: 'finished', winner: null, finishReason: 'restart_timeout' }, 0)).toContain('和局');
  });

  it('德州扑克只在整局冠军产生后显示终局文案', () => {
    expect(resultMessage('texas-holdem', { result: null }, 0)).toBeNull();
    expect(resultMessage('texas-holdem', { result: { type: 'completed', winner: 0, handsPlayed: 6, finalStacks: [] } }, 0)).toContain('6 手');
    expect(resultMessage('texas-holdem', { result: { type: 'completed', winner: 1, handsPlayed: 6, finalStacks: [] } }, 0)).toContain('最终冠军');
    expect(resultMessage('texas-holdem', { result: { type: 'aborted', reason: 'disconnect' } }, 0)).toContain('整局中止');
  });

  it('德州整局结束后在结算操作区显示明细和房主的返回等待区按钮', async () => {
    const initial = createTexasHoldemState({ seats: [0, 1], dealerSeat: 0, rng: () => .4 });
    const shove = applyTexasHoldemAction(initial, 0, { type: 'allIn' });
    if (!shove.ok) throw new Error(shove.error.message);
    const complete = applyTexasHoldemAction(shove.state, 1, { type: 'call' });
    if (!complete.ok) throw new Error(complete.error.message);
    expect(complete.state.phase).toBe('finished');
    const client = playableClient('texas-holdem');
    client.room = { ...client.room!, status: 'finished' };
    client.game = { ...client.game!, status: 'finished', view: texasHoldemDefinition.viewFor(complete.state, 0, 0) };
    client.returnToWaiting = vi.fn().mockResolvedValue({ ok: true });
    const rendered = render(<RoomPage client={client} />);
    const actions = screen.getByRole('group', { name: '结算操作' });
    const result = screen.getByText('你赢得了整局，共完成 1 手！', { selector: '[role="status"]' });
    expect(actions).not.toContainElement(result);
    expect(within(actions).getByRole('button', { name: '结算明细' })).toBeEnabled();
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(within(actions).getByRole('button', { name: '保留邀请码，返回等待房' }));
    await waitFor(() => expect(client.returnToWaiting).toHaveBeenCalledTimes(1));

    client.room = { ...client.room, mySeat: 1 };
    client.game = { ...client.game, mySeat: 1, view: texasHoldemDefinition.viewFor(complete.state, 1, 0) };
    rendered.rerender(<RoomPage client={client} />);
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(within(actions).getByRole('button', { name: '保留邀请码，返回等待房' }));
    await waitFor(() => expect(client.returnToWaiting).toHaveBeenCalledTimes(2));
    expect(client.reopenRoom).not.toHaveBeenCalled();
  });

  it('五子棋结果说明谁连成五子，和棋也保留独立结果', () => {
    const win = { ...createGomokuState(0), phase: 'finished', result: { type: 'win', winner: 1, reason: 'line' } };
    expect(resultMessage('gomoku', win, 1)).toBe('白方五子连珠');
    expect(resultMessage('gomoku', { ...win, blackPlayer: 1 }, 0)).toBe('黑方五子连珠');
    expect(resultMessage('gomoku', { ...win, moveCount: 225, result: { type: 'draw' } }, 0)).toBe('共落 225 手');
  });

  it.each([
    ['gomoku', '五子棋对局'],
    ['connect-four', '四子连线对局'],
    ['reversi', '黑白棋对局'],
    ['dots-and-boxes', '点格棋对局'],
    ['quoridor', '路墙棋对局'],
    ['twenty-four', '24点速度对决'],
  ] as const)('%s 终局保留棋盘舞台，并在对应位置提供唯一的复赛入口', (gameId, surfaceLabel) => {
    const rendered = render(<RoomPage client={playableClient(gameId)} />);
    const surface = screen.getByLabelText(surfaceLabel);
    const stage = surface.closest('.game-stage');
    const title = rendered.container.querySelector('.room-heading');
    const turnStatus = surface.querySelector('[role="status"]');
    const finished = finishedClient(gameId);
    rendered.rerender(<RoomPage client={finished} />);
    const result = screen.getByText(resultMessage(gameId, finished.game!.view, 0)!);
    expect(screen.getByLabelText(surfaceLabel)).toBe(surface);
    expect(surface.closest('.game-stage')).toBe(stage);
    expect(Array.from(stage!.children)).toEqual([surface]);
    const rematch = screen.getByRole('button', { name: /再来一局/ });
    if (gameId === 'gomoku') {
      expect(result.closest('[role="status"]')).toBe(turnStatus);
      expect(turnStatus).toContainElement(screen.getByRole('heading', { name: '你赢了' }));
      expect(surface.querySelector('footer')).toContainElement(rematch);
      expect(surface).toHaveAttribute('data-live-finish');
      expect(surface.querySelector('.gomoku-winning-trace')).toBeNull();
      expect(screen.queryByText('本局结束')).not.toBeInTheDocument();
    } else if (gameId === 'twenty-four') {
      expect(result).toHaveAttribute('role', 'status');
      expect(surface.querySelector('.tf-duel h2')).toBe(turnStatus);
      expect(turnStatus).toHaveTextContent('你赢了');
      expect(surface.querySelector('.tf-duel-end')).toContainElement(rematch);
      expect(screen.queryByRole('button', { name: '认输' })).not.toBeInTheDocument();
    } else if (gameId === 'quoridor') {
      expect(result).toHaveAttribute('role', 'status');
      expect(surface.querySelector('.q-turn')).toBe(turnStatus);
      expect(turnStatus).toHaveTextContent('你赢了');
      expect(surface.querySelector('.q-walltools')).toContainElement(rematch);
      expect(screen.queryByRole('button', { name: '认输' })).not.toBeInTheDocument();
    } else if (gameId === 'dots-and-boxes') {
      expect(result).toHaveAttribute('role', 'status');
      expect(surface.querySelector('.dots-readout h2')).toBe(turnStatus);
      expect(turnStatus).toHaveTextContent('你赢了');
      expect(surface.querySelector('.dots-actions')).toContainElement(rematch);
      expect(screen.queryByRole('button', { name: '认输' })).not.toBeInTheDocument();
    } else if (gameId === 'reversi') {
      expect(result).toHaveAttribute('role', 'status');
      expect(surface.querySelector('.rv-readout h2')).toBe(turnStatus);
      expect(turnStatus).toHaveTextContent('你赢了');
      expect(surface.querySelector('.rv-actions')).toContainElement(rematch);
      expect(screen.queryByRole('button', { name: '认输' })).not.toBeInTheDocument();
    } else if (gameId === 'connect-four') {
      expect(result).toHaveAttribute('role', 'status');
      expect(surface.querySelector('.four-readout h2')).toBe(turnStatus);
      expect(turnStatus).toHaveTextContent('对方认输');
      expect(surface.querySelector('.four-actions')).toContainElement(rematch);
      expect(screen.queryByRole('button', { name: '认输' })).not.toBeInTheDocument();
    } else {
      expect(title).toContainElement(result);
      expect(title).toContainElement(rematch);
    }
  });

  it('进入新房间时回到顶部并聚焦状态标题，后续快照不抢回焦点', () => {
    const client = finishedClient('gomoku');
    document.documentElement.scrollTop = 650;
    const rendered = render(<RoomPage client={client} />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(document.documentElement.scrollTop).toBe(0);
    expect(heading).toHaveFocus();
    const options = screen.getByRole('button', { name: '房间选项' });
    options.focus();
    client.room = { ...client.room!, version: 8 };
    rendered.rerender(<RoomPage client={client} />);
    expect(options).toHaveFocus();
    client.room = { ...client.room!, roomId: 'next-room', code: 'XYZ789' };
    rendered.rerender(<RoomPage client={client} />);
    expect(heading).toHaveFocus();
  });

  it('五子棋恢复终局时静态显示整条长连，聊天快照与复赛投票沿用同一条线', () => {
    const client = finishedClient('gomoku');
    const state = createGomokuState(0);
    const winningLine = Array.from({ length: 6 }, (_, i) => ({ row: 9 - i, col: 3 + i }));
    for (const { row, col } of winningLine) state.board[row * 15 + col] = 1;
    client.game = { ...client.game!, view: { ...state, phase: 'finished', winningLine, result: { type: 'win', winner: 1, reason: 'line' } } } as GameSnapshot;
    const { rerender } = render(<RoomPage client={client} />);
    const table = screen.getByLabelText('五子棋对局');
    expect(table).not.toHaveAttribute('data-live-finish');
    expect(table).toContainElement(screen.getByRole('heading', { name: '对手获胜' }));
    expect(table).toHaveTextContent('白方五子连珠');
    const trace = table.querySelector('.gomoku-winning-trace line');
    expect(trace).toHaveAttribute('x1', '3');
    expect(trace).toHaveAttribute('y1', '9');
    expect(trace).toHaveAttribute('x2', '8');
    expect(trace).toHaveAttribute('y2', '4');
    const vote = finishedClient('gomoku', [false, true]);
    vote.game = structuredClone(client.game);
    vote.messages = [{ roomId: 'room', messageId: 'next', seat: 1, nickname: '好友', content: '再来', sentAtMs: 1000 }];
    rerender(<RoomPage client={vote} />);
    expect(table.querySelector('.gomoku-winning-trace line')).toBe(trace);
    expect(table).not.toHaveAttribute('data-live-finish');
    rerender(<RoomPage client={playableClient('gomoku')} />);
    expect(table.querySelector('.gomoku-winning-trace')).toBeNull();
    rerender(<RoomPage client={client} />);
    expect(table).toHaveAttribute('data-live-finish');
  });

  it('空闲房间不启动时钟，规则与操作由顶栏的同一个浮层提供', () => {
    const interval = vi.spyOn(window, 'setInterval');
    const client = finishedClient('gomoku');
    client.room = { ...client.room!, status: 'waiting' };
    client.game = null;
    render(<RoomPage client={client} />);
    expect(interval.mock.calls.some(([, delay]) => delay === 200 || delay === 1_000)).toBe(false);
    const options = openOptions();
    const trigger = within(options.dialog).getByRole('button', { name: '玩法规则' });
    const guide = screen.getByLabelText<HTMLDialogElement>('五子棋玩法', { selector: 'dialog' });
    expect(trigger.closest('header')).not.toBeNull();
    expect(trigger).toHaveAttribute('aria-controls', guide.id);
    expect(guide).not.toHaveAttribute('open');
    expect(guide).toHaveTextContent('先将五枚己方棋子');
    expect(guide).toHaveTextContent('点击交叉点落子');
    // jsdom does not implement the browser's modal dialog lifecycle.
    guide.showModal = () => { guide.setAttribute('open', ''); };
    guide.close = () => { guide.removeAttribute('open'); };
    fireEvent.click(trigger);
    expect(guide).toHaveAttribute('open');
    fireEvent.click(screen.getByText('操作'));
    expect(guide).toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: '关闭玩法规则' }));
    expect(guide).not.toHaveAttribute('open');
    fireEvent.click(trigger);
    fireEvent.click(guide);
    expect(guide).not.toHaveAttribute('open');
    fireEvent.click(within(options.dialog).getByRole('button', { name: '关闭房间选项' }));
    expect(options.trigger).toHaveFocus();
    expect(screen.queryByText('五子棋怎么玩')).not.toBeInTheDocument();
  });

  it('成员状态变化时保留入席卡和准备按钮，手机消息支持键盘返回并保留草稿', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      const client = finishedClient('gomoku');
      const [host, guest] = client.room!.members;
      client.room = { ...client.room!, status: 'waiting', members: [{ ...host!, ready: false }] };
      client.game = null;
      const { rerender, container } = render(<RoomPage client={client} />);
      const waiting = screen.getByRole('region', { name: '等待开局' });
      const open = screen.getByRole('button', { name: '房间消息' });
      expect(open).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('log', { name: '房间消息记录' })).not.toBeInTheDocument();
      expect(screen.getByRole('log', { name: '对手新消息' })).toBeEmptyDOMElement();
      const options = screen.getByRole('button', { name: '房间选项' });
      const optionsDialog = container.querySelector('dialog.room-options')!;
      Object.assign(optionsDialog, {
        showModal: () => optionsDialog.setAttribute('open', ''),
        close: () => optionsDialog.removeAttribute('open'),
      });
      fireEvent.click(options);
      expect(screen.getByRole('button', { name: '玩法规则' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '关闭房间选项' }));
      fireEvent.click(open);
      expect(screen.getByRole('button', { name: '返回房间' })).toHaveFocus();
      expect(waiting.closest('header, .room-main')).toHaveAttribute('inert');
      const field = screen.getByLabelText('发一条消息');
      fireEvent.change(field, { target: { value: '等你开局' } });
      fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
      expect(open).toHaveAttribute('aria-expanded', 'true');
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(open).toHaveFocus();
      fireEvent.click(open);
      expect(screen.getByLabelText('发一条消息')).toHaveValue('等你开局');
      fireEvent.click(screen.getByRole('button', { name: '返回房间' }));
      expect(open).toHaveFocus();
      client.room = { ...client.room, members: [{ ...host!, ready: false }, { ...guest!, ready: false }] };
      rerender(<RoomPage client={client} />);
      expect(screen.getByRole('region', { name: '等待双方准备' })).toBe(waiting);
      const ready = screen.getByRole('button', { name: '准备' });
      expect(ready).toBeEnabled();
      expect(ready.querySelector('.room-action-label')).toHaveAttribute('data-alternate', '取消准备');
      client.room = { ...client.room, members: [{ ...host!, ready: true }, guest!] };
      rerender(<RoomPage client={client} />);
      expect(screen.getByRole('region', { name: '等待好友准备' })).toBe(waiting);
      expect(screen.getByRole('button', { name: '取消准备' })).toBe(ready);
      expect(ready.querySelector('.room-action-label')).toHaveAttribute('data-alternate', '准备');
      client.room = { ...client.room, members: [{ ...host!, ready: true }, { ...guest!, online: false }] };
      rerender(<RoomPage client={client} />);
      expect(screen.getByRole('region', { name: '等待好友重新连接' })).toBe(waiting);
      expect(ready).toBeDisabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('五子棋开局后接着显示等待区正在回看的聊天位置', () => {
    const client = playableClient('gomoku');
    const active = client.room!;
    client.room = { ...active, status: 'waiting' };
    const { rerender } = render(<RoomPage client={client} />);
    const history = screen.getByLabelText('房间消息记录');
    Object.defineProperties(history, { scrollHeight: { value: 600 }, clientHeight: { value: 200 } });
    history.scrollTop = 110;
    fireEvent.scroll(history);
    client.room = active;
    rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('房间消息记录').scrollTop).toBe(110);
  });

  it('在线点随座位保持，执子环与剩余时间一起换边，最后十秒使用告急状态', () => {
    const client = playableClient('gomoku');
    const state = createGomokuRoomState(0, 1000);
    client.game = { ...client.game!, view: { ...state, deadlineAtMs: 9000 } };
    const { rerender } = render(<RoomPage client={client} />);
    const seats = screen.getByRole('region', { name: '对局双方' });
    const [black, white] = seats.querySelectorAll('.gomoku-player');
    expect(black).toHaveAttribute('data-active');
    expect(seats.querySelectorAll('.gomoku-online')).toHaveLength(2);
    expect(black).toContainElement(screen.getByRole('timer'));
    expect(screen.getByRole('timer')).toHaveTextContent('剩余00:08');
    expect(screen.getByRole('timer')).toHaveAttribute('data-urgent');
    expect(black!.querySelector('.gomoku-turn-ring')).toHaveAttribute('data-urgent');
    expect(black!.querySelector('.gomoku-ring-remaining')).toHaveAttribute('stroke-dasharray', '8 120');
    client.game = { ...client.game!, view: { ...state, turn: 1 } };
    rerender(<RoomPage client={client} />);
    expect(black).not.toHaveAttribute('data-active');
    expect(white).toHaveAttribute('data-active');
    expect(white).toContainElement(screen.getByRole('timer'));
    expect(screen.getByRole('timer')).toHaveTextContent('剩余02:00');
    expect(screen.getByRole('timer')).not.toHaveAttribute('data-urgent');
    expect(black!.querySelector('.gomoku-turn-ring')).toBeNull();
    expect(white!.querySelector('.gomoku-ring-remaining')).toHaveAttribute('stroke-dasharray', '120 120');
    expect(white!.querySelector('.gomoku-turn-ring')).not.toHaveAttribute('data-urgent');

    client.room = { ...client.room!, status: 'paused', pauseReason: 'disconnect',
      members: client.room!.members.map(member => member.seat === 0 ? { ...member, online: false } : member) };
    rerender(<RoomPage client={client} />);
    expect(black!.querySelector('.gomoku-online')).toHaveAttribute('data-offline');
    expect(white!.querySelector('.gomoku-online')).not.toHaveAttribute('data-offline');
    expect(seats.querySelector('.gomoku-turn-ring')).toBeNull();
    expect(screen.getByRole('timer')).toHaveAttribute('title', '行棋计时已暂停');
  });

  it.each(['(max-width: 959px)', '(max-height: 300px)'])('跨过 %s 断点保留本手剩余时间与棋盘操作', (breakpoint) => {
    vi.useFakeTimers();
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', (query: string) => query === breakpoint ? media : new EventTarget());
    try {
      const client = playableClient('gomoku');
      client.game = { ...client.game!, view: createGomokuRoomState(0, 1000) };
      const { container } = render(<RoomPage client={client} />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(container.querySelector('.gomoku-ring-remaining')).toHaveAttribute('stroke-dasharray', '60 120');
      act(() => vi.advanceTimersByTime(52_000));
      expect(screen.getByRole('timer')).toHaveTextContent('00:08');
      act(() => { media.matches = true; media.dispatchEvent(new Event('change')); });
      expect(screen.getByRole('timer')).toHaveTextContent('00:08');
      expect(screen.getByRole('button', { name: '房间消息' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '认输' })).toBeEnabled();
      act(() => vi.advanceTimersByTime(2_000));
      act(() => { media.matches = false; media.dispatchEvent(new Event('change')); });
      expect(container.querySelector('.room-shell')).not.toHaveAttribute('data-mobile');
      expect(screen.getByRole('timer')).toHaveTextContent('00:06');
      expect(screen.getByRole('timer')).toHaveAttribute('data-urgent');
      expect(container.querySelector('.gomoku-ring-remaining')).toHaveAttribute('stroke-dasharray', '6 120');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('联机按实际棋面取胜率，打开记录、逐手回看和退出回看时保留三段并复用已看过的估计', async () => {
    const requests: Array<{ url: string; reply: (body: unknown) => void }> = [];
    const fetchOdds = vi.fn((url: string) => new Promise<Response>(resolve => {
      requests.push({ url, reply: body => resolve(Response.json(body)) });
    }));
    vi.stubGlobal('fetch', fetchOdds);
    try {
      const client = playableClient('gomoku');
      const positions = [createGomokuRoomState(1, 1000)];
      for (const [row, col] of [[7, 7], [8, 7], [7, 8]] as const) {
        const previous = positions.at(-1)!;
        const step = applyGomokuAction(previous, previous.turn, { type: 'place', row, col }, 1100);
        if (!step.ok) throw Error(step.error.message);
        positions.push(step.state as typeof previous);
      }
      client.game = { ...client.game!, view: positions[2]! };
      const view = render(<RoomPage client={client} />);
      const bar = (name = '预计胜率') => screen.getByRole('group', { name });
      const respond = async (ply: number, black: number, draw: number, white: number) => {
        const state = positions[ply]!;
        const position = state.board.map(cell => cell === null ? '.' : cell === state.blackPlayer ? 'b' : 'w').join('');
        await act(async () => requests.at(-1)!.reply({ position, rates: { black, draw, white } }));
      };
      expect(requests[0]!.url).toMatch(/gomoku\/odds\?ply=2$/);
      await respond(2, .52, .3, .18);
      const segment = bar().querySelector('[data-side="black"]');
      client.game = { ...client.game!, view: positions[3]! };
      view.rerender(<RoomPage client={client} />);
      expect(bar()).toHaveTextContent('黑胜 52%和棋 30%白胜 18%');
      await respond(3, .72, .21, .07);
      client.game = { ...client.game!, view: { ...positions[3], deadlineAtMs: 9999, undoRequest: { requestedBy: 1, count: 2 } } };
      view.rerender(<RoomPage client={client} />);
      fireEvent.click(screen.getByRole('button', { name: '记录 3 手' }));
      expect(bar().querySelector('[data-side="black"]')).toBe(segment);
      expect(bar()).toHaveTextContent('黑胜 72%和棋 21%白胜 7%');
      fireEvent.click(screen.getByRole('button', { name: /第 2 手，白棋/ }));
      expect(bar('第 2 手预计胜率')).toHaveTextContent('黑胜 52%和棋 30%白胜 18%');
      expect(fetchOdds).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole('button', { name: '第 1 手，黑棋 H8' }));
      const loading = bar('第 1 手预计胜率');
      expect(loading).toHaveAccessibleDescription('正在更新，当前显示第 2 手的评估');
      expect(loading.querySelector('[data-side="black"]')).toBe(segment);
      expect(loading).toHaveTextContent('黑胜 52%和棋 30%白胜 18%');
      fireEvent.click(screen.getByRole('button', { name: '退出回看' }));
      await respond(1, .334, .333, .333);
      expect(bar()).toHaveTextContent('黑胜 72%和棋 21%白胜 7%');
      fireEvent.click(screen.getByRole('button', { name: '第 1 手，黑棋 H8' }));
      expect(bar('第 1 手预计胜率')).toHaveTextContent('黑胜 34%和棋 33%白胜 33%');
      fireEvent.click(screen.getByRole('button', { name: '退出回看' }));
      client.room = { ...client.room!, status: 'finished' };
      client.game = { ...client.game!, status: 'finished', view: { ...positions[3], phase: 'finished', result: { type: 'win', winner: 0, reason: 'resign' } } };
      view.rerender(<RoomPage client={client} />);
      expect(bar('本局结果')).toHaveTextContent('黑胜 0%和棋 0%白胜 100%');
      expect(fetchOdds).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllGlobals(); }
  });

  it('临时旧服务缺少胜率接口时可重试，不加载本地模型', async () => {
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    const fetchOdds = vi.fn(async () => Response.json({ error: 'NOT_FOUND' }, { status: 404 }));
    vi.stubGlobal('fetch', fetchOdds);
    fetchOdds.mockImplementationOnce(async () => Response.json({ error: 'NOT_FOUND' }, { status: 404 }));
    fetchOdds.mockImplementationOnce(async () => Response.json({ position: '.'.repeat(225), rates: { black: .7, draw: .2, white: .1 } }));
    try {
      render(<RoomPage client={playableClient('gomoku')} />);
      fireEvent.click(await screen.findByRole('button', { name: '重试胜率评估' }));
      await waitFor(() => expect(screen.getByRole('group', { name: '预计胜率' })).toHaveTextContent('黑胜 70%和棋 20%白胜 10%'));
      expect(fetchOdds).toHaveBeenCalledTimes(2);
      expect(worker).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('历史棋面固定在所选前缀，对方落子时仍只读；回到实战或悔棋移除所选手后显示最新棋面', () => {
    const client = playableClient('gomoku');
    const initial = createGomokuRoomState(0, 1000);
    const positions: GomokuState[] = [initial];
    for (const [row, col] of [[7, 7], [8, 7], [9, 7], [10, 7]] as const) {
      const last = positions.at(-1)!;
      const step = applyGomokuAction(last, last.turn, { type: 'place', row, col }, 1000);
      if (!step.ok) throw Error(step.error.message);
      positions.push(step.state);
    }
    client.game = { ...client.game!, view: positions[2] };
    const { rerender } = render(<RoomPage client={client} />);
    const board = screen.getByRole('grid');
    const change = (n: number) => { client.game = { ...client.game!, version: client.game!.version + 1, view: positions[n] }; rerender(<RoomPage client={client} />); };
    expect(screen.getByRole('button', { name: '收起房间消息' })).toHaveAttribute('aria-expanded', 'true');
    const trigger = screen.getByRole('button', { name: '记录 2 手' });
    fireEvent.click(trigger);
    const record = screen.getByRole('region', { name: '落子记录' });
    expect(record.closest('.gomoku-record-dock')?.parentElement).toBe(board.closest('.gomoku-surface'));
    expect(record).not.toHaveClass('ui-dialog');
    const firstMove = within(record).getByRole('button', { name: '第 1 手，黑棋 H8' });
    firstMove.focus();
    fireEvent.click(firstMove);
    expect(firstMove).toHaveFocus();
    const controls = within(screen.getByRole('group', { name: '回看操作' }));
    expect(controls.getByRole('button', { name: '上一手' })).toBeDisabled();
    fireEvent.click(within(record).getByRole('button', { name: '关闭落子记录' }));
    expect(trigger).toHaveFocus();
    expect(record).toHaveAttribute('hidden');
    change(4);
    expect(board.querySelectorAll('.stone')).toHaveLength(1);
    expect(board.querySelector('.is-last')).toHaveAccessibleName(/H8/);
    fireEvent.click(controls.getByRole('button', { name: '下一手' }));
    expect(board.querySelectorAll('.stone')).toHaveLength(2);
    expect(record).toHaveAttribute('hidden');
    const empty = board.querySelector('[data-cell-index="0"]')!;
    fireEvent.click(empty); fireEvent.keyDown(empty, { key: 'Enter' });
    expect(client.submitGameAction).not.toHaveBeenCalled();
    fireEvent.click(controls.getByRole('button', { name: '退出回看' }));
    expect(screen.getByRole('grid')).toBe(board);
    expect(board.querySelectorAll('.stone')).toHaveLength(4);
    expect(trigger).toHaveFocus();
    expect(record).toHaveAttribute('hidden');
    fireEvent.click(trigger);
    expect(screen.getByRole('region', { name: '落子记录' })).toBe(record);
    const thirdMove = within(record).getByRole('button', { name: '第 3 手，黑棋 H6' });
    thirdMove.focus();
    fireEvent.click(thirdMove);
    change(2);
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('group', { name: '回看操作' })).not.toBeInTheDocument();
    expect(board.querySelectorAll('.stone')).toHaveLength(2);
  });

  it('双方看到各自可执行的悔棋操作，通过房间动作提交，认可前棋面保持不动', async () => {
    const client = playableClient('gomoku');
    client.submitGameAction = vi.fn().mockResolvedValue({ ok: true });
    const start = createGomokuRoomState(0, 1000);
    const step = applyGomokuAction(start, 0, { type: 'place', row: 7, col: 7 }, 1000);
    if (!step.ok) throw Error(step.error.message);
    client.game = { ...client.game!, view: step.state };
    const { rerender } = render(<RoomPage client={client} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '请求悔棋' })));
    expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'requestUndo' });
    expect(screen.getByRole('grid').querySelectorAll('.stone')).toHaveLength(1);
    client.game = { ...client.game!, view: { ...step.state, undoRequest: { requestedBy: 0, count: 1 } } };
    rerender(<RoomPage client={client} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '取消申请' })));
    expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'cancelUndo' });
    client.room = { ...client.room!, mySeat: 1 };
    rerender(<RoomPage client={client} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '同意悔棋' })));
    expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'respondUndo', accept: true });
  });

  it('五子棋窄屏切换消息保留棋盘、输入草稿和键盘焦点', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      const client = playableClient('gomoku');
      const { rerender } = render(<RoomPage client={client} />);
      const board = screen.getByRole('grid');
      const open = screen.getByRole('button', { name: '房间消息' });
      expect(board.querySelectorAll('[role="gridcell"]')).toHaveLength(225);
      expect(board.querySelectorAll('.gomoku-file')).toHaveLength(15);
      expect(board.querySelectorAll('.gomoku-rank')).toHaveLength(15);
      fireEvent.click(open);
      const close = screen.getByRole('button', { name: '返回房间' });
      expect(close).toHaveFocus();
      expect(board.closest('.room-main')).toHaveAttribute('inert');
      expect(board.closest('.room-main')).toHaveAttribute('aria-hidden', 'true');
      const field = screen.getByLabelText('发一条消息');
      expect(field.closest('details')).toBeNull();
      fireEvent.change(field, { target: { value: '这一步我再想想' } });
      client.messages = [{ roomId: client.room!.roomId, messageId: 'new', seat: 1, nickname: '好友', content: '棋'.repeat(100), sentAtMs: 1000 }];
      rerender(<RoomPage client={client} />);
      expect(screen.getByText('棋'.repeat(100))).toBeInTheDocument();
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(open).toHaveFocus();
      expect(open).not.toHaveAccessibleDescription('有未读消息');
      expect(screen.getByRole('grid')).toBe(board);
      expect(board.closest('.room-main')).not.toHaveAttribute('aria-hidden');
      expect(board.closest('.room-main')).not.toHaveAttribute('inert');
      client.messages = [...client.messages, { ...client.messages[0]!, messageId: 'next' }];
      client.messageToasts = [client.messages.at(-1)!];
      rerender(<RoomPage client={client} />);
      expect(open).toHaveAccessibleDescription('有未读消息');
      fireEvent.click(open);
      expect(screen.getByLabelText('发一条消息')).toBe(field);
      expect(field).toHaveValue('这一步我再想想');
      client.connection = 'offline';
      rerender(<RoomPage client={client} />);
      expect(screen.getByRole('button', { name: '重新连接' }).closest('[inert]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['gomoku', 'texas-holdem', 'reversi'] as const)('%s 桌面在同一入口开合消息并保留草稿与已挂载的列表', (gameId) => {
    render(<RoomPage client={playableClient(gameId)} />);
    const toggle = screen.getByRole('button', { name: '收起房间消息' });
    const rail = screen.getByRole('complementary', { name: '房间消息栏' });
    const field = within(rail).getByRole('textbox', { name: '发一条消息' });
    const list = within(rail).getByRole('log', { name: '房间消息记录' });
    field.focus();
    fireEvent.change(field, { target: { value: '草稿' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAccessibleName('展开房间消息');
    expect(rail).toHaveAttribute('inert');
    expect(rail).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('log', { name: '房间消息记录' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('收起房间消息');
    expect(rail).not.toHaveAttribute('inert');
    expect(within(rail).getByRole('log', { name: '房间消息记录' })).toBe(list);
    expect(field).toHaveValue('草稿');
  });

  it('德州扑克手机消息页保持牌桌与草稿，关闭后恢复焦点，离线时可直接重连', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      const client = playableClient('texas-holdem');
      const { rerender } = render(<RoomPage client={client} />);
      const table = screen.getByLabelText('德州扑克牌桌');
      const chat = screen.getByRole('button', { name: '房间消息' });
      expect(screen.queryByRole('log', { name: '房间消息记录' })).not.toBeInTheDocument();
      client.messages = [{ roomId: 'room', messageId: 'm1', seat: 1, nickname: '好友', content: '轮到你了', sentAtMs: 1000 }];
      client.messageToasts = [client.messages[0]!];
      rerender(<RoomPage client={client} />);
      expect(chat).toHaveAccessibleDescription('有未读消息');
      fireEvent.click(chat);
      expect(screen.getByRole('button', { name: '返回房间' })).toHaveFocus();
      expect(table.closest('.room-main')).toHaveAttribute('inert');
      expect(screen.getByRole('log', { name: '房间消息记录' })).toHaveTextContent('轮到你了');
      expect(screen.getByRole('button', { name: '快捷表情' })).toBeEnabled();
      expect(screen.getByRole('button', { name: '录制语音' })).toBeEnabled();

      const field = screen.getByRole('textbox', { name: '发一条消息' });
      fireEvent.change(field, { target: { value: '来下一手' } });
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(chat).toHaveFocus();
      expect(chat).not.toHaveAccessibleDescription('有未读消息');
      expect(screen.getByLabelText('德州扑克牌桌')).toBe(table);
      expect(table.closest('.room-main')).not.toHaveAttribute('inert');

      fireEvent.click(chat);
      expect(field).toHaveValue('来下一手');
      client.connection = 'offline';
      rerender(<RoomPage client={client} />);
      const retry = screen.getByRole('button', { name: '重新连接' });
      expect(retry.closest('[inert]')).toBeNull();
      fireEvent.click(retry);
      expect(client.reconnect).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('手机棋盘只预览本次停留时对手新发的两条消息，返回棋盘不会重播', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      const client = finishedClient('gomoku');
      const peer = (content: string) => ({ roomId: 'room', messageId: content, nickname: '好友', seat: 1 as const, content, sentAtMs: 1000 });
      client.messages = [peer('聊天历史')];
      client.messageToasts = [peer('进入前的消息')];
      const { rerender } = render(<RoomPage client={client} />);
      const preview = () => screen.getByRole('log', { name: '对手新消息' });
      expect(preview()).toBeEmptyDOMElement();
      client.messageToasts = [peer('👍'), peer('第二条'), peer('第一条')];
      rerender(<RoomPage client={client} />);
      expect(preview().children).toHaveLength(2);
      expect(within(preview()).getByText('第二条').parentElement).toHaveAttribute('data-slot', 'previous');
      expect(within(preview()).getByText('👍').parentElement).toHaveAttribute('data-slot', 'latest');
      fireEvent.click(screen.getByRole('button', { name: '房间消息' }));
      client.messageToasts = [peer('聊天页收到')];
      rerender(<RoomPage client={client} />);
      fireEvent.click(screen.getByRole('button', { name: '返回房间' }));
      expect(preview()).toBeEmptyDOMElement();
      client.messageToasts = [peer('再下一局？'), { ...peer('我发的'), seat: 0 }, { ...peer('另一房间'), roomId: 'other' }, peer('聊天页收到')];
      rerender(<RoomPage client={client} />);
      expect(preview()).toHaveTextContent(/^好友再下一局？$/);
      client.messageToasts = [];
      rerender(<RoomPage client={client} />);
      expect(preview()).toBeEmptyDOMElement();
      expect(screen.getByRole('button', { name: '房间消息' })).toHaveAccessibleDescription('有未读消息');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('手机棋盘按黑白排列，悔棋请求、应答与认输确认在原位操作', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 959px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      const client = playableClient('gomoku');
      client.submitGameAction = vi.fn().mockResolvedValue({ ok: true });
      const step = applyGomokuAction(createGomokuRoomState(1, 1000), 1, { type: 'place', row: 7, col: 7 }, 1000);
      if (!step.ok) throw Error(step.error.message);
      client.game = { ...client.game!, view: step.state };
      const { rerender } = render(<RoomPage client={client} />);
      const table = screen.getByLabelText('五子棋对局');
      const [away, home] = table.querySelectorAll<HTMLElement>('.gomoku-player');
      expect(away).toHaveTextContent('好友');
      expect(within(away!).getByRole('img')).toHaveAccessibleName(/黑方/);
      expect(home).toHaveTextContent('我你');
      expect(within(home!).getByRole('img')).toHaveAccessibleName(/白方/);
      expect(table).toHaveTextContent(/上一手.*黑.*H8/);
      expect(home).toContainElement(screen.getByRole('timer'));
      const bar = within(table.querySelector('footer')!);
      const button = (name: string) => bar.getByRole('button', { name });
      expect(button('请求悔棋')).toBeDisabled();
      client.room = { ...client.room!, mySeat: 1 };
      rerender(<RoomPage client={client} />);
      fireEvent.click(screen.getByRole('button', { name: '记录 1 手' }));
      fireEvent.click(screen.getByRole('button', { name: '第 1 手，黑棋 H8' }));
      expect(table).toHaveAttribute('data-review');
      expect(home).toContainElement(screen.getByRole('timer'));
      fireEvent.click(screen.getByRole('button', { name: '退出回看' }));
      expect(table).not.toHaveAttribute('data-review');
      await act(async () => fireEvent.click(button('请求悔棋')));
      expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'requestUndo' });
      client.game = { ...client.game!, view: { ...step.state, undoRequest: { requestedBy: 1, count: 1 } } };
      rerender(<RoomPage client={client} />);
      expect(button('撤回请求')).toBeEnabled();
      client.room = { ...client.room!, mySeat: 0 };
      rerender(<RoomPage client={client} />);
      expect(button('拒绝悔棋')).toBeEnabled();
      await act(async () => fireEvent.click(button('同意悔棋')));
      expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'respondUndo', accept: true });
      client.game = { ...client.game!, view: createGomokuRoomState(1, 1000) };
      rerender(<RoomPage client={client} />);
      expect(table.querySelectorAll('.gomoku-cell .stone')).toHaveLength(0);
      fireEvent.click(button('认输'));
      fireEvent.click(screen.getByRole('button', { name: '继续对局' }));
      expect(button('认输')).toHaveFocus();
      expect(client.submitGameAction).not.toHaveBeenCalledWith({ type: 'resign' });
      fireEvent.click(button('认输'));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: '确认认输' })));
      expect(client.submitGameAction).toHaveBeenLastCalledWith({ type: 'resign' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('输入法提交后应用字数限制，发送回执保留随后输入的草稿', async () => {
    const client = playableClient('gomoku');
    let acknowledge!: (value: CommandAck) => void;
    client.sendMessage = vi.fn(() => new Promise<CommandAck>((resolve) => { acknowledge = resolve; }));
    render(<RoomPage client={client} />);
    const input = screen.getByLabelText('发一条消息');
    const form = input.closest('form')!;
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '棋'.repeat(99) + 'luo' } });
    fireEvent.submit(form);
    expect(client.sendMessage).not.toHaveBeenCalled();
    expect(input).toHaveValue('棋'.repeat(99) + 'luo');
    fireEvent.compositionEnd(input, { target: { value: '棋'.repeat(99) + '落子' } });
    expect(input).toHaveValue('棋'.repeat(99) + '落');
    fireEvent.submit(form);
    expect(client.sendMessage).toHaveBeenCalledWith('棋'.repeat(99) + '落');
    fireEvent.change(input, { target: { value: '下一步' } });
    await act(async () => acknowledge({ ok: true }));
    expect(input).toHaveValue('下一步');
  });

  it('聊天新消息只跟随记录区，回看时不拉走当前位置', () => {
    const client = playableClient('quoridor');
    const { rerender } = render(<RoomPage client={client} />);
    const log = screen.getByLabelText('房间消息记录');
    const input = screen.getByLabelText('发一条消息');
    const first = { messageId: 'first', roomId: 'room', seat: 1 as const, nickname: '好友', content: '👍', sentAtMs: 1_000 };
    let contentHeight = 240;
    Object.defineProperties(log, { clientHeight: { value: 140 }, scrollHeight: { get: () => contentHeight } });
    client.messages = [first];
    rerender(<RoomPage client={client} />);
    expect(log.scrollTop).toBe(240);
    expect(screen.getByLabelText('发一条消息')).toBe(input);
    contentHeight = 265;
    client.messages = [{ ...first, messageId: 'replacement' }];
    rerender(<RoomPage client={client} />);
    expect(log.scrollTop).toBe(265);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    contentHeight = 310;
    client.messages = [...client.messages, { ...first, messageId: 'second', content: '👏' }];
    rerender(<RoomPage client={client} />);
    expect(screen.getByLabelText('房间消息记录')).toBe(log);
    expect(log).toHaveTextContent('👏');
    expect(log.scrollTop).toBe(0);
  });

  it('德州扑克多人等待区提示由房主开局', () => {
    const client = finishedClient('gomoku');
    client.room = { ...client.room!, gameId: 'texas-holdem', status: 'waiting' };
    client.game = null;
    render(<RoomPage client={client} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('等待准备与房主开局');
  });

  it('德州旧房间即使开启过建议，也不显示建议或发送评估请求', () => {
    const client = playableClient('texas-holdem');
    client.pokerCommand = vi.fn().mockResolvedValue({ ok: true });
    client.room = { ...client.room!, pokerAdviceEnabled: true };
    const { rerender } = render(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: /跟注 10/ })).toBeEnabled();
    expect(screen.queryByText(/行动建议|正在估算/)).toBeNull();
    expect(client.pokerCommand).not.toHaveBeenCalled();
    client.game = null;
    client.room = { ...client.room, status: 'waiting', mySeat: 1 };
    rerender(<RoomPage client={client} />);
    expect(screen.queryByText(/牌桌建议/)).toBeNull();
  });

  it('德州等待房统计真人和电脑，访客只能准备，不能管理电脑', () => {
    const client = playableClient('texas-holdem');
    client.game = null;
    client.room = { ...client.room!, status: 'waiting', mySeat: 1, botSeats: [{ seat: 7, level: 'hard' }] };
    render(<RoomPage client={client} />);
    expect(screen.getByText('/ 8')).toHaveTextContent('3 / 8');
    expect(screen.getByRole('region', { name: '房间成员' })).toHaveTextContent('困难');
    expect(screen.queryByRole('button', { name: /添加电脑|座位 .* 难度|移除座位/ })).toBeNull();
    expect(screen.getByRole('button', { name: '取消准备' })).toBeEnabled();
  });

  it('德州房主能配置独立电脑座位并与一位电脑开局', async ({ onTestFinished }) => {
    // jsdom does not implement modal dialogs. Keep the shim local to this case.
    const proto = HTMLDialogElement.prototype;
    const originals = { showModal: proto.showModal, close: proto.close };
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
    onTestFinished(() => { Object.assign(proto, originals); });
    const client = playableClient('texas-holdem');
    client.game = null;
    const human = client.room!.members.find(({ seat }) => seat === 0)!;
    client.room = { ...client.room!, status: 'waiting', members: [human], botSeats: [], pokerAdviceEnabled: false };
    client.creationNotice = '短时间内已多次建房';
    client.pokerCommand = vi.fn().mockResolvedValue({ ok: true });
    client.startRoom = vi.fn().mockResolvedValue({ ok: true });
    const { rerender } = render(<RoomPage client={client} />);
    const start = () => screen.getByRole('button', { name: '开始游戏' });
    expect(screen.getByText('短时间内已多次建房')).toHaveAttribute('role', 'status');
    expect(start()).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '座位 2 添加电脑' })));
    expect(client.pokerCommand).toHaveBeenLastCalledWith('poker:bot:set', { seat: 1, level: 'normal' });
    client.room = { ...client.room, botSeats: [{ seat: 1, level: 'normal' }] };
    rerender(<RoomPage client={client} />);
    expect(start()).toBeEnabled();
    const level = screen.getByRole('button', { name: '座位 2 难度，普通' });
    const remove = screen.getByRole('button', { name: '移除座位 2 的电脑' });
    expect(remove.parentElement).toBe(level.parentElement);
    fireEvent.click(level);
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /移除/ })).toBeNull();
    expect(screen.getByRole('button', { name: '普通' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '困难' })));
    expect(client.pokerCommand).toHaveBeenLastCalledWith('poker:bot:set', { seat: 1, level: 'hard' });
    expect(screen.queryByRole('checkbox', { name: '允许牌桌建议' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => fireEvent.click(remove));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.pokerCommand).toHaveBeenLastCalledWith('poker:bot:set', { seat: 1, level: null });
    await act(async () => fireEvent.click(start()));
    expect(client.startRoom).toHaveBeenCalledOnce();
  });

  it.each(['gomoku', 'connect-four', 'reversi', 'dots-and-boxes'] as const)('%s 先添加电脑，再选先手与难度并开局', async (gameId) => {
    const client = playableClient(gameId);
    client.room = { ...client.room!, gameId, status: 'waiting', members: [{ ...client.room!.members[0]!, ready: false }], boardBotSeats: [] };
    client.game = null;
    client.setBoardBot = vi.fn().mockResolvedValue({ ok: true });
    client.setReady = vi.fn().mockResolvedValue({ ok: true });
    client.startRoom = vi.fn().mockResolvedValue({ ok: true });
    const { rerender } = render(<RoomPage client={client} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '准备' })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '座位 2 添加电脑' })));
    expect(client.setBoardBot).toHaveBeenCalledExactlyOnceWith(1, 'easy');
    expect(client.startRoom).not.toHaveBeenCalled();
    client.room = { ...client.room, boardBotSeats: [{ seat: 1, level: 'easy' }] };
    rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '移除座位 2 的电脑' })).toBeEnabled();
    fireEvent.click(screen.getByText('电脑玩家'));
    expect(client.setBoardBot).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '移除座位 2 的电脑' })));
    expect(client.setBoardBot).toHaveBeenLastCalledWith(1, null);
    client.room = { ...client.room, boardBotSeats: [] };
    rerender(<RoomPage client={client} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '座位 2 添加电脑' })));
    client.room = { ...client.room, boardBotSeats: [{ seat: 1, level: 'easy' }] };
    rerender(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    expect(screen.getByRole('heading', { name: '开局设置' })).toHaveFocus();
    expect(client.setReady).not.toHaveBeenCalled();
    expect(client.startRoom).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: '轻松' })).toBeChecked();
    const hell = screen.queryByRole('radio', { name: '地狱' });
    expect(Boolean(hell)).toBe(gameId === 'gomoku');
    expect(screen.queryByText('首次开局 需加载模型')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: gameId === 'gomoku' || gameId === 'reversi' ? /执白/ : gameId === 'connect-four' ? /执红 后手/ : '电脑先手' }));
    if (hell) {
      expect(hell).not.toHaveAccessibleDescription();
      fireEvent.click(hell);
      expect(screen.getByText('首次开局 需加载模型')).toBeVisible();
      expect(hell).toHaveAccessibleDescription('首次开局 需加载模型');
      fireEvent.click(screen.getByRole('radio', { name: '认真' }));
      expect(screen.queryByText('首次开局 需加载模型')).not.toBeInTheDocument();
      expect(hell).not.toHaveAccessibleDescription();
    }
    fireEvent.click(screen.getByRole('radio', { name: gameId === 'gomoku' ? '地狱' : '认真' }));
    expect(screen.queryByText(/10 MB/)).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '开始对局' })));
    const level = gameId === 'gomoku' ? 'hell' : 'thoughtful';
    expect(client.startRoom).toHaveBeenCalledExactlyOnceWith({ starter: 'computer', level });
    client.room = { ...client.room, status: 'finished', boardBotSeats: [{ seat: 1, level }] };
    client.game = finishedClient(gameId).game;
    rerender(<RoomPage client={client} />);
    if (gameId === 'connect-four' || gameId === 'reversi' || gameId === 'dots-and-boxes') expect(screen.getByRole('group', { name: /电脑，.+，认真/ })).toBeVisible();
    else expect(screen.getByText('电脑玩家')).toBeVisible();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '再来一局' })));
    expect(client.requestRematch).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('取消人机开局设置不会发起开局，返回等待房时恢复焦点', () => {
    const client = playableClient('gomoku');
    client.room = { ...client.room!, status: 'waiting', members: client.room!.members.slice(0, 1), boardBotSeats: [{ seat: 1, level: 'easy' }] };
    client.game = null;
    render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    fireEvent.click(screen.getByRole('radio', { name: /执白/ }));
    fireEvent.click(screen.getByRole('button', { name: '返回等待房' }));
    expect(screen.getByRole('button', { name: '开始游戏' })).toHaveFocus();
    expect(client.startRoom).not.toHaveBeenCalled();
    expect(client.setReady).not.toHaveBeenCalled();
    expect(client.setBoardBot).not.toHaveBeenCalled();
    expect(within(screen.getByRole('region', { name: '等待开局' })).getByText('ABC234')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    expect(screen.getByRole('radio', { name: /执黑/ })).toBeChecked();
    fireEvent.keyDown(screen.getByRole('heading', { name: '开局设置' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: '开始游戏' })).toHaveFocus();
  });

  it('开局失败保留选择，电脑被移除时回到等待房', async () => {
    const client = playableClient('connect-four');
    const waiting = { ...client.room!, status: 'waiting' as const, members: client.room!.members.slice(0, 1) };
    client.room = { ...waiting, boardBotSeats: [{ seat: 1, level: 'easy' }] };
    client.game = null;
    let respond!: (result: CommandAck) => void;
    client.startRoom = vi.fn().mockImplementationOnce(() => new Promise<CommandAck>((resolve) => { respond = resolve; }))
      .mockResolvedValueOnce({ ok: true });
    const { rerender } = render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
    fireEvent.click(screen.getByRole('radio', { name: /执红 后手/ }));
    fireEvent.click(screen.getByRole('radio', { name: '认真' }));
    const form = screen.getByRole('form', { name: '开局设置' });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(client.startRoom).toHaveBeenCalledExactlyOnceWith({ starter: 'computer', level: 'thoughtful' });
    await act(async () => respond({ ok: false, error: {
      event: 'room:start', commandId: null, code: 'VERSION_CONFLICT', message: '房间已更新，请重试', retryable: true,
    } }));
    expect(screen.getByRole('radio', { name: /执红 后手/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: '认真' })).toBeChecked();
    expect(screen.getByRole('button', { name: '开始对局' })).toBeEnabled();
    await act(async () => fireEvent.submit(form));
    expect(client.startRoom).toHaveBeenCalledTimes(2);
    expect(client.startRoom).toHaveBeenLastCalledWith({ starter: 'computer', level: 'thoughtful' });
    client.room = { ...waiting, version: waiting.version + 1, boardBotSeats: [] };
    rerender(<RoomPage client={client} />);
    expect(screen.queryByRole('form', { name: '开局设置' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '等待开局' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '座位 2 添加电脑' })).toBeVisible();
  });

  it.each(['gomoku', 'connect-four', 'reversi', 'dots-and-boxes', 'texas-holdem', 'twenty-four'] as const)(
    '%s 单人从唯一开局入口进入练习，好友入座后使用联机准备', async (gameId) => {
      const client = playableClient(gameId);
      const [host, friend] = client.room!.members;
      const waiting = { ...client.room!, status: 'waiting' as const, version: 8, members: [{ ...host!, ready: false }] };
      client.room = { ...waiting, ...(gameId === 'texas-holdem' ? { botSeats: [{ seat: 1, level: 'hard' }] }
        : gameId === 'twenty-four' ? {} : { boardBotSeats: [{ seat: 1, level: 'easy' }] }) };
      client.game = null;
      client.setRoomPractice = vi.fn().mockResolvedValue({ ok: true });
      const onPractice = vi.fn();
      const { rerender } = render(<RoomPage client={client} onPractice={onPractice} />);
      expect(screen.queryByRole('button', { name: '继续本机对局' })).not.toBeInTheDocument();
      const start = gameId === 'twenty-four' ? '单人练习' : '开始游戏';
      await act(async () => fireEvent.click(screen.getByRole('button', { name: start })));
      expect(client.setRoomPractice).toHaveBeenCalledExactlyOnceWith('enter');
      expect(onPractice).toHaveBeenCalledExactlyOnceWith(gameId);
      expect(client.leaveRoom).not.toHaveBeenCalled();
      expect(client.startRoom).not.toHaveBeenCalled();
      client.room = { ...waiting, members: [...waiting.members, { ...friend!, ready: false }] };
      rerender(<RoomPage client={client} onPractice={onPractice} />);
      expect(screen.queryByRole('button', { name: '单人练习' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: gameId === 'texas-holdem' ? '等待其他成员准备' : '准备' })).toBeInTheDocument();
    },
  );

  it('练习进入失败保留等待房，确认中防止重复操作', async () => {
    const client = playableClient('gomoku');
    client.room = { ...client.room!, status: 'waiting', version: 8, members: client.room!.members.slice(0, 1),
      boardBotSeats: [{ seat: 1, level: 'easy' }] };
    client.game = null;
    let acknowledge!: (ack: CommandAck) => void;
    const outcome = new Promise<CommandAck>((resolve) => { acknowledge = resolve; });
    const error = { event: 'room:practice', commandId: null, code: 'VERSION_CONFLICT', message: '等待房已更新', retryable: true } as const;
    client.setRoomPractice = vi.fn().mockReturnValue(outcome);
    const onPractice = vi.fn();
    const { rerender } = render(<RoomPage client={client} onPractice={onPractice} />);
    const start = screen.getByRole('button', { name: '开始游戏' });
    fireEvent.click(start);
    fireEvent.click(start);
    expect(start).toBeDisabled();
    expect(client.setRoomPractice).toHaveBeenCalledExactlyOnceWith('enter');
    await act(async () => acknowledge({ ok: false, error }));
    client.error = error;
    rerender(<RoomPage client={client} onPractice={onPractice} />);
    expect(screen.getByRole('alert')).toHaveTextContent('等待房已更新');
    expect(start).toBeEnabled();
    expect(onPractice).not.toHaveBeenCalled();
    expect(client.leaveRoom).not.toHaveBeenCalled();
  });

  it('等待房练习标记占用原状态槽，锁定开局准备与配置并允许本人解除', async () => {
    const client = playableClient('texas-holdem');
    const [host, guest] = client.room!.members;
    client.room = { ...client.room!, status: 'waiting', practiceSeat: 0, botSeats: [{ seat: 3, level: 'hard' }] };
    client.game = null;
    client.setRoomPractice = vi.fn().mockResolvedValue({ ok: true });
    const { rerender } = render(<RoomPage client={client} />);
    expect(screen.getByText('本机对局中')).toBeVisible();
    expect(screen.getByRole('button', { name: '座位 4 难度，困难' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除座位 4 的电脑' })).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: '允许牌桌建议' })).toBeNull();
    const owner = client.room;
    client.room = { ...owner, mySeat: 1 };
    rerender(<RoomPage client={client} />);
    expect(screen.getByRole('button', { name: '等待对方返回' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '准备' })).not.toBeInTheDocument();
    client.room = owner;
    rerender(<RoomPage client={client} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '返回等待房' })));
    expect(client.setRoomPractice).toHaveBeenCalledExactlyOnceWith('exit');
    expect(client.leaveRoom).not.toHaveBeenCalled();
    client.room = { ...owner, practiceSeat: null };
    rerender(<RoomPage client={client} />);
    expect(screen.getByText(host!.nickname, { selector: '.waiting-name' })).toBeVisible();
    expect(screen.getByText(guest!.nickname, { selector: '.waiting-name' })).toBeVisible();
    expect(screen.getByRole('button', { name: '座位 4 难度，困难' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '移除座位 4 的电脑' })).toBeEnabled();
  });

  it('24 点独处时可进入单人练习，有好友入席时恢复双人准备', async () => {
    const client = playableClient('twenty-four');
    const [host, friend] = client.room!.members.map((member) => ({ ...member, ready: false }));
    client.room = { ...client.room!, status: 'waiting', version: 4, members: [host!] };
    client.game = null;
    client.setRoomPractice = vi.fn().mockResolvedValue({ ok: true });
    const onPractice = vi.fn();
    const { rerender } = render(<RoomPage client={client} onPractice={onPractice} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '单人练习' })));
    expect(client.setRoomPractice).toHaveBeenCalledExactlyOnceWith('enter');
    expect(onPractice).toHaveBeenCalledExactlyOnceWith('twenty-four');
    client.room = { ...client.room, version: 5, members: [host!, friend!] };
    rerender(<RoomPage client={client} onPractice={onPractice} />);
    expect(screen.queryByRole('button', { name: '单人练习' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '准备' })).toBeEnabled();
  });

  it('复赛按钮常驻显示双方同意人数，并支持本端同意与撤回', async () => {
    const requestRematch = vi.fn().mockResolvedValue({ ok: true });
    let acknowledge!: () => void;
    requestRematch.mockImplementationOnce(() => new Promise<void>((resolve) => { acknowledge = resolve; }));
    const rendered = render(<RoomPage client={finishedClient('gomoku', [false, false], requestRematch)} />);
    const initialButton = screen.getByRole('button', { name: /再来一局.*同意人数 0\/2/ });
    const rematchLabel = initialButton.querySelector('.room-action-label');
    expect(rematchLabel).toHaveAttribute('data-alternate', '已同意');
    expect(rematchLabel).toHaveTextContent('再来一局');
    expect(initialButton).toHaveAttribute('aria-pressed', 'false');
    initialButton.focus();
    fireEvent.click(initialButton);
    expect(initialButton).toBeEnabled();
    expect(initialButton).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(initialButton);
    expect(requestRematch).toHaveBeenCalledTimes(1);
    expect(requestRematch).toHaveBeenLastCalledWith(true);
    await act(async () => acknowledge());
    expect(initialButton).toHaveFocus();

    rendered.rerender(<RoomPage client={finishedClient('gomoku', [false, true], requestRematch)} />);
    expect(screen.getByRole('button', { name: /再来一局.*同意人数 1\/2/ })).toHaveAttribute('aria-pressed', 'false');

    rendered.rerender(<RoomPage client={finishedClient('gomoku', [true, false], requestRematch)} />);
    const readyButton = screen.getByRole('button', { name: /已同意再来一局.*同意人数 1\/2/ });
    expect(readyButton).toBe(initialButton);
    expect(rematchLabel).toHaveAttribute('data-alternate', '再来一局');
    expect(rematchLabel).toHaveTextContent('已同意');
    expect(readyButton).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(readyButton);
    await waitFor(() => expect(requestRematch).toHaveBeenLastCalledWith(false));
  });

  it('本端重连到仍暂停的 24 点房时按权威快照重锚并冻结题钟', () => {
    vi.useFakeTimers();
    const room = (status: RoomSnapshot['status'], serverTimeMs: number): RoomSnapshot => ({
      roomId: 'room', code: 'ABC234', gameId: 'twenty-four', status, version: 1,
      hostSeat: 0, mySeat: 0, pauseReason: status === 'paused' ? 'disconnect' : null,
      restartDeadlineMs: null, serverTimeMs,
      members: [
        { seat: 0, nickname: '我', ready: true, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
        { seat: 1, nickname: '好友', ready: true, rematchReady: false, online: status !== 'paused', disconnectedAtMs: status === 'paused' ? serverTimeMs : null, disconnectDeadlineMs: status === 'paused' ? serverTimeMs + 60_000 : null },
      ],
    });
    const game = (status: GameSnapshot['status'], serverTimeMs: number): GameSnapshot => ({
      roomId: 'room', gameId: 'twenty-four', status, version: 1, mySeat: 0,
      view: { ...base, deadlineAtMs: 31_000, serverNowMs: serverTimeMs }, serverTimeMs,
    });
    const client = (connection: GameHallClient['connection'], roomValue: RoomSnapshot, gameValue: GameSnapshot): GameHallClient => ({
      loading: false, connection, session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
      room: roomValue, game: gameValue, error: null, messages: [], messageToasts: [], clearError: vi.fn(), reconnect: vi.fn(),
      createRoom: vi.fn(), joinRoom: vi.fn(), startRoom: vi.fn(), reopenRoom: vi.fn(), returnToWaiting: vi.fn(), setRoomPractice: vi.fn(), pokerCommand: vi.fn(), setBoardBot: vi.fn(), pokerSnapshots: [], setReady: vi.fn(), leaveRoom: vi.fn(),
      submitGameAction: vi.fn(), requestRematch: vi.fn(), sendMessage: vi.fn(),
    }) as GameHallClient;

    const activeRoom = room('active', 1_000);
    const activeGame = game('active', 1_000);
    const rendered = render(<RoomPage client={client('online', activeRoom, activeGame)} />);
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByRole('timer')).toHaveAccessibleName('本题剩余 29 秒');

    rendered.rerender(<RoomPage client={client('offline', activeRoom, activeGame)} />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByRole('timer')).toHaveAccessibleName('本题剩余 29 秒');

    rendered.rerender(<RoomPage client={client('online', room('paused', 11_000), game('paused', 11_000))} />);
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('timer')).toHaveAccessibleName('本题剩余 20 秒');
  });

  it('分别复制完整邀请链接和六位房间码', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const room: RoomSnapshot = {
      roomId: 'room', code: 'ABC234', gameId: 'gomoku', status: 'waiting', version: 1,
      hostSeat: 0, mySeat: 0, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 1_000,
      members: [
        { seat: 0, nickname: '我', ready: false, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
      ],
    };
    const client = {
      loading: false, connection: 'online', session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
      room, game: null, error: null, messages: [], messageToasts: [], clearError: vi.fn(), reconnect: vi.fn(),
      createRoom: vi.fn(), joinRoom: vi.fn(), startRoom: vi.fn(), reopenRoom: vi.fn(), returnToWaiting: vi.fn(), setRoomPractice: vi.fn(), pokerCommand: vi.fn(), setBoardBot: vi.fn(), pokerSnapshots: [], setReady: vi.fn(), leaveRoom: vi.fn(),
      submitGameAction: vi.fn(), requestRematch: vi.fn(), sendMessage: vi.fn(),
    } as GameHallClient;

    render(<RoomPage client={client} />);
    const waitingCard = within(screen.getByRole('region', { name: '等待开局' }));
    const invite = waitingCard.getByRole('button', { name: '复制邀请链接' });
    const inviteLabel = invite.querySelector('.room-action-label');
    expect(inviteLabel).toHaveAttribute('data-alternate', '链接已复制');
    fireEvent.click(invite);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${window.location.pathname}?room=ABC234`));
    await waitFor(() => expect(inviteLabel).toHaveTextContent('链接已复制'));
    expect(inviteLabel).toHaveAttribute('data-alternate', '复制邀请链接');
    const code = waitingCard.getByRole('button', { name: '复制邀请码' });
    const codeLabel = code.querySelector('.room-action-label');
    expect(codeLabel).toHaveAttribute('data-alternate', '邀请码已复制');
    fireEvent.click(code);
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('ABC234'));
    await waitFor(() => expect(codeLabel).toHaveTextContent('邀请码已复制'));
  });

  it('品牌与离开按钮复用同一确认流程，并支持 Escape 与焦点恢复', async () => {
    const room: RoomSnapshot = {
      roomId: 'room', code: 'ABC234', gameId: 'gomoku', status: 'waiting', version: 1,
      hostSeat: 0, mySeat: 0, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 1_000,
      members: [{ seat: 0, nickname: '我', ready: false, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null }],
    };
    const leaveRoom = vi.fn().mockResolvedValue({ ok: true });
    const client = {
      loading: false, connection: 'online', session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
      room, game: null, error: null, messages: [], messageToasts: [], clearError: vi.fn(), reconnect: vi.fn(),
      createRoom: vi.fn(), joinRoom: vi.fn(), startRoom: vi.fn(), reopenRoom: vi.fn(), returnToWaiting: vi.fn(), setRoomPractice: vi.fn(), pokerCommand: vi.fn(), setBoardBot: vi.fn(), pokerSnapshots: [], setReady: vi.fn(), leaveRoom,
      submitGameAction: vi.fn(), requestRematch: vi.fn(), sendMessage: vi.fn(),
    } as GameHallClient;

    render(<RoomPage client={client} />);
    const brand = screen.getByRole('button', { name: 'GameHall，离开房间' });
    fireEvent.click(brand);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('确认离开房间');
    const close = screen.getByRole('button', { name: '关闭确认窗口' });
    close.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: '确认离开' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(brand).toHaveFocus();

    fireEvent.click(within(openOptions().dialog).getByRole('button', { name: '离开房间' }));
    fireEvent.click(screen.getByRole('button', { name: '确认离开' }));
    await waitFor(() => expect(leaveRoom).toHaveBeenCalledTimes(1));
  });

  it('确认提交等待期间 Tab 留在禁用按钮的对话框内，Escape 不提前关闭', async () => {
    let resolveLeave!: (value: { ok: true }) => void;
    const leaveRoom = vi.fn(() => new Promise<{ ok: true }>((resolve) => { resolveLeave = resolve; }));
    const client = playableClient('gomoku');
    client.returnToWaiting = leaveRoom;
    const rendered = render(<RoomPage client={client} />);
    const trigger = screen.getByRole('button', { name: '返回等待房' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '确认返回等待房' }));
    const dialog = screen.getByRole('alertdialog');
    expect(leaveRoom).toHaveBeenCalledTimes(1);
    expect(dialog.querySelectorAll('button:not(:disabled)')).toHaveLength(0);
    expect(dialog).toHaveFocus();
    screen.getByRole('heading', { level: 1 }).focus();
    expect(dialog).not.toHaveFocus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog).toBeInTheDocument();
    await act(async () => resolveLeave({ ok: true }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    rendered.unmount();
  });

  it('认输只提交 resign，并支持八个快捷表情和 100 字自定义消息', async () => {
    const room: RoomSnapshot = {
      roomId: 'room', code: 'ABC234', gameId: 'gomoku', status: 'active', version: 3,
      hostSeat: 0, mySeat: 0, pauseReason: null, restartDeadlineMs: null, serverTimeMs: 1_000,
      members: [
        { seat: 0, nickname: '我', ready: true, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
        { seat: 1, nickname: '好友', ready: true, rematchReady: false, online: true, disconnectedAtMs: null, disconnectDeadlineMs: null },
      ],
    };
    const submitGameAction = vi.fn().mockResolvedValue({ ok: true });
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const client = {
      loading: false, connection: 'online', session: { sessionId: 'session', socketProof: 'A'.repeat(43), reconnectableRoomCode: null },
      room, game: null, error: null, messages: [], messageToasts: [], clearError: vi.fn(), reconnect: vi.fn(),
      createRoom: vi.fn(), joinRoom: vi.fn(), startRoom: vi.fn(), reopenRoom: vi.fn(), returnToWaiting: vi.fn(), setRoomPractice: vi.fn(), pokerCommand: vi.fn(), setBoardBot: vi.fn(), pokerSnapshots: [], setReady: vi.fn(), leaveRoom: vi.fn(),
      submitGameAction, requestRematch: vi.fn(), sendMessage,
    } as GameHallClient;

    render(<RoomPage client={client} />);
    fireEvent.click(screen.getByRole('button', { name: '快捷表情' }));
    expect(screen.getAllByRole('button', { name: /发送 [👍👏😄🤔🔥🎉😮😭]/u })).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: '认输' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('你仍会留在房间查看结算');
    fireEvent.click(screen.getByRole('button', { name: '确认认输' }));
    await waitFor(() => expect(submitGameAction).toHaveBeenCalledWith({ type: 'resign' }));

    const reaction = screen.getByRole('button', { name: '快捷表情' });
    if (reaction.getAttribute('aria-expanded') === 'false') fireEvent.click(reaction);
    fireEvent.click(screen.getByRole('button', { name: '发送 🎉' }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('🎉'));
    const input = screen.getByLabelText('发一条消息');
    fireEvent.change(input, { target: { value: '棋'.repeat(101) } });
    expect(screen.getByText('100 / 100', { selector: '.room-message-count' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('棋'.repeat(100)));
  });
});
