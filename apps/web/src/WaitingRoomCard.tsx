import { Bot, UserRound } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { supportsBoardBots, type GameId, type RoomSnapshot } from '@gamehall/protocol';
import { GameArtwork } from './GameArtwork';
import bowls from './assets/gomoku/stone-bowls.webp';
import { PokerWaitingRoom, type PokerWaitingControls } from './PokerWaitingRoom';

export function WaitingRoomArtwork({ gameId }: { gameId: GameId }) {
  return <div className="waiting-art" aria-hidden="true">
    {gameId === 'gomoku' ? <>
      <span className="waiting-bowl" style={{ backgroundImage: `url(${bowls})` }} />
      <div className="waiting-board"><div className="waiting-board-grid"><i /><i /><i /><i /><i /></div></div>
      <span className="waiting-bowl is-light" style={{ backgroundImage: `url(${bowls})` }} />
    </> : <GameArtwork kind={gameId} />}
  </div>;
}

export function WaitingRoomCard({ room, multiplayer, title, headingRef, invite, action, pokerControls, boardControls, creationNotice, codeCopied }: {
  room: RoomSnapshot;
  multiplayer: boolean;
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  invite: ReactNode;
  action: ReactNode;
  creationNotice?: string | undefined;
  codeCopied?: boolean;
  pokerControls?: PokerWaitingControls | undefined;
  boardControls?: { disabled: boolean; setBot: (seat: 0 | 1, occupied: boolean) => void } | undefined;
}) {
  if (room.gameId === 'texas-holdem') return <PokerWaitingRoom key={room.roomId} room={room} controls={pokerControls}
    title={title} headingRef={headingRef} invite={invite} action={action} notice={codeCopied ? '邀请码已复制' : creationNotice} />;
  const boardBots = supportsBoardBots(room.gameId);
  const singleHuman = room.members.length === 1;
  const hasBot = Boolean(room.botSeats?.length || room.boardBotSeats?.length);
  const note = room.practiceSeat != null ? '本机对局结束后可以一起开局。'
    : singleHuman && hasBot ? '你将与电脑对弈。'
    : singleHuman && boardBots ? '邀请好友或添加电脑入座。'
    : singleHuman && room.gameId === 'twenty-four' ? '邀请好友抢答，或独自练习。'
    : singleHuman ? '把邀请链接发给好友，一起对弈。'
    : room.members.some(member => !member.online) ? '好友暂时离线，座位会保留。'
    : multiplayer ? '成员准备且在线后，由房主开局。' : '双方点击准备后立即开局。';
  return <section className="waiting-panel" aria-labelledby="waiting-title" data-multiplayer={multiplayer || undefined}>
    <WaitingRoomArtwork gameId={room.gameId} />
    <div className="waiting-intro" role="status">
      <h1 id="waiting-title" ref={headingRef} tabIndex={-1}>{title}</h1>
      <p className={creationNotice ? 'creation-notice' : undefined}>{creationNotice ?? note}</p>
    </div>
    {invite}
    <div className="waiting-seats" aria-label="房间成员">
      {(multiplayer ? [0, 1, 2, 3] as const : [0, 1] as const).map(seat => {
        const member = room.members.find(item => item.seat === seat);
        const boardBot = room.boardBotSeats?.find(item => item.seat === seat);
        const mine = room.mySeat === seat;
        const host = multiplayer && room.hostSeat === seat;
        const online = !!member?.online;
        const state = boardBot ? 'bot' : !member ? 'empty' : !online ? 'offline' : member.ready ? 'ready' : 'online';
        const label = member && room.practiceSeat === seat ? '本机对局中' : boardBot ? '已入席'
          : !member ? '好友待入席' : host ? online ? '房主' : '房主已离线' : !online ? '暂时离线' : member.ready ? '已准备' : '未准备';
        return <div className="waiting-seat" data-state={state} key={seat}>
          <span className="waiting-avatar" aria-hidden="true">{member ? Array.from(member.nickname)[0] : boardBot ? <Bot size={18} /> : <UserRound size={18} />}<i /></span>
          <div className="waiting-seat-copy">
            <div className="waiting-seat-title">
              <span className="waiting-name" tabIndex={member ? 0 : undefined}>{member?.nickname ?? (boardBot ? '电脑玩家' : '空座位')}</span>
              {member && <span className="waiting-name-tip" aria-hidden="true">{member.nickname}</span>}
              {mine && <span className="waiting-self">你</span>}
            </div>
            <span className="waiting-member-state">{label}</span>
          </div>
          {boardControls && <div className="waiting-bot-controls">
            {!member && (seat === 0 || seat === 1) && <button type="button" className="ui-button is-quiet" disabled={boardControls.disabled}
              aria-label={boardBot ? `移除座位 ${seat + 1} 的电脑` : `座位 ${seat + 1} 添加电脑`}
              onClick={() => boardControls.setBot(seat, !boardBot)}>
              {boardBot ? '移除' : '添加电脑'}
            </button>}
          </div>}
        </div>;
      })}
    </div>
    <div className="waiting-actions">{action}</div>
  </section>;
}
