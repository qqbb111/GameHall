import { CircleHelp, X } from 'lucide-react';
import { useId, useRef } from 'react';
import type { GameId } from '@gamehall/protocol';
import { games } from './games';
import type { PracticeGameId } from './solo-navigation';

export type GuideGame = GameId | PracticeGameId | 'connect-four-puzzles';

const dropControls = '点击列或棋盘投放。键盘用左右方向键选列，Enter 或空格投放。';
const controls: Record<GuideGame, string> = {
  gomoku: '点击交叉点落子，或用方向键选点、Enter 或空格落子。金色圆点标记最近一步。',
  'connect-four': dropControls,
  'connect-four-puzzles': dropControls,
  reversi: '高亮圆点是合法落点。点击落子，或用方向键选格、Enter 或空格落子。没有合法落点时自动跳过。',
  'dots-and-boxes': '点击相邻两点之间的空边，或用方向键选边，按 Enter 或空格连线。蓝圈代表你，红叉代表对手，两道白线标记上一手。一次封住两个格子得 2 分。',
  quoridor: '点高亮位置走棋。选择横墙或竖墙，点墙位预览，再点“落墙”确认。方向键选位置，Enter 或空格确认，Esc 取消。',
  'twenty-four': '依次点数字、运算符、另一数字，合并到 24 后提交。也可切换到键盘输入。',
  'texas-holdem': '轮到你时可过牌、跟注或弃牌。点击筹码、填入本轮下注目标或选择快捷额度后，用右侧按钮提交。牌桌上方显示本手盲注和升盲提示。电脑自动准备下一手，仍有筹码的真人玩家需要自行确认。',
  splendor: '选三种不同颜色，各拿一枚。可用颜色不足三种时，也可以只选一种。拿同色两枚时，该色库存至少要有四枚。点发展卡可购买或保留，黄金可代替任意颜色。',
  sokoban: '在码头上滑动一步，或用方向按钮、方向键、WASD 移动。箱子只能推。',
  'lights-out': '点击灯格会翻转自身和相邻的上下左右。也可用方向键选格、Enter 或空格翻转。',
};

const practiceGuides: Partial<Record<GuideGame, { name: string; rules: string }>> = {
  'twenty-four': { name: '24 点练习', rules: '用四张牌各一次算出 24。每组 10 题，可不限时练习或进行 60 秒挑战。' },
  'connect-four-puzzles': { name: '四子连线残局', rules: '根据当前关卡目标落子，可以先看提示再决定走法。' },
  sokoban: { name: '推箱子', rules: '把所有箱子推到目标上，完成当前关卡。' },
  'lights-out': { name: '连灯解谜', rules: '让棋盘上的所有灯都熄灭。' },
};

export function GameGuide({ gameId, practice = false, showLabel = false }: { gameId: GuideGame; practice?: boolean; showLabel?: boolean }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const game = (practice ? practiceGuides[gameId] : undefined) ?? games.find((entry) => entry.id === gameId);
  return <>
    <button className="ui-button is-quiet game-guide-trigger" type="button" aria-label="玩法规则" title="玩法规则" aria-haspopup="dialog" aria-controls={id} onClick={() => dialog.current?.showModal()}>
      <CircleHelp size={18} aria-hidden="true" />
      {showLabel && <span>玩法规则</span>}
    </button>
    <dialog ref={dialog} id={id} className="ui-dialog game-guide-dialog" aria-labelledby={`${id}-title`} onClick={(event) => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    }}>
      <div className="game-guide-content">
        <h2 id={`${id}-title`}>{game?.name}玩法</h2>
        <button className="ui-button is-quiet ui-dialog-close" type="button" aria-label="关闭玩法规则" onClick={() => dialog.current?.close()}>
          <X size={18} aria-hidden="true" />
        </button>
        <p>{game?.rules}</p>
        <h3>操作</h3>
        <p>{controls[gameId]}{gameId === 'gomoku' && !practice && ' 联机每手限时两分钟，超时判负。悔棋须经对方同意。'}</p>
      </div>
    </dialog>
  </>;
}
