import { Bot, UserRound } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { boardBotLevels, pokerLevels, supportsBoardBots, type BoardBotLevel, type PlayerSeat, type RoomSnapshot } from '@gamehall/protocol';
import { TEXAS_HOLDEM_SEATS, type PokerLevel } from '@gamehall/game-core';
import { GameArtwork } from './GameArtwork';
import bowls from './assets/gomoku/stone-bowls.webp';
import { pokerBotName, pokerDifficultyNames } from './poker-labels';
import { difficultyNames } from './practice-difficulty';

export function WaitingRoomCard({ room, multiplayer, title, headingRef, invite, action, pokerControls, boardControls }: {
  room: RoomSnapshot;
  multiplayer: boolean;
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  invite: ReactNode;
  action: ReactNode;
  pokerControls?: { disabled: boolean; setBot: (seat: PlayerSeat, level: PokerLevel | null) => void; setAdvice: (enabled: boolean) => void } | undefined;
  boardControls?: { disabled: boolean; setBot: (seat: 0 | 1, level: BoardBotLevel | null) => void } | undefined;
}) {
  const poker = room.gameId === 'texas-holdem';
  const boardBots = supportsBoardBots(room.gameId);
  const singleHuman = room.members.length === 1;
  const hasBot = Boolean(room.botSeats?.length || room.boardBotSeats?.length);
  const note = singleHuman && hasBot ? '你将与电脑对弈。'
    : singleHuman && (poker || boardBots) ? '邀请好友或添加电脑入座。'
    : singleHuman && room.gameId === 'twenty-four' ? '邀请好友抢答，或独自练习。'
    : singleHuman ? '把邀请链接发给好友，一起对弈。'
    : room.members.some(member => !member.online) ? '好友暂时离线，座位会保留。'
    : multiplayer ? '成员准备且在线后，由房主开局。' : '双方点击准备后立即开局。';
  return <section className="waiting-panel" aria-labelledby="waiting-title" data-multiplayer={multiplayer || undefined}
    data-poker={poker || undefined} data-board-bots={boardBots || undefined}>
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
      {(poker ? TEXAS_HOLDEM_SEATS : multiplayer ? [0, 1, 2, 3] as const : [0, 1] as const).map(seat => {
        const member = room.members.find(item => item.seat === seat);
        const pokerBot = room.botSeats?.find(item => item.seat === seat);
        const boardBot = room.boardBotSeats?.find(item => item.seat === seat);
        const bot = pokerBot ?? boardBot;
        const mine = room.mySeat === seat;
        const host = multiplayer && room.hostSeat === seat;
        const online = !!member?.online;
        const state = bot ? 'bot' : !member ? 'empty' : !online ? 'offline' : member.ready ? 'ready' : 'online';
        const label = pokerBot ? pokerDifficultyNames[pokerBot.level] : boardBot ? difficultyNames[boardBot.level]
          : !member ? '好友待入席' : host ? online ? '房主' : '房主已离线' : !online ? '暂时离线' : member.ready ? '已准备' : '未准备';
        return <div className="waiting-seat" data-state={state} key={seat}>
          <span className="waiting-avatar" aria-hidden="true">{member ? Array.from(member.nickname)[0] : bot ? <Bot size={18} /> : <UserRound size={18} />}<i /></span>
          <div className="waiting-seat-copy">
            <div className="waiting-seat-title">
              <span className="waiting-name" tabIndex={member ? 0 : undefined}>{member?.nickname ?? (pokerBot ? pokerBotName(seat) : boardBot ? '电脑玩家' : '空座位')}</span>
              {member && <span className="waiting-name-tip" aria-hidden="true">{member.nickname}</span>}
              {mine && <span className="waiting-self">你</span>}
            </div>
            <span className="waiting-member-state">{pokerBot && pokerControls ? '电脑玩家' : label}</span>
          </div>
          {pokerControls && !member && <div className="waiting-bot-controls">
            {pokerBot ? <>
              <select className="ui-input" value={pokerBot.level} aria-label={`座位 ${seat + 1} 难度`} disabled={pokerControls.disabled}
                onChange={(event) => pokerControls.setBot(seat, event.target.value as PokerLevel)}>
                {pokerLevels.map((level) => <option key={level} value={level}>{pokerDifficultyNames[level]}</option>)}
              </select>
              <button type="button" className="ui-button is-quiet" aria-label={`移除座位 ${seat + 1} 的电脑`} disabled={pokerControls.disabled} onClick={() => pokerControls.setBot(seat, null)}>移除</button>
            </> : <button type="button" className="ui-button is-quiet" aria-label={`座位 ${seat + 1} 添加电脑`} disabled={pokerControls.disabled} onClick={() => pokerControls.setBot(seat, 'normal')}>添加电脑</button>}
          </div>}
          {boardControls && !member && (seat === 0 || seat === 1) && <div className="waiting-bot-controls">
            <select className="ui-input" value={boardBot?.level ?? ''} aria-label={`座位 ${seat + 1} 玩家与难度`} disabled={boardControls.disabled}
              onChange={(event) => boardControls.setBot(seat, (event.target.value || null) as BoardBotLevel | null)}>
              <option value="">好友入席</option>
              {boardBotLevels.filter((level) => level !== 'hell' || room.gameId === 'gomoku')
                .map((level) => <option key={level} value={level}>电脑 · {difficultyNames[level]}</option>)}
            </select>
          </div>}
        </div>;
      })}
    </div>
    {poker && (pokerControls ? <label className="poker-option-check waiting-advice-setting"><input type="checkbox" checked={Boolean(room.pokerAdviceEnabled)} disabled={pokerControls.disabled} onChange={(event) => pokerControls.setAdvice(event.target.checked)} />允许牌桌建议</label>
      : room.pokerAdviceEnabled ? <p className="waiting-advice-setting">已开启牌桌建议</p> : null)}
    <div className="waiting-actions">{action}</div>
  </section>;
}
