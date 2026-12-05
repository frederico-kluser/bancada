import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** Where `bancada serve` listens. Override with BANCADA_URL when developing against another port. */
const API_TARGET = process.env.BANCADA_URL ?? 'http://127.0.0.1:7531';

export default defineConfig({
  plugins: [react()],
  // Absolute base: the SPA uses history routing (/runs/:id), so assets must resolve from the root.
  base: '/',
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        // The server only accepts mutating requests whose Origin is its own origin (CSRF guard).
        // In dev the browser origin is the Vite server, so present the API origin instead.
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin')) proxyReq.setHeader('origin', API_TARGET);
          });
          // Keep Server-Sent Events streaming (no buffering/compression on the way back).
          proxy.on('proxyRes', (proxyRes) => {
            if (String(proxyRes.headers['content-type'] ?? '').includes('text/event-stream')) {
              proxyRes.headers['cache-control'] = 'no-cache';
              proxyRes.headers['x-accel-buffering'] = 'no';
            }
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
