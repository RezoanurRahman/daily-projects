import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  plugins: [preact()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4173',
        changeOrigin: true,
      },
    },
  },
});
