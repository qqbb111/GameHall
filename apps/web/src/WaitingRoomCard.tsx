import { UserRound } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import type { RoomSnapshot } from '@gamehall/protocol';
import { GameArtwork } from './GameArtwork';
import bowls from './assets/gomoku/stone-bowls.webp';

export function WaitingRoomCard({ room, multiplayer, title, headingRef, invite, action }: {
  room: RoomSnapshot;
  multiplayer: boolean;
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  invite: ReactNode;
  action: ReactNode;
}) {
  const note = room.members.length < 2 ? '把邀请链接发给好友，一起对弈。'
    : room.members.some(member => !member.online) ? '好友暂时离线，座位会保留。'
    : multiplayer ? '成员准备且在线后，由房主开局。' : '双方点击准备后立即开局。';
  return <section className="waiting-panel" aria-labelledby="waiting-title" data-multiplayer={multiplayer || undefined}>
    <div className="waiting-art" aria-hidden="true">
      {room.gameId === 'gomoku' ? <>
        <span className="waiting-bowl" style={{ backgroundImage: `url(${bowls})` }} />
        <div className="waiting-board"><div className="waiting-board-grid"><i /><i /><i /><i /><i /></div></div>
        <span className="waiting-bowl is-light" style={{ backgroundImage: `url(${bowls})` }} />
      </> : <GameArtwork kind={room.gameId} />}
    </div>
    <div className="waiting-intro" role="status">
      <h1 id="waiting-title" ref={headingRef} tabIndex={-1}>{title}</h1>
      <p>{note}</p>
    </div>
    {invite}
    <div className="waiting-seats" aria-label="房间成员">
      {(multiplayer ? [0, 1, 2, 3] : [0, 1]).map(seat => {
        const member = room.members.find(item => item.seat === seat);
        const mine = room.mySeat === seat;
        const host = multiplayer && room.hostSeat === seat;
        const online = !!member?.online;
        const state = !member ? 'empty' : !online ? 'offline' : member.ready ? 'ready' : 'online';
        const label = !member ? '好友待入席' : host ? online ? '房主' : '房主已离线' : !online ? '暂时离线' : member.ready ? '已准备' : '未准备';
        return <div className="waiting-seat" data-state={state} key={seat}>
          <span className="waiting-avatar" aria-hidden="true">{member ? Array.from(member.nickname)[0] : <UserRound size={18} />}<i /></span>
          <div className="waiting-seat-copy">
            <div className="waiting-seat-title">
              <span className="waiting-name" tabIndex={member ? 0 : undefined}>{member?.nickname ?? '空座位'}</span>
              {member && <span className="waiting-name-tip" aria-hidden="true">{member.nickname}</span>}
              {mine && <span className="waiting-self">你</span>}
            </div>
            <span className="waiting-member-state">{label}</span>
          </div>
        </div>;
      })}
    </div>
    {action}
  </section>;
}
