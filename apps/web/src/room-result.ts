import type { GomokuState, ConnectFourState, ReversiState, DotsAndBoxesState, SplendorView, QuoridorView, TwentyFourView, TexasHoldemView, PokerSeat } from '@gamehall/game-core';
import type { GameId } from '@gamehall/protocol';

export function resultMessage(gameId: GameId, view: unknown, mySeat: number): string | null {
  if (gameId === 'splendor') {
    const result = (view as SplendorView).result;
    if (!result) return null;
    if (result.type === 'aborted') {
      const reason = { resign: '玩家认输', leave: '玩家离开', disconnect: '断线恢复超时', restart_timeout: '服务恢复等待超时', stalemate: '整轮无合法行动' }[result.reason];
      return `${reason}，本局中止，不计胜负。`;
    }
    return result.winners.some((seat) => seat === mySeat)
      ? result.winners.length > 1 ? '你与好友共享本局胜利！' : '你的商会赢得了本局！'
      : '本局结算完成，再来一场宝石贸易？';
  }
  if (gameId === 'twenty-four') {
    const state = view as TwentyFourView;
    if (state.phase !== 'finished') return null;
    if (state.finishReason === 'restart_timeout') return '服务恢复等待超时，本场按和局结束。';
    if (state.winner === null) return '本场已经结束，再来一场？';
    if (state.finishReason === 'disconnect') return state.winner === mySeat ? '好友超时未重连，你赢得本场。' : '你因断线超时输掉了本场。';
    if (state.finishReason === 'resign') return state.winner === mySeat ? '好友认输，你赢得本场。' : '你已认输，本场结束。';
    if (state.finishReason === 'leave') return state.winner === mySeat ? '好友离开房间，你赢得本场。' : '你已离开，本场结束。';
    return state.winner === mySeat ? '你先拿到 5 分，赢下本场！' : '好友先拿到 5 分，再来一场？';
  }
  if (gameId === 'texas-holdem') {
    const result = (view as TexasHoldemView).result;
    if (!result) return null;
    if (result.type === 'aborted') {
      const reason = { disconnect: '断线恢复超时', leave: '玩家离开', restart_timeout: '服务恢复等待超时' }[result.reason];
      return `${reason}，整局中止，不计胜负。`;
    }
    return result.winner === (mySeat as PokerSeat)
      ? `你赢得了整局，共完成 ${result.handsPlayed} 手！`
      : `整局结束，玩家 ${result.winner + 1} 成为最终冠军。`;
  }
  if (gameId === 'gomoku') {
    const state = view as GomokuState;
    if (state.phase !== 'finished' || !state.result) return null;
    if (state.result.type === 'draw') return `共落 ${state.moveCount} 手`;
    const blackWon = state.result.winner === state.blackPlayer;
    const losingSide = blackWon ? '白方' : '黑方';
    if (state.result.reason === 'timeout') return losingSide + '行棋超时';
    if (state.result.reason === 'line') return (blackWon ? '黑方' : '白方') + '五子连珠';
    if (state.result.reason === 'disconnect') return losingSide + '断线超时';
    if (state.result.reason === 'resign') return losingSide + '认输';
    if (state.result.reason === 'leave') return losingSide + '离开房间';
    return blackWon ? '黑方获胜' : '白方获胜';
  }
  const state = view as ConnectFourState | ReversiState | DotsAndBoxesState | QuoridorView;
  if (state.phase !== 'finished' || !state.result) return null;
  if (state.result.type === 'draw') return '棋盘战成和局，再来一场？';
  if (gameId === 'reversi' && state.result.reason === 'score') return state.result.winner === mySeat ? '你的棋子更多，赢下本局！' : '好友棋子更多，再来一场？';
  if (gameId === 'dots-and-boxes' && state.result.reason === 'score') return state.result.winner === mySeat ? '你封住更多格子，赢下本局！' : '好友封住更多格子，再来一场？';
  if (state.result.reason === 'disconnect') return state.result.winner === mySeat ? '好友超时未重连，你赢得本局。' : '你因断线超时输掉了本局。';
  if (state.result.reason === 'resign') return state.result.winner === mySeat ? '好友认输，你赢得本局。' : '你已认输，本局结束。';
  if (state.result.reason === 'leave') return state.result.winner === mySeat ? '好友离开房间，你赢得本局。' : '你已离开，本局结束。';
  return state.result.winner === mySeat ? '漂亮！你赢得了本局。' : '好友赢得了本局，再来一场？';
}
