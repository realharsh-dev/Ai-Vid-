import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the built app works on GitHub Pages, Netlify, Vercel,
// Cloudflare Pages or any subfolder without extra configuration.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      // kokoro-js ships a self-contained browser bundle (dist/kokoro.web.js)
      // that has no Node built-ins. The default entry imports "path" and
      // "fs/promises", which do not exist in the browser.
      {
        find: /^kokoro-js$/,
        replacement: fileURLToPath(
          new URL('./node_modules/kokoro-js/dist/kokoro.web.js', import.meta.url),
        ),
      },
    ],
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  optimizeDeps: {
    exclude: ['kokoro-js'],
  },
});
