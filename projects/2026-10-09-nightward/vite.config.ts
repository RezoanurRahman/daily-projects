// The root package is intentionally CommonJS: `tsc -p tsconfig.server.json` emits the
// Express server as CommonJS and `node dist/server/index.js` must load it as such.
// This config therefore avoids ESM import/export statements (which would be unsafe for a
// config loaded as CommonJS) and declares its type with a type-only import instead.
type NightwardViteConfig = import('vitest/config').UserProjectConfigExport;

const solid = require('vite-plugin-solid');

const API_PORT = 4173;
const DEV_WEB_PORT = 5173;

const config: NightwardViteConfig = {
  plugins: [solid()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    port: DEV_WEB_PORT,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${API_PORT}`,
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.tmp/**', 'tests/e2e/**'],
  },
};

module.exports = config;
