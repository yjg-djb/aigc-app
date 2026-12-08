import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import physicalCommerceMobileConfig from './tests/fixtures/physical-commerce-mobile.config.ts';
import agentAppClientConfig, { agentAppClientEntries } from './tests/fixtures/agent-app-client.config.ts';

const mobilePostgresEntry = 'tests/integration/physical-commerce-mobile-postgres.test.ts';
// These render a web page (jsdom) AND load server modules that read SQL via new URL(..., import.meta.url). Under the
// built-in jsdom environment Vite rewrites that into a browser http: URL; jsdom-ssr keeps the DOM with SSR transforms.
// A file docblock cannot select a path environment (vitest only accepts [\w-]+ names), hence a project.
const domPostgresEntries = ['tests/integration/ai-generation-postgres.test.ts', 'tests/integration/ai-private-ownership-operations-postgres.test.ts', 'tests/integration/private-operations-runtime-postgres.test.ts'];

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [{
      // Server-side ops scripts import their container path (/app/server/...); map it to this checkout for tests only.
      resolve: { alias: [{ find: /^\/app\/server\//, replacement: fileURLToPath(new URL('./server/', import.meta.url)) }] },
      test: {
        name: 'ordinary',
        environment: 'jsdom',
        // Mobile contracts use Node's test runner for native ESM and file URLs.
        exclude: [
          ...configDefaults.exclude,
          // Handoff and release snapshots are inputs, not additional suites.
          '.tmp/**',
          // docs/ keeps diagnosis reproductions and evidence snapshots; they are records, not suites.
          'docs/**',
          'tests/e2e/**',
          // These packages use node:test against isolated Linux processes.
          'tests/integration/*postgres.test.mjs',
          'tests/ops/account-deletion-recovery.test.mjs',
          'ops/creation-audit-20261110/edge-private-image-patch.test.mjs',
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
          'tests/unit/consumer-session-policy-client.test.mjs',
          'tests/unit/consumer-session-baseline.test.mjs',
          'tests/unit/consumer-session-admin.test.mjs',
          'tests/unit/consumer-session-transport.test.mjs',
          'tests/unit/consumer-session-live-command.test.mjs',
          'tests/unit/mobile-checkout-readiness.test.mjs',
          'tests/unit/designer-ingress.test.mjs',
          'tests/unit/designer-launcher.test.mjs',
          'tests/unit/designer-resource-binding.test.mjs',
          'tests/unit/designer-runtime-overlay.test.mjs',
          'tests/unit/designer-startup.test.mjs',
          // Runs next in test:unit with its explicit native boundary and DOM renderer.
          'apps/mobile/tests/**',
          // Native aliases belong only to the separate PostgreSQL project.
          mobilePostgresEntry,
          ...agentAppClientEntries,
          '.pnpm-store/**',
          '**/apps/mobile/**/scripts/**/*.test.mjs',
          ...domPostgresEntries,
          // Node's own test runner (node:test), not vitest suites: run by test:node-suites (in test:unit) or by each spike's own
          // package. The last two need local inputs: a historical .tmp runtime snapshot; and IDO_MARKED_PATH, the desktop
          // runtime's marked renderer (by design not a project dependency), run via test:legal-release.
          'apps/mobile/spikes/**',
          'tests/integration/designer-maintenance-channel.test.ts',
          'tests/integration/designer-maintenance-input.test.ts',
          'tests/integration/purchase-maintenance-channel.test.ts',
          'tests/integration/purchase-maintenance-input.test.ts',
          'tests/ops/designer-review-binding.test.mjs',
          'tests/ops/identity-backup-cipher.test.mjs',
          'tests/ops/keycloak-private-registration.test.mjs',
          'tests/ops/password-account-io.test.mjs',
          'tests/ops/password-account-plan.test.mjs',
          'tests/ops/private-password-accounts.test.mjs',
          'tests/ops/designer-reviewed-runtime.test.mjs',
          'tests/unit/legal-release.test.mjs',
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
    }, {
      resolve: { alias: [{ find: /^\/app\/server\//, replacement: fileURLToPath(new URL('./server/', import.meta.url)) }] },
      test: {
        name: 'dom-postgres',
        environment: './tests/fixtures/jsdom-ssr-environment.ts',
        include: domPostgresEntries,
        exclude: [...configDefaults.exclude, '.tmp/**'],
        globals: true,
        setupFiles: ['./tests/setup.ts'],
      },
    }, agentAppClientConfig],
  },
});
