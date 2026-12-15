import type LobbyPointCloud from './LobbyPointCloud';
import { lazy, type ComponentProps, type ComponentType } from 'react';
import type { LobbyGameId } from './lobby-games';
import { GameArtwork } from './GameArtwork';

// Reuse the resolved chunk so replacing the lobby with the lounge needs no empty frame.
export const PointCloud = lazy<ComponentType<ComponentProps<typeof LobbyPointCloud>>>(() => import('./LobbyPointCloud').catch(() => ({
  default: ({ game, waiting }: { game: LobbyGameId; waiting?: boolean }) => waiting ? <GameArtwork kind={game} /> : null,
})));
