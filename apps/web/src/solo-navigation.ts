import type { BoardBotLevel, RoomSnapshot } from '@gamehall/protocol';
import type { Ref } from 'react';
import type { PokerPracticeConfig } from './poker-practice';
import { pokerPracticeCounts } from './poker-practice';
import type { SoloGameId } from './solo-ai';
export type PracticeGameId = SoloGameId | 'twenty-four' | 'sokoban' | 'lights-out' | 'texas-holdem';
export type RoomPracticeGameId = Exclude<PracticeGameId, 'sokoban' | 'lights-out'>;

export type PracticeControls = {
  onExit: () => void;
  inviteCode?: string | undefined;
  returning?: boolean | undefined;
  prepareExitRef?: Ref<() => void> | undefined;
  resumeUnfinishedOnly?: boolean | undefined;
};

export type RoomPracticeBinding = {
  roomId: string;
  code: string;
  enteredVersion: number;
  boardLevel?: BoardBotLevel | undefined;
  pokerConfig?: PokerPracticeConfig | undefined;
};

export type PracticeAddress = {
  gameId: PracticeGameId | null;
  waiting: boolean;
  room?: RoomPracticeBinding | undefined;
  fromLocalWaiting?: boolean | undefined;
};

const practiceEntryKey = '__gamehallPracticeEntryV1';

export function practiceFromSearch(search: string): PracticeGameId | null {
  const value = new URLSearchParams(search).get('practice');
  return value === 'connect-four' || value === 'reversi' || value === 'dots-and-boxes' || value === 'gomoku' || value === 'twenty-four' || value === 'sokoban' || value === 'lights-out' || value === 'texas-holdem' ? value : null;
}

export function isRoomPracticeGame(gameId: PracticeGameId): gameId is RoomPracticeGameId {
  return gameId !== 'sokoban' && gameId !== 'lights-out';
}

export function practiceBinding(room: RoomSnapshot): RoomPracticeBinding {
  const bots = [...(room.botSeats ?? [])].sort((a, b) => a.seat - b.seat);
  const count = pokerPracticeCounts.find((value) => value === bots.length);
  const levels = bots.map(({ level }) => level);
  const [first] = levels;
  const difficulty = first && levels.every((level) => level === first) ? first : 'mixed';
  return { roomId: room.roomId, code: room.code, enteredVersion: room.version + (room.practiceSeat == null ? 1 : 0),
    boardLevel: room.boardBotSeats?.[0]?.level,
    pokerConfig: count === undefined ? undefined : { count, difficulty, botLevels: levels, advice: Boolean(room.pokerAdviceEnabled) },
  };
}

type PracticeEntry = PracticeAddress & { pushed?: boolean };

function readPracticeEntry(): PracticeEntry | null {
  const state = window.history.state as Record<string, unknown> | null;
  const entry = state?.[practiceEntryKey] as PracticeEntry | undefined;
  return entry && entry.gameId === practiceFromSearch(window.location.search) ? entry : null;
}

export function readPracticeAddress(): PracticeAddress {
  const gameId = practiceFromSearch(window.location.search);
  const entry = readPracticeEntry();
  const room = entry?.room;
  return { gameId, waiting: Boolean(gameId && isRoomPracticeGame(gameId) && entry?.waiting),
    room: gameId && isRoomPracticeGame(gameId) && typeof room?.roomId === 'string' && /^[A-Z2-9]{6}$/.test(room.code)
      && Number.isSafeInteger(room.enteredVersion) ? room : undefined,
    fromLocalWaiting: entry?.fromLocalWaiting === true,
  };
}

function addressWithPractice(gameId: PracticeGameId | null): string {
  const url = new URL(window.location.href);
  if (gameId) url.searchParams.set('practice', gameId);
  else url.searchParams.delete('practice');
  return `${url.pathname}${url.search}${url.hash}`;
}

function writePracticeAddress(address: PracticeAddress, push: boolean): void {
  const prior = window.history.state as unknown;
  const state: Record<string, unknown> = prior !== null && typeof prior === 'object' && !Array.isArray(prior)
    ? { ...prior } : prior == null ? {} : { previousState: prior };
  if (address.gameId) state[practiceEntryKey] = { ...address, pushed: push };
  else delete state[practiceEntryKey];
  const url = addressWithPractice(address.gameId);
  if (push) window.history.pushState(state, '', url);
  else window.history.replaceState(state, '', url);
}

export function pushPracticeAddress(gameId: PracticeGameId, room?: RoomPracticeBinding, fromLocalWaiting = false): void {
  writePracticeAddress({ gameId, waiting: false, room, fromLocalWaiting }, true);
}

export function replacePracticeAddress(gameId: PracticeGameId | null, waiting = false): PracticeAddress {
  const address = { gameId, waiting };
  writePracticeAddress(address, false);
  return address;
}

export function leavePracticeAddress(): 'back' | 'replace' {
  const entry = readPracticeEntry();
  if ((entry?.pushed || (entry && entry.pushed === undefined)) && entry.gameId && window.history.length > 1) {
    window.history.back();
    return 'back';
  }
  replacePracticeAddress(null);
  return 'replace';
}
