import type { GomokuRates } from './useGomokuWinRate';

function formatGomokuRate(rate: number, finished: boolean) {
  if (!finished && rate < .01) return '<1%';
  if (!finished && rate > .99) return '>99%';
  return `${Math.round(rate * 100)}%`;
}

const oddsOrder = ['black', 'draw', 'white'] as const;

function oddsLabels(rates: GomokuRates | null | undefined, finished: boolean) {
  if (!rates) return ['—', '—', '—'];
  if (finished || oddsOrder.some(side => rates[side] < .01 || rates[side] > .99)) {
    return oddsOrder.map(side => formatGomokuRate(rates[side], finished));
  }
  // Distribute the remaining percentage points by largest remainder so the labels total 100.
  const total = rates.black + rates.draw + rates.white;
  const exact = oddsOrder.map(side => 100 * rates[side] / total);
  const whole = exact.map(Math.floor);
  const remaining = 100 - whole.reduce((sum, value) => sum + value, 0);
  const fractions = exact.map((value, index) => ({ index, fraction: value - whole[index]! }));
  for (const { index } of fractions.sort((a, b) => b.fraction - a.fraction).slice(0, remaining)) {
    whole[index] = whole[index]! + 1;
  }
  return whole.map(value => `${value}%`);
}

export function GomokuOddsBar({ rates, pending, finished, reviewMove, previousPly, loadPercent, retry }: {
  rates: GomokuRates | null | undefined; pending: boolean; finished: boolean; reviewMove?: number | undefined; previousPly?: number | undefined; retry: () => void;
  loadPercent?: number | undefined;
}) {
  const title = reviewMove !== undefined ? `第 ${reviewMove} 手预计胜率` : finished ? '本局结果' : '预计胜率';
  const [black, draw, white] = oddsLabels(rates, finished);
  const updating = pending && rates
    ? previousPly === undefined ? '正在更新，暂时显示上次评估' : `正在更新，当前显示第 ${previousPly} 手的${finished ? '结果' : '评估'}`
    : undefined;
  return <div className="gomoku-odds" role="group" aria-label={title} aria-description={updating} title={updating ?? title} aria-busy={pending}>
    <div className="gomoku-odds-labels">
      <span>黑胜 <b>{black}</b></span>
      {rates === null ? <button type="button" onClick={retry} aria-label="重试胜率评估">重试</button>
        : <small>{rates ? `和棋 ${draw}` : loadPercent === undefined ? '评估中' : `加载模型 ${loadPercent}%`}</small>}
      <span>白胜 <b>{white}</b></span>
    </div>
    <div className="gomoku-odds-track" aria-hidden="true">
      {rates && oddsOrder.map(side =>
        <i key={side} data-side={side} style={{ flexGrow: rates[side] }} />)}
    </div>
  </div>;
}
