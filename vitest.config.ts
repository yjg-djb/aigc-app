import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // Mobile contracts intentionally use Node's built-in test runner because they
    // execute native ESM fixtures and file URLs without the jsdom transform layer.
    exclude: [
      ...configDefaults.exclude,
      // Handoff and release snapshots are fixture inputs, not additional suites.
      '.tmp/**',
      'tests/e2e/**',
      // Runs next in test:unit with its explicit native boundary and DOM renderer.
      'apps/mobile/tests/**',
      '.pnpm-store/**',
      '**/apps/mobile/**/scripts/**/*.test.mjs',
    ],
    globals: true,
    passWithNoTests: true,
    setupFiles: ['./tests/setup.ts'],
  },
});
