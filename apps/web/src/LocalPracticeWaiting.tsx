import { BrandMark } from './BrandMark';
import { RoomHeader } from './RoomHeader';
import { RoomOptions } from './RoomOptions';
import { WaitingRoomArtwork } from './WaitingRoomCard';
import { PokerWaitingRoom } from './PokerWaitingRoom';
import { gameNames } from './games';
import type { RoomPracticeGameId } from './solo-navigation';

export function LocalPracticeWaiting({ gameId, onStart, onLeave }: { gameId: RoomPracticeGameId; onStart: () => void; onLeave: () => void }) {
  const poker = gameId === 'texas-holdem';
  return <div className={`room-shell friend-room room-status-waiting local-practice-waiting ${poker ? 'poker-waiting' : ''}`} data-desktop-chat-closed="true">
    <RoomHeader className="room-topbar friend-room-topbar" titleClass="room-topbar-left" actionsClass="room-utilities"
      title={<span className="brand"><BrandMark /><strong>GameHall</strong></span>}
      actions={<RoomOptions gameId={gameId} practice canLeave onLeave={onLeave} />} />
    <main className="room-layout"><div className="room-main">
      {poker ? <PokerWaitingRoom title="德州扑克 · 本机等待房"
        action={<button className="ui-button ready-button" type="button" onClick={onStart}>开始游戏</button>} />
      : <section className="waiting-panel" aria-labelledby="local-practice-title">
        <WaitingRoomArtwork gameId={gameId} />
        <div className="waiting-intro"><h1 tabIndex={-1} id="local-practice-title">{gameNames[gameId]} · 本机等待房</h1></div>
        <div className="waiting-actions"><button className="ui-button ready-button" type="button" onClick={onStart}>
          {gameId === 'twenty-four' ? '单人练习' : '开始游戏'}
        </button></div>
      </section>}
    </div></main>
  </div>;
}
