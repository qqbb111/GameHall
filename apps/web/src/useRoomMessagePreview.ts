import { useLayoutEffect, useRef, useState } from 'react';
import type { RoomMessage } from '@gamehall/protocol';

export function useRoomMessagePreview(roomId: string, mySeat: number | undefined, chatOpen: boolean, incoming: readonly RoomMessage[]) {
  const seen = useRef({ roomId, ids: new Set(incoming.map(({ messageId }) => messageId)) });
  const [state, setState] = useState<{ roomId: string; unread: boolean; notices: RoomMessage[] }>({ roomId, unread: false, notices: [] });
  useLayoutEffect(() => {
    if (seen.current.roomId !== roomId) seen.current = { roomId, ids: new Set() };
    const active = incoming.filter((message) => message.roomId === roomId && !(message.isMine ?? message.seat === mySeat));
    const fresh = active.filter((message) => !seen.current.ids.has(message.messageId));
    for (const { messageId } of active) seen.current.ids.add(messageId);
    while (seen.current.ids.size > 20) seen.current.ids.delete(seen.current.ids.keys().next().value!);
    setState((previous) => {
      const sameRoom = previous.roomId === roomId;
      const unread = !chatOpen && (fresh.length > 0 || (sameRoom && previous.unread));
      const notices = chatOpen ? [] : active.filter((message) => fresh.includes(message) || (sameRoom && previous.notices.includes(message))).slice(0, 2);
      if (sameRoom && previous.unread === unread && previous.notices.length === notices.length && previous.notices.every((message, index) => message === notices[index])) return previous;
      return { roomId, unread, notices };
    });
  }, [chatOpen, incoming, mySeat, roomId]);
  const visible = !chatOpen && state.roomId === roomId;
  return { notices: visible ? state.notices : [], unread: visible && state.unread };
}
