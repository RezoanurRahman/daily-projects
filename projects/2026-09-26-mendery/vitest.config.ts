import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: true,
    // Keeps `npm test` green on a fresh scaffold before the first suite lands.
    passWithNoTests: true,
    clearMocks: true,
    restoreMocks: true,
    testTimeout: 10_000,
  },
});
