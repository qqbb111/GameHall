// The same outline is clipped above and below the hinge.
const glyphs = [
  'M24 6 C12 6 7 14 7 29V45C7 60 12 68 24 68S41 60 41 45V29C41 14 36 6 24 6Z',
  'M7 21L26 7H28V72',
  'M7 24C7 13 13 6 24 6C35 6 41 12 41 22C41 31 35 36 22 46C13 53 7 59 7 67H43',
  'M7 22C8 12 14 6 24 6C34 6 40 12 40 21C40 30 34 35 23 35H19M23 35C34 35 42 41 42 51C42 62 35 68 24 68C13 68 7 62 6 51',
  'M34 72V7H30L4 48V50H46',
  'M42 7H11L8 36C12 32 17 30 24 30C35 30 42 37 42 49C42 61 35 68 24 68C14 68 7 62 6 53',
  'M40 20C38 11 34 6 25 6C13 6 7 16 7 37V47C7 60 13 68 24 68C35 68 41 60 41 48C41 37 35 30 24 30C15 30 9 35 7 44',
  'M4 7H42V9C26 31 17 48 16 72',
  'M24 35C34 35 40 29 40 21C40 12 34 6 24 6C14 6 8 12 8 21C8 29 14 35 24 35C35 35 42 41 42 51C42 61 35 68 24 68S6 61 6 51C6 41 13 35 24 35Z',
  'M8 54C10 63 14 68 23 68C35 68 41 58 41 37V27C41 14 35 6 24 6C13 6 7 14 7 26C7 37 13 44 24 44C33 44 39 39 41 30',
];

function Face({ value, half }: { value: string; half: string }) {
  return <span className={`rv-half ${half}`}>
    <svg viewBox="0 0 48 74"><path d={glyphs[Number(value)]} /></svg>
  </span>;
}

export function ReversiScore({ mine, name, detail, white, score, previous, delay }: {
  mine: boolean;
  name: string;
  detail: string;
  white: boolean;
  score: number;
  previous: number | undefined;
  delay: number;
}) {
  const digits = String(score).padStart(2, '0');
  const before = String(previous ?? score).padStart(2, '0');
  return <div className={`rv-player ${mine ? 'rv-you' : 'rv-rival'}${white ? ' is-white' : ''}`} role="group"
    aria-label={`${name}，${white ? '白棋' : '黑棋'}，${detail}，${score} 枚`}>
    <div className="rv-case" aria-hidden="true">
      {Array.from(digits, (n, i) => <div className="rv-digit" key={i}>
        <Face value={n} half="rv-upper" />
        <Face value={n} half="rv-lower" />
        {before[i] !== n && <span className="rv-change" key={n} style={{ animationDelay: `${delay}ms` }}>
          <Face value={before.charAt(i)} half="rv-lower" />
          <Face value={before.charAt(i)} half="rv-upper rv-flip-out" />
          <Face value={n} half="rv-lower rv-flip-in" />
        </span>}
      </div>)}
    </div>
    <div className="rv-identity"><i aria-hidden="true" /><strong title={name}>{name}</strong><span>{detail}</span></div>
  </div>;
}
