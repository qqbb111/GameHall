import type { RoomMessage } from '@gamehall/protocol';
import { messageSummary } from './room-message-preview';

export function RoomMessagePreview({ notices }: { notices: RoomMessage[] }) {
  return <div className="room-message-previews" role="log" aria-label="对手新消息" aria-relevant="additions">
    {notices.map((message, index) => <article className="room-message-preview-toast" data-slot={index === 0 ? 'latest' : 'previous'} key={message.messageId}>
      <strong>{message.nickname}</strong><p>{messageSummary(message)}</p>
    </article>)}
  </div>;
}
