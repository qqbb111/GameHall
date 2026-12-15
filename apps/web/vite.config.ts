import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { rapfiPack } from './rapfi-pack.ts';

export default defineConfig({
  plugins: [react(), rapfiPack()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/healthz': 'http://127.0.0.1:3000',
      '/socket.io': {
        target: 'http://127.0.0.1:3000',
        ws: true,
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
});
