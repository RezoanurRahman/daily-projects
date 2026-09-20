import { defineConfig } from 'vitest/config';

const apiOrigin = process.env.SIGNAL_LEDGER_API_ORIGIN ?? 'http://127.0.0.1:4173';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiOrigin,
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4174,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    passWithNoTests: true,
    include: [
      'tests/**/*.test.ts',
      'src/**/*.test.ts',
      'server/**/*.test.ts',
      'shared/**/*.test.ts',
    ],
  },
});
