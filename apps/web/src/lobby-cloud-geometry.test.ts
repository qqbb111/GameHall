import { expect, it } from 'vitest';
import { makeCloud } from './lobby-cloud-geometry';
import { lobbyGames } from './lobby-games';

it('renders all ten point clouds at both exact budgets with finite positions and colors', () => {
  for (const { id } of lobbyGames) {
    for (const count of [2500, 8000]) {
      const { positions, colors } = makeCloud(id, count);
      expect(positions, id).toHaveLength(count * 3);
      expect(colors, id).toHaveLength(count * 3);
      expect(positions.every(Number.isFinite), id).toBe(true);
      expect(colors.every((value) => Number.isFinite(value) && value >= 0 && value <= 1), id).toBe(true);
      expect(positions.some((value) => value > 1), id).toBe(true);
      expect(positions.some((value) => value < -1), id).toBe(true);
    }
  }
});
