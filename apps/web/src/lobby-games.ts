import type { GameId } from '@gamehall/protocol';
import { games } from './games';

type LocalPuzzleId = 'sokoban' | 'lights-out';
export type LobbyGameId = GameId | LocalPuzzleId;

type LobbyGame = {
  id: LobbyGameId;
  name: string;
  category: string;
  description: string;
  players: string;
  time: string;
  rules: string;
};

const online: Record<GameId, { category: string; description: string; time?: string }> = {
  gomoku: { category: '棋盘对弈', description: '在十五路棋盘上交替落子，先连成五子。' },
  'texas-holdem': { category: '牌桌对决', description: '用底牌和公共牌组成最佳五张牌。', time: '单桌锦标赛' },
  'connect-four': { category: '棋盘对弈', description: '在七列中轮流落子，抢先连成四子。' },
  splendor: { category: '资源策略', description: '收集宝石，买下发展卡，争取贵族来访。' },
  reversi: { category: '棋盘对弈', description: '夹住对手的棋子，把它们翻成自己的颜色。' },
  'dots-and-boxes': { category: '棋盘对弈', description: '连接相邻的点，封住一个格子就能再走一步。' },
  'twenty-four': { category: '算术解谜', description: '四张牌各用一次，用四则运算算出 24。' },
  quoridor: { category: '棋盘对弈', description: '走棋或放墙，在曲折的棋路上先到对岸。' },
};

export function isLocalPuzzle(id: LobbyGameId): id is LocalPuzzleId {
  return id === 'sokoban' || id === 'lights-out';
}

export const lobbyGames: LobbyGame[] = [
  ...(['gomoku', 'texas-holdem', 'connect-four', 'splendor', 'reversi', 'dots-and-boxes', 'twenty-four', 'quoridor'] as const).map((id) => {
    const game = games.find((entry) => entry.id === id)!;
    const { category, description, time } = online[id];
    return {
      id, category, description,
      name: id === 'twenty-four' ? '24 点' : game.name,
      players: id === 'twenty-four' ? '1–2 人' : game.players!,
      time: time ?? '约 ' + game.duration,
      rules: id === 'twenty-four' ? game.rules + ' 单人可做 10 题练习或参加 60 秒挑战。' : game.rules!,
    };
  }),
  {
    id: 'sokoban', name: '推箱子', category: '单人解谜', players: '1 人', time: '10 关',
    description: '每次推动一个箱子，把它们送到目标位置。',
    rules: '把所有箱子推到目标位置即可过关。每次只能推动一个箱子，不能穿墙。',
  },
  {
    id: 'lights-out', name: '连灯解谜', category: '单人解谜', players: '1 人', time: '12 关',
    description: '一按就会翻转自己和邻灯，试着关掉所有灯。',
    rules: '点击一格会翻转该格和它上下左右相邻灯的状态。所有灯熄灭时通关。',
  },
];
