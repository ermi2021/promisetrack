import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  // The API server reads PORT from .env, so the dev proxy follows it.
  const port = loadEnv(mode, process.cwd(), '').PORT || 3000;
  return {
    root: 'web',
    plugins: [react(), tailwindcss()],
    build: { outDir: '../dist', emptyOutDir: true },
    server: { port: 5173, proxy: { '/api': `http://localhost:${port}` } },
    test: { root: '.', include: ['tests/**/*.test.ts'], hookTimeout: 30_000, testTimeout: 20_000 },
  };
});
