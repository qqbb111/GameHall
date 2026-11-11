import type { GameCardInfo } from './games';
import type { PracticeGameId } from './solo-navigation';
import { GemMark } from './GemMark';

type ArtworkKind = GameCardInfo['icon'] | PracticeGameId;
const grid = [18, 34, 50, 66, 82];

function ArtworkLines({ kind }: { kind: Exclude<ArtworkKind, 'splendor'> }) {
  switch (kind) {
    case 'gomoku':
    case 'go':
      return <>
        <rect className="art-wood" x="12" y="12" width="76" height="76" rx="3" />
        <path className="art-grid" d={grid.map((p) => `M18 ${p}H82M${p} 18V82`).join(' ')} />
        {(kind === 'go' ? [34, 50, 66] : grid).map((p, index) => <circle key={p} cx={p} cy={100 - p} r="6.2" className={kind === 'go' && index === 1 ? 'art-ivory' : 'art-ink'} />)}
        {kind === 'gomoku' && <circle cx="34" cy="34" r="6.2" className="art-ivory" />}
      </>;
    case 'connect-four':
    case 'connect-four-puzzles':
      return <>
        <rect className="art-blue" x="9" y="18" width="82" height="64" rx="5" />
        {[29, 43, 57, 71].flatMap((y, row) => [20, 35, 50, 65, 80].map((x, col) =>
          <circle key={`${x}-${y}`} cx={x} cy={y} r="5.4" className={row + col === 4 ? 'art-coral' : row > 1 && col > 1 ? 'art-gold' : 'art-hole'} />))}
      </>;
    case 'reversi':
      return <>
        <rect className="art-green" x="13" y="13" width="74" height="74" rx="3" />
        <path className="art-grid" d="M32 13V87M50 13V87M68 13V87M13 32H87M13 50H87M13 68H87" />
        <circle className="art-ivory" cx="41" cy="41" r="6.5" />
        <circle className="art-ivory" cx="59" cy="59" r="6.5" />
        <circle className="art-ink" cx="41" cy="59" r="6.5" />
        <circle className="art-ink" cx="59" cy="41" r="6.5" />
      </>;
    case 'dots-and-boxes':
      return <>
        <rect className="art-blue" x="26" y="26" width="24" height="24" />
        <rect className="art-wood" x="50" y="50" width="24" height="24" />
        <path className="art-grid" d="M26 26H74V74H26V26M50 26V74M26 50H74" />
        {[26, 50, 74].flatMap((y) => [26, 50, 74].map((x) => <circle key={`${x}-${y}`} className="art-ink" cx={x} cy={y} r="2.7" />))}
      </>;
    case 'quoridor':
      return <>
        <rect className="art-wood" x="13" y="13" width="74" height="74" rx="3" />
        <path className="art-grid" d="M32 13V87M50 13V87M68 13V87M13 32H87M13 50H87M13 68H87" />
        <path className="art-wall" d="M32 33V67M51 68H85" />
        <circle className="art-ivory" cx="59" cy="23" r="6" />
        <circle className="art-ink" cx="41" cy="77" r="6" />
      </>;
    case 'sokoban':
      return <>
        <rect className="art-wood" x="19" y="19" width="62" height="62" rx="3" />
        <rect className="art-crate" x="25" y="25" width="50" height="50" rx="2" />
        <path className="art-grid" d="M25 25L75 75M75 25L25 75" />
      </>;
    case 'lights-out':
      return <>
        <rect className="art-blue" x="13" y="13" width="74" height="74" rx="4" />
        {[25, 50, 75].flatMap((y, row) => [25, 50, 75].map((x, col) =>
          <rect key={`${x}-${y}`} x={x - 8} y={y - 8} width="16" height="16" rx="3" className={(row + col) % 2 ? 'art-gold' : 'art-hole'} />))}
      </>;
    default:
      return <>
        <g transform="rotate(-10 36 50)">
          <rect className="art-card" x="19" y="23" width="35" height="52" rx="4" />
          <text className="art-red-suit" x="36.5" y="58">{kind === 'twenty-four' ? '6' : '♥'}</text>
        </g>
        <g transform="rotate(10 62 51)">
          <rect className="art-card" x="44" y="25" width="38" height="54" rx="4" />
          <text x="63" y="61">{kind === 'twenty-four' ? '24' : '♠'}</text>
        </g>
      </>;
  }
}

export function GameArtwork({ kind }: { kind: ArtworkKind }) {
  return <div className="game-artwork" data-artwork={kind} aria-hidden="true">
    {kind === 'splendor'
      ? <div className="art-gems"><GemMark color="blue" /><GemMark color="green" /><GemMark color="gold" /></div>
      : <svg viewBox="0 0 100 100" focusable="false"><ArtworkLines kind={kind} /></svg>}
  </div>;
}
