import { useEffect, useRef } from 'react';
import './dots-finish.css';

export function DotsPrize() {
  return <svg className="dots-prize" viewBox="0 0 40 66">
    <path d="M3 2Q3 .8 4.6 .8H35Q37 .8 37 2V65L20 57 3 65Z" fill="currentColor"/>
    <path d="M5.2 2V61L20 54 34.8 61V2" fill="none" stroke="#fff8dd" strokeOpacity=".66" strokeWidth=".85" strokeDasharray="2.5 1.8"/>
    <path d="M20 24 23.5 31.7 32 32.8 25.9 38.8 27.4 47 20 43 12.6 47 14.1 38.8 8 32.8 16.5 31.7Z" fill="#fff4d0"/>
  </svg>;
}

function Laurel({ right = false }: { right?: boolean }) {
  return <svg className={right ? 'dots-laurel right' : 'dots-laurel'} viewBox="0 0 80 128">
    <path d="M78 122C17 100 10 51 35 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/>
    <path d="M29 28Q30 9 49 1 46 18 29 28ZM24 39Q11 26 18 10 28 20 24 39ZM23 42Q41 39 46 23 31 26 23 42ZM21 61Q5 52 3 34 18 42 21 61ZM22 61Q39 55 41 39 25 46 22 61ZM26 81Q6 76 1 58 19 64 26 81ZM28 80Q42 71 41 54 27 62 28 80ZM38 98Q17 98 7 83 25 82 38 98ZM40 97Q50 85 44 69 34 81 40 97ZM54 111Q36 120 19 106 36 102 54 111ZM55 111Q61 96 50 82 44 98 55 111ZM69 119Q71 105 59 96 57 112 69 119Z"/>
  </svg>;
}

function Tail({ right = false }: { right?: boolean }) {
  return <svg className={right ? 'dots-tail right' : 'dots-tail'} viewBox="0 0 120 134">
    <path d="M3 12Q68 12 114 0V124Q77 134 3 134L33 74Z" fill="var(--fabric)"/>
    <path d="M3 12Q68 12 114 0" fill="none" stroke="#fff" strokeOpacity=".29" strokeWidth="1.5"/>
    <path d="M7 20Q68 20 114 8M7 126Q68 126 114 116" fill="none" stroke="#ffefcf" strokeOpacity=".74" strokeWidth="1.25" strokeDasharray="4 3.5"/>
    <path d="M88 6 114 0V124L88 128Z" fill="var(--fold)"/>
    <path d="M87 6 87 128 66 129Z" fill="var(--fold)" opacity=".31"/>
  </svg>;
}

const colors = ['#f8efcf', '#538aff', '#214da9', '#ffbc48', '#fffbeb', '#2469dc'];

// Small paper strips thrown from the two folds, with a short arc and a tumbling edge.
function throwPaper(strip: HTMLElement, index: number) {
  const n = index % 10, side = index < 10 ? -1 : 1;
  const k = side === -1 ? n : n + 1;
  const x0 = 50 + side * (29 + n % 4);
  const vx = side * (n % 3 === 0 ? 13 + n * .5 : -4 - 4.8 * (n % 5));
  const vy = 68 + (k * 37) % 61, gravity = 98;
  const flight = (vy + Math.sqrt(vy * vy + 4 * gravity * 62)) / (2 * gravity);
  const frames = Array.from({ length: 25 }, (_, i) => {
    const t = flight * i / 24;
    const x = x0 + vx * (1 - Math.exp(-1.5 * t)) + .8 * Math.sin(6 * t + n);
    const y = 49 - vy * t + gravity * t * t;
    const angle = side * (42 + n * 23 + (164 + 43 * (k % 4)) * t);
    const scale = Math.max(.08, Math.abs(Math.cos((34 * k + 486 * t) * Math.PI / 180)));
    return {
      transform: `translate(${x}cqw, ${y}cqw) rotate(${angle}deg) scaleY(${scale})`,
      opacity: Math.min(1, i / 2, (24 - i) / 5),
    };
  });
  strip.style.backgroundColor = colors[k % colors.length]!;
  return strip.animate(frames, { duration: flight * 690, delay: 756 + (k * 47) % 113 });
}

function Confetti() {
  const layer = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!layer.current?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const animations = Array.from(layer.current.querySelectorAll('i'), throwPaper);
    return () => animations.forEach(animation => animation.cancel());
  }, []);
  return <span className="dots-paper" ref={layer}>{Array.from({ length: 20 }, (_, i) => <i key={i} />)}</span>;
}

export function DotsFinish({ id, outcome, mine, theirs, winner, reveal, reviewing, onReview }: {
  id: string; outcome: string; mine: number; theirs: number; winner: 'mine' | 'theirs' | 'draw';
  reveal: boolean; reviewing: boolean; onReview: () => void;
}) {
  return <button type="button" id={id} className={`dots-finish ${winner}${reviewing ? ' reviewing' : ''}`}
    inert={reviewing} aria-label={`${outcome}，最终比分 ${mine} 比 ${theirs}。查看棋盘`} onClick={onReview}>
    {reveal && winner === 'mine' && <Confetti />}
    <span className="dots-ribbon" aria-hidden="true">
      <Tail /><Tail right />
      <span className="dots-verdict">
        <Laurel />
        <strong>{outcome}</strong>
        <span className="dots-totals"><b>{mine}</b><i /><b>{theirs}</b></span>
        <Laurel right />
      </span>
    </span>
  </button>;
}
