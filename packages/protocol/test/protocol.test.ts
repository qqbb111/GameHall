import { describe, expect, it } from 'vitest';
import { createRoomSchema, gameActionSchema, roomMessageSchema, startRoomSchema, reopenRoomSchema, returnToWaitingSchema, roomPracticeSchema, syncRoomSchema, setBoardBotSchema, setPokerBotSchema, setPokerAdviceSchema, pokerAdviceSchema, pokerRestartSchema } from '../src';

describe('shared realtime protocol', () => {
  it('strictly bounds versioned poker settings and excludes caller-provided advice seats', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    for (const level of ['easy', 'normal', 'hard', null]) expect(setPokerBotSchema.safeParse({ ...base, seat: 7, level }).success).toBe(true);
    expect(setPokerBotSchema.safeParse({ ...base, seat: 8, level: 'easy' }).success).toBe(false);
    expect(setPokerBotSchema.safeParse({ ...base, seat: 2, level: 'mixed' }).success).toBe(false);
    expect(setPokerAdviceSchema.safeParse({ ...base, enabled: true }).success).toBe(true);
    expect(setPokerAdviceSchema.safeParse({ ...base, expectedVersion: -1, enabled: true }).success).toBe(false);
    expect(pokerAdviceSchema.safeParse({ ...base, seat: 1 }).success).toBe(false);
  });
  it('accepts only versioned board computer settings on the two board seats', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    for (const level of ['easy', 'thoughtful', 'hell', null]) expect(setBoardBotSchema.safeParse({ ...base, seat: 1, level }).success).toBe(true);
    expect(setBoardBotSchema.safeParse({ ...base, seat: 2, level: 'easy' }).success).toBe(false);
    expect(setBoardBotSchema.safeParse({ ...base, seat: 1, level: 'normal' }).success).toBe(false);
    expect(setBoardBotSchema.safeParse({ ...base, seat: 1, level: 'easy', turn: 1 }).success).toBe(false);
  });
  it('binds restart requests to a round or proposal and forbids a caller-supplied voter', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    const proposalId = '00000000-0000-4000-8000-000000000003';
    expect(pokerRestartSchema.safeParse({ ...base, action: 'propose', round: 2 }).success).toBe(true);
    expect(pokerRestartSchema.safeParse({ ...base, action: 'propose', round: 0 }).success).toBe(false);
    expect(pokerRestartSchema.safeParse({ ...base, action: 'propose', round: 2, proposalId }).success).toBe(false);
    for (const action of ['approve', 'reject', 'cancel']) {
      expect(pokerRestartSchema.safeParse({ ...base, action, proposalId }).success).toBe(true);
      expect(pokerRestartSchema.safeParse({ ...base, action, proposalId: 'expired' }).success).toBe(false);
      expect(pokerRestartSchema.safeParse({ ...base, action, proposalId, seat: 1 }).success).toBe(false);
    }
  });
  it('accepts a strict board opening only on the start command', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    const boardSetup = { starter: 'computer', level: 'hell' };
    expect(startRoomSchema.safeParse({ ...base, boardSetup }).success).toBe(true);
    expect(startRoomSchema.safeParse({ ...base, boardSetup: { ...boardSetup, starter: 1 } }).success).toBe(false);
    expect(startRoomSchema.safeParse({ ...base, boardSetup: { ...boardSetup, seat: 1 } }).success).toBe(false);
    expect(reopenRoomSchema.safeParse({ ...base, boardSetup }).success).toBe(false);
    expect(pokerAdviceSchema.safeParse({ ...base, boardSetup }).success).toBe(false);
    expect(setPokerBotSchema.safeParse({ ...base, seat: 1, level: 'easy', boardSetup }).success).toBe(false);
  });
  it('binds waiting and practice transitions to a room version and derives the practice seat on the server', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    expect(returnToWaitingSchema.safeParse(base).success).toBe(true);
    expect(returnToWaitingSchema.safeParse({ ...base, expectedVersion: 0.5 }).success).toBe(false);
    expect(returnToWaitingSchema.safeParse({ ...base, action: 'exit' }).success).toBe(false);
    for (const action of ['enter', 'exit']) expect(roomPracticeSchema.safeParse({ ...base, action }).success).toBe(true);
    expect(roomPracticeSchema.safeParse(base).success).toBe(false);
    expect(roomPracticeSchema.safeParse({ ...base, action: 'enter', seat: 0 }).success).toBe(false);
    expect(roomPracticeSchema.safeParse({ ...base, roomId: 'other', action: 'exit' }).success).toBe(false);
  });
  it('璀璨宝石命令必须有版本与 UUID，支付和牌来源严格有界', () => {
    const base = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002', expectedVersion: 8 };
    for (const schema of [startRoomSchema, reopenRoomSchema]) {
      expect(schema.safeParse(base).success).toBe(true);
      expect(schema.safeParse({ ...base, expectedVersion: -1 }).success).toBe(false);
      expect(schema.safeParse({ ...base, unexpected: true }).success).toBe(false);
    }
    const payment = { white: 0, blue: 0, green: 0, red: 0, black: 0, gold: 2 };
    const command = { actionId: base.commandId, roomId: base.roomId, expectedVersion: 8 };
    expect(gameActionSchema.safeParse({ ...command, action: { type: 'purchase', source: { kind: 'reserved', cardId: 'L1-01' }, payment } }).success).toBe(true);
    for (const action of [
      { type: 'purchase', source: { kind: 'deck', tier: 1 }, payment },
      { type: 'reserve', source: { kind: 'reserved', cardId: 'L1-01' } },
      { type: 'takeTokens', colors: [] }, { type: 'takeTokens', colors: ['gold'] },
      { type: 'returnTokens', tokens: { ...payment, gold: 1.5 } },
      { type: 'returnTokens', tokens: { ...payment, gold: 11 } },
    ]) expect(gameActionSchema.safeParse({ ...command, action }).success).toBe(false);
  });
  it('允许复杂可见字素通过传输层并交给服务端做字素校验', () => {
    expect(createRoomSchema.safeParse({
      commandId: '00000000-0000-4000-8000-000000000001',
      nickname: '👨‍👩‍👧‍👦棋手',
      gameId: 'gomoku',
    }).success).toBe(true);
  });

  it('游戏动作只接受有界的浅层联合类型', () => {
    const base = {
      actionId: '00000000-0000-4000-8000-000000000002',
      roomId: '00000000-0000-4000-8000-000000000003',
      expectedVersion: 1,
    };
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'place', row: 7, col: 7 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'submit', expression: '1'.repeat(129) } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'place', row: 7, col: 7, nested: [[[[]]]] } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'raise', amount: 40 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'raise', amount: 8_000 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'raise', amount: 8_001 } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'allIn' } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'readyNextHand' } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'drop', col: 6 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'requestUndo' } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'respondUndo', accept: true } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'respondUndo', accept: 'yes' } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'requestUndo', count: 20 } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'drop', col: 7 } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'drop', col: 0, extra: [] } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'placeDisc', row: 7, col: 7 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'placeDisc', row: 8, col: 0 } }).success).toBe(false);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'drawEdge', orientation: 'V', row: 2, col: 3 } }).success).toBe(true);
    expect(gameActionSchema.safeParse({ ...base, action: { type: 'drawEdge', orientation: 'V', row: 4, col: 3 } }).success).toBe(false);
  });

  it('房间消息传输必须携带 UUID 且保持有界', () => {
    const base = {
      messageId: '00000000-0000-4000-8000-000000000004',
      roomId: '00000000-0000-4000-8000-000000000003',
    };
    expect(roomMessageSchema.safeParse({ ...base, content: '今晚再来一局' }).success).toBe(true);
    expect(roomMessageSchema.safeParse({ ...base, content: '' }).success).toBe(false);
    expect(roomMessageSchema.safeParse({ ...base, content: '棋'.repeat(2001) }).success).toBe(false);
  });

  it('房间同步只接受 UUID 与明确房间，不接受额外字段', () => {
    const payload = { commandId: '00000000-0000-4000-8000-000000000001', roomId: '00000000-0000-4000-8000-000000000002' };
    expect(syncRoomSchema.safeParse(payload).success).toBe(true);
    expect(syncRoomSchema.safeParse({ ...payload, roomId: 'anything' }).success).toBe(false);
    expect(syncRoomSchema.safeParse({ ...payload, action: { type: 'drop', col: 0 } }).success).toBe(false);
  });
});
