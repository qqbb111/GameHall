import type { GameCardInfo } from './games';
import type { PracticeGameId } from './solo-navigation';
import connectFour from './assets/lobby/connect-four.webp';
import connectFourPuzzles from './assets/lobby/connect-four-puzzles.webp';
import dotsAndBoxes from './assets/lobby/dots-and-boxes.webp';
import gomoku from './assets/lobby/gomoku.webp';
import lightsOut from './assets/lobby/lights-out.webp';
import quoridor from './assets/lobby/quoridor.webp';
import reversi from './assets/lobby/reversi.webp';
import sokoban from './assets/lobby/sokoban.webp';
import splendor from './assets/lobby/splendor.webp';
import texasHoldem from './assets/lobby/texas-holdem.webp';
import twentyFour from './assets/lobby/twenty-four.webp';

type ArtworkKind = GameCardInfo['icon'] | PracticeGameId;
type UpcomingArtwork = 'go' | 'cards';

const covers: Record<Exclude<ArtworkKind, UpcomingArtwork>, string> = {
  'connect-four': connectFour,
  'connect-four-puzzles': connectFourPuzzles,
  'dots-and-boxes': dotsAndBoxes,
  gomoku,
  'lights-out': lightsOut,
  quoridor,
  reversi,
  sokoban,
  splendor,
  'texas-holdem': texasHoldem,
  'twenty-four': twentyFour,
};

const grid = [18, 34, 50, 66, 82];

function UpcomingIcon({ kind }: { kind: UpcomingArtwork }) {
  return <svg viewBox="0 0 100 100" focusable="false">
    {kind === 'go' ? <>
      <rect className="art-wood" x="12" y="12" width="76" height="76" rx="3" />
      <path className="art-grid" d={grid.map((p) => `M18 ${p}H82M${p} 18V82`).join(' ')} />
      <circle className="art-ink" cx="34" cy="66" r="6.2" />
      <circle className="art-ivory" cx="50" cy="50" r="6.2" />
      <circle className="art-ink" cx="66" cy="34" r="6.2" />
    </> : <>
      <g transform="rotate(-10 36 50)">
        <rect className="art-card" x="19" y="23" width="35" height="52" rx="4" />
        <text className="art-red-suit" x="36.5" y="58">♥</text>
      </g>
      <g transform="rotate(10 62 51)">
        <rect className="art-card" x="44" y="25" width="38" height="54" rx="4" />
        <text x="63" y="61">♠</text>
      </g>
    </>}
  </svg>;
}

export function GameArtwork({ kind }: { kind: ArtworkKind }) {
  return <div className="game-artwork" data-artwork={kind} aria-hidden="true">
    {kind === 'go' || kind === 'cards'
      ? <UpcomingIcon kind={kind} />
      : <img src={covers[kind]} alt="" loading="lazy" decoding="async" draggable={false} />}
  </div>;
}
