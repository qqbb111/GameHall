import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/server.ts', 'src/gomoku-odds-worker.js', 'src/poker-ai-worker.ts', 'src/board-bot-worker.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  sourcemap: true,
  clean: true,
  external: ['node:sqlite'],
  noExternal: ['@gamehall/game-core', '@gamehall/protocol'],
});
