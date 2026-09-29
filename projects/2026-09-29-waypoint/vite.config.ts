import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const API_PORT = Number(process.env.PORT ?? 4173);

export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://localhost:${API_PORT}`,
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false
  },
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts', 'server/**/*.{test,spec}.ts'],
    passWithNoTests: true
  }
});
