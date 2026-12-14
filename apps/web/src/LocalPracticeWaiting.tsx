import { BrandMark } from './BrandMark';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';
import { WaitingRoomCard } from './WaitingRoomCard';
import { gameNames } from './games';
import type { RoomPracticeGameId } from './solo-navigation';

export function LocalPracticeWaiting({ gameId, onStart, onLeave }: { gameId: RoomPracticeGameId; onStart: () => void; onLeave: () => void }) {
  return <div className="room-shell friend-room room-status-waiting local-practice-waiting cloud-waiting" data-desktop-chat-closed="true">
    <RoomHeader className="room-topbar friend-room-topbar" titleClass="room-topbar-left" actionsClass="room-utilities"
      title={<span className="brand"><BrandMark /><strong>GameHall</strong></span>}
      actions={<RoomOptions gameId={gameId} practice canLeave onLeave={onLeave} />} />
    <main className="room-layout"><div className="room-main">
      <WaitingRoomCard gameId={gameId} title={gameNames[gameId] + ' · 本机等待房'}
        action={<button className="ui-button ready-button" type="button" onClick={onStart}>
          {gameId === 'twenty-four' ? '单人练习' : '开始游戏'}
        </button>} />
    </div></main>
  </div>;
}
