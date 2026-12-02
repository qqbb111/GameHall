import type { RoomMessage } from '@gamehall/protocol';

export const noticeDuration = 5_000;

export function messageSummary(message: RoomMessage): string {
  return message.voice ? `语音消息 · ${Math.ceil(message.voice.durationMs / 1_000)} 秒` : message.content;
}
