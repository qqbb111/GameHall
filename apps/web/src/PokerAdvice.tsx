import type { PokerDecision } from '@gamehall/game-core';
import { describePokerAction } from './poker-presentation';

export function PokerAdvice({ decision, toCall, canRequest, failed, onRetry }: {
  decision: PokerDecision | undefined;
  toCall: number;
  canRequest: boolean;
  failed?: boolean;
  onRetry: () => void;
}) {
  return <details className="poker-advice">
    <summary>{decision ? <>
      建议 <strong>{describePokerAction(decision.action, toCall)}</strong>
      <span>估算底池份额 {Math.round(decision.equity * 100)}%</span>
    </> : '行动建议'}</summary>
    <p className="poker-advice-detail">{decision
      ? <>{decision.reason} 跟注门槛 {Math.round(decision.potOdds * 100)}% · {decision.pots} 个可争夺底池。</>
      : canRequest ? failed ? <>建议暂不可用 <button className="poker-text-button" type="button" onClick={onRetry}>重试</button></> : '正在估算…'
        : '轮到你行动时，按可见牌面估算。'}</p>
  </details>;
}
