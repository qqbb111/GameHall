import { Trophy } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { payoutCountTime, payoutFadeTime, payoutHoldTime, payoutSlideTime, type PokerRefund } from './poker-chip-presentation';

const format = new Intl.NumberFormat('zh-CN');
type CountPhase = 'holding' | 'fading' | 'counting' | 'settled';

function DigitReel({ value, prior, blank }: { value: number; prior?: number | undefined; blank?: boolean }) {
  const steps = prior === undefined ? 0 : blank ? 1 : (value - prior + 10) % 10;
  return <span className="poker-digit">
    <span className="poker-digit-strip" data-rolling={steps > 0 || undefined} style={{ '--reel-steps': steps } as CSSProperties}>
      {Array.from({ length: steps }, (_, index) => <span key={index}>{blank ? '\u00a0' : ((prior ?? 0) + index) % 10}</span>)}
      <span>{value}</span>
    </span>
  </span>;
}

function BalanceDigits({ value, prior, award }: { value: number; prior?: number | undefined; award: boolean }) {
  const digit = (amount: number, place: number) => Math.floor(amount / place) % 10;
  const thousands = value > 999;
  return <span className="poker-balance-digits">
    <span className="poker-balance-sign">{award ? '+' : ''}</span>
    <span className="poker-thousands" data-visible={thousands || undefined}>
      <DigitReel value={digit(value, 1000)} prior={prior === undefined ? undefined : digit(prior, 1000)} blank={prior !== undefined && prior < 1_000} />
    </span>
    <span className="poker-balance-comma" data-visible={thousands || undefined}
      data-appearing={thousands && prior !== undefined && prior < 1_000 || undefined}>,</span>
    {[100, 10, 1].map((place) => <span key={place} className="poker-small-place" data-visible={value >= place || place === 1 || undefined}>
      <DigitReel value={digit(value, place)} prior={prior === undefined ? undefined : digit(prior, place)} blank={prior !== undefined && prior < place} />
    </span>)}
  </span>;
}

export function PokerSeatBalance({ name, stack, award, finalAward, staged, handKey, refund, chipOrigin }: {
  name: string; stack: number; award: number; finalAward: number; staged: boolean; handKey: number; refund?: PokerRefund | undefined; chipOrigin?: number | undefined;
}) {
  const [phase, setPhase] = useState<{ handKey: number; value: CountPhase }>({ handKey, value: 'holding' });
  const donePaying = staged && award > 0 && award === finalAward;
  const currentPhase = donePaying && phase.handKey === handKey ? phase.value : 'holding';
  useEffect(() => {
    if (!donePaying) return;
    const timers = [
      window.setTimeout(() => setPhase({ handKey, value: 'fading' }), payoutHoldTime),
      window.setTimeout(() => setPhase({ handKey, value: 'counting' }), payoutHoldTime + payoutFadeTime),
      window.setTimeout(() => setPhase({ handKey, value: 'settled' }), payoutHoldTime + payoutCountTime),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [donePaying, handKey]);

  const showAward = staged && award > 0 && currentPhase === 'holding';
  const [entry, setEntry] = useState({ handKey, award: 0, outgoing: null as number | null, showAward: false });
  if (entry.handKey !== handKey || entry.award !== award || entry.showAward !== showAward) {
    setEntry({ handKey, award, showAward, outgoing: showAward ? entry.handKey === handKey ? entry.award : 0 : null });
  }
  useEffect(() => {
    if (entry.outgoing === null) return;
    const timer = window.setTimeout(() => setEntry((current) => current === entry ? { ...current, outgoing: null } : current), payoutSlideTime);
    return () => window.clearTimeout(timer);
  }, [entry]);

  const fading = staged && currentPhase === 'fading';
  const counting = staged && (fading || currentPhase === 'counting');
  const revealBadge = finalAward > 0 && (!staged || currentPhase === 'settled');
  const baseStack = stack - award;
  const outgoing = fading ? award : showAward ? entry.outgoing : null;
  const rolling = refund !== undefined || counting;
  return <>
    <span className="poker-balance" role="group" data-chip-origin={chipOrigin}
      aria-label={showAward || counting ? `本手已收 ${format.format(award)} 筹码` : `筹码 ${stack}`}
      data-stack={stack} data-balance-phase={refund ? 'refund' : showAward ? 'award' : counting ? 'count' : 'balance'}
      data-moving={rolling || outgoing !== null || undefined}>
      <span className="poker-amount-row" aria-hidden="true" key={showAward ? `award-${award}` : 'balance'}
        data-award={showAward || undefined} data-motion={showAward && outgoing !== null ? 'incoming' : undefined}>
        <BalanceDigits value={showAward ? award : stack} prior={refund?.from ?? (counting ? baseStack : undefined)} award={showAward} />
      </span>
      {outgoing !== null && <span className="poker-amount-row" aria-hidden="true" key={`out-${outgoing}`}
        data-award={outgoing > 0 || undefined} data-motion={fading ? 'fade' : 'outgoing'}>
        <BalanceDigits value={outgoing || baseStack} award={outgoing > 0} />
      </span>}
    </span>
    {revealBadge && <span className="poker-win-badge" aria-label={`获胜，已收筹码 ${format.format(finalAward)}`}>
      <Trophy size={11} aria-hidden="true" /><span className="poker-win-label">获胜</span> <b>+{format.format(finalAward)}</b>
    </span>}
    <span className="sr-only" role="status">{revealBadge ? `${name}获胜，收到 ${format.format(finalAward)} 筹码，余额 ${format.format(stack)}` : ''}</span>
  </>;
}
