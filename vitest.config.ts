import { configDefaults, defineConfig } from 'vitest/config';
import physicalCommerceMobileConfig from './tests/fixtures/physical-commerce-mobile.config.ts';
import agentAppClientConfig, { agentAppClientEntries } from './tests/fixtures/agent-app-client.config.ts';

const mobilePostgresEntry = 'tests/integration/physical-commerce-mobile-postgres.test.ts';

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [{
      test: {
        name: 'ordinary',
        environment: 'jsdom',
        // Mobile contracts use Node's test runner for native ESM and file URLs.
        exclude: [
          ...configDefaults.exclude,
          // Handoff and release snapshots are inputs, not additional suites.
          '.tmp/**',
          'tests/e2e/**',
          // Registered by test:app-api-contract with Node's own test runner.
          'tests/contract/app-api-gateway.contract.test.mjs',
          // These tooling contracts own their Node process/global lifecycle.
          'tests/contract/mobile-candidate-private-page.contract.test.mjs',
          'tests/unit/mobile-candidate-v3-input.test.mjs',
          'tests/unit/mobile-staging-build-binding.test.mjs',
          'tests/unit/mobile-native-gateway.test.mjs',
          'tests/unit/mobile-sms-challenge.test.mjs',
          'tests/unit/alipay-merchant-preflight.test.mjs',
          'tests/unit/alipay-server-configuration.test.mjs',
          'tests/unit/alipay-signing-policy.test.mjs',
          'tests/unit/consumer-session-policy-guard.test.mjs',
          'tests/unit/consumer-session-maintenance-flow.test.mjs',
          // Runs next in test:unit with its explicit native boundary and DOM renderer.
          'apps/mobile/tests/**',
          // Native aliases belong only to the separate PostgreSQL project.
          mobilePostgresEntry,
          ...agentAppClientEntries,
          '.pnpm-store/**',
          '**/apps/mobile/**/scripts/**/*.test.mjs',
        ],
        globals: true,
        setupFiles: ['./tests/setup.ts'],
      },
    }, {
      ...physicalCommerceMobileConfig,
      test: {
        ...physicalCommerceMobileConfig.test,
        name: 'physical-commerce-mobile-postgres',
        // Replace the standalone TSX include; inheriting/merging it would collect twice.
        include: [mobilePostgresEntry],
        exclude: [...configDefaults.exclude, '.tmp/**'],
      },
    }, agentAppClientConfig],
  },
});
