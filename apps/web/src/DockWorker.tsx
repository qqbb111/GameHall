import { useId } from 'react';
import type { SokobanDirection } from '@gamehall/game-core';

export function DockWorker({ face, step }: { face: SokobanDirection; step: number }) {
  const prefix = useId();
  const side = face === 'R' || face === 'L', back = face === 'U';
  const head = side ? 4 : 0;
  return <svg viewBox="0 0 112 124" className={`dock-keeper dock-${face} dock-step-${step}`} aria-hidden="true">
    <defs>
      <radialGradient id={prefix + "-hat"} cx=".36" cy=".17" r=".8"><stop stopColor="#fff9ac" /><stop offset=".33" stopColor="#ffdf2e" /><stop offset=".74" stopColor="#ffb311" /><stop offset="1" stopColor="#df6808" />
      </radialGradient>
      <radialGradient id={prefix + "-face"} cx=".54" cy=".6" r=".54"><stop stopColor="#ffeab9" /><stop offset=".7" stopColor="#ffd291" /><stop offset="1" stopColor="#e59257" />
      </radialGradient>
      <radialGradient id={prefix + "-leather"} cx=".3" cy=".2" r=".74"><stop stopColor="#955339" /><stop offset=".6" stopColor="#5d2c13" /><stop offset="1" stopColor="#371d12" />
      </radialGradient>
      <radialGradient id={prefix + "-suit"} cx=".47" cy=".45" r=".56"><stop stopColor="#42bdff" /><stop offset=".72" stopColor="#087eb4" /><stop offset="1" stopColor="#00426b" />
      </radialGradient>
      <radialGradient id={prefix + "-gloves"} cx=".38" cy=".22" r=".78"><stop stopColor="#fffde5" /><stop offset=".53" stopColor="#ffefcc" /><stop offset="1" stopColor="#c89965" />
      </radialGradient>
    </defs>
    <ellipse cx="56" cy="109" rx="35" ry="10" fill="#47210d" opacity=".34" />
    {[0, 1].map(i =>
    <g key={i} className="dock-boot">
      <rect x={i?60:25} y="95" width="27" height="22" rx="10" fill="#271b16" />
      <rect x={i?60:25} y="94" width="27" height="18" rx="9" fill={`url(#${prefix}-leather)`} />
    </g>)}
    <rect x="24" y="61" width="64" height="44" rx="22" stroke="#273341" strokeWidth="3" fill={`url(#${prefix}-suit)`} />
    <path d="M29 74H83L79 91H34Z" fill="#ffd54b" />
    <path d="M38 72L44 72L46 87H66L68 72H74L76 98Q55 107 36 98Z" fill="#027cb7" stroke="#005992" strokeWidth="2" />
    <circle cx="44" cy="90" r="2.5" fill="#ffda54" />
    <circle cx="68" cy="90" r="2.5" fill="#ffda54" />
    {[0, 1].map(i =>
    <g key={i} className="dock-hand" transform={'translate('+(i?90:22)+' 83)'}>
      <ellipse rx="12" ry="17" fill={`url(#${prefix}-hat)`} stroke="#773207" strokeWidth="2" />
      <circle cy="10" r="11" fill={`url(#${prefix}-gloves)`} stroke="#6d371e" strokeWidth="2.3" />
    </g>)}
    <g className="dock-helmet">
      <rect x="14" y="28" width="84" height="51" rx="24" fill={`url(#${prefix}-leather)`} stroke="#562904" strokeWidth="3" />
      {!back && <g transform={'translate('+head+' 0)'}>
        <rect x={side?34:21} y="32" width={side?61:70} height="49" rx="23.5" fill={`url(#${prefix}-face)`} stroke="#603414" strokeWidth="2" />
        {side && <ellipse cx="29" cy="63" rx="8" ry="10" fill={`url(#${prefix}-face)`} stroke="#602c14" strokeWidth="2" />}
        {[0, 1].map(i =>
        <g key={i} transform={'translate('+(side?(i?84:60):(i?73:39))+' 60)'}>
          <ellipse rx="4.8" ry="7" fill="#311e1b" />
          <circle cx="-1.4" cy="-2.2" r="1.65" fill="white" />
          <ellipse cx={i?5:-5} cy="9" rx="6.5" ry="3.6" fill="#ff936b" opacity=".84" />
        </g>)}
        <path d="M51 68Q56 74 61 68" transform={side?'translate(17 0)':''} stroke="#7c3a23" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      </g>}
      <path d="M11 45Q9 3 55 3Q100 4 101 45Z" fill={`url(#${prefix}-hat)`} stroke="#894605" strokeWidth="2.5" />
      <path d="M27 24Q31 16 39 15" fill="none" stroke="#fffac0" strokeWidth="5" strokeLinecap="round" />
      <g transform={side?'translate(23 0)':''}>
        <path d="M46 41L49 6Q55 3 63 6L66 41" fill={`url(#${prefix}-hat)`} stroke="#d7860a" strokeWidth="1.8" />
        <path d="M51 35L53 10" stroke="#fff598" strokeWidth="2.2" />
      </g>
      <rect x={side?10:6} y="36" width="100" height="14" rx="7" fill={`url(#${prefix}-hat)`} stroke="#8d4b0a" strokeWidth="2.3" />
      <path d="M15 40H83" stroke="#fff798" strokeLinecap="round" strokeWidth="2.6" />
      {!back && <g transform={side?'translate(22 0)':''}>
        <circle cx="56" cy="33" r="10.3" fill="#fdfdf0" stroke="#b85907" strokeWidth="1.6" />
        <path d="M49 32H63M56 26V40" stroke="#13808a" strokeWidth="4" />
      </g>}
    </g>
  </svg>;
}
